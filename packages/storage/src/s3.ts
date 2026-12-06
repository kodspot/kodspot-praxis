// Files on Amazon S3 Mumbai for dev and prod (ADR-0017), behind the same Storage interface as the
// disk. Requests are signed with AWS Signature Version 4 by hand: three calls (PUT, GET, DELETE) do
// not justify the AWS SDK. The signer is checked against AWS's published example (s3.test.ts).
import { createHash, createHmac } from 'node:crypto';
import type { Storage } from './index.ts';

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const hmac = (key: string | Buffer, data: string) =>
  createHmac('sha256', key).update(data).digest();

/** RFC 3986 encoding of one path segment, as SigV4 wants it. */
const encodeSegment = (segment: string) =>
  encodeURIComponent(segment).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

export interface SignInput {
  method: string;
  url: URL;
  /** Headers to sign besides host, x-amz-date and x-amz-content-sha256. */
  headers?: Record<string, string>;
  payloadHash: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** The request time; now by default. */
  date?: Date;
}

/** The headers that make a signed S3 request: the ones given, plus x-amz-* and Authorization. */
export function signV4(input: SignInput): Record<string, string> {
  const stamp = (input.date ?? new Date()).toISOString().replace(/[-:]|\.\d{3}/g, '');
  const day = stamp.slice(0, 8);
  const headers: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(input.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v.trim()]),
    ),
    host: input.url.host,
    'x-amz-content-sha256': input.payloadHash,
    'x-amz-date': stamp,
  };
  const names = Object.keys(headers).toSorted();
  const signedHeaders = names.join(';');
  const canonical = [
    input.method,
    input.url.pathname
      .split('/')
      .map((s) => encodeSegment(decodeURIComponent(s)))
      .join('/'),
    [...input.url.searchParams]
      .map(([k, v]) => `${encodeSegment(k)}=${encodeSegment(v)}`)
      .toSorted()
      .join('&'),
    names.map((n) => `${n}:${headers[n]}\n`).join(''),
    signedHeaders,
    input.payloadHash,
  ].join('\n');
  const scope = `${day}/${input.region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', stamp, scope, sha256(canonical)].join('\n');
  let key = hmac(`AWS4${input.secretAccessKey}`, day);
  for (const part of [input.region, 's3', 'aws4_request']) key = hmac(key, part);
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

export interface S3Options {
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Another S3-compatible address; Amazon's regional one by default. */
  endpoint?: string;
  fetch?: typeof fetch;
}

// The error names the call and the status only: S3's answer may echo the key, never a secret.
const fail = (what: string, status: number) => new Error(`S3 ${what} failed with ${status}`);

export function createS3Storage(options: S3Options): Storage {
  const base = options.endpoint ?? `https://${options.bucket}.s3.${options.region}.amazonaws.com`;
  const send = options.fetch ?? fetch;
  async function request(method: 'PUT' | 'GET' | 'DELETE', key: string, body?: Uint8Array) {
    // Keys come from keyFor; the URL constructor must not turn one into another path.
    if (key.split('/').some((part) => part === '' || part === '.' || part === '..'))
      throw new Error('Bad key');
    const url = new URL(`${base}/${key.split('/').map(encodeSegment).join('/')}`);
    const headers = signV4({
      method,
      url,
      payloadHash: sha256(body ?? ''),
      region: options.region,
      accessKeyId: options.accessKeyId,
      secretAccessKey: options.secretAccessKey,
    });
    const { host: _host, ...sent } = headers;
    return send(url, {
      method,
      headers: sent,
      // A copy on its own ArrayBuffer, as fetch's body type wants.
      ...(body ? { body: new Uint8Array(body) } : {}),
      signal: AbortSignal.timeout(30_000),
    });
  }
  return {
    async put(key, bytes) {
      const res = await request('PUT', key, bytes);
      await res.arrayBuffer();
      if (!res.ok) throw fail('put', res.status);
    },
    async get(key) {
      const res = await request('GET', key);
      const data = Buffer.from(await res.arrayBuffer());
      if (res.status === 404) return null;
      if (!res.ok) throw fail('get', res.status);
      return data;
    },
    async remove(key) {
      const res = await request('DELETE', key);
      await res.arrayBuffer();
      if (!res.ok && res.status !== 404) throw fail('delete', res.status);
    },
  };
}
