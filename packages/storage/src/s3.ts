// Files on Amazon S3 Mumbai for dev and prod (ADR-0017), behind the same Storage interface as the
// disk. Requests are signed with AWS Signature Version 4 by hand: a few calls (PUT, GET, DELETE,
// and a multipart upload for large files) do not justify the AWS SDK. The signer is checked against
// AWS's published example (s3.test.ts).
import { createHash, createHmac } from 'node:crypto';
import { Readable } from 'node:stream';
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

/** A large file goes up in parts of at least this size (S3's least is 5 MiB, but for the last). */
const PART_BYTES = 8 * 1_048_576;
/** How long S3 has to start answering. */
const TIMEOUT_MS = 30_000;

/** The bytes as fetch's body type wants them: a view on its own ArrayBuffer, copied only if not. */
const ownBuffer = (bytes: Uint8Array): Uint8Array<ArrayBuffer> =>
  bytes.buffer instanceof ArrayBuffer &&
  bytes.byteOffset === 0 &&
  bytes.byteLength === bytes.buffer.byteLength
    ? new Uint8Array(bytes.buffer)
    : new Uint8Array(bytes);

export function createS3Storage(options: S3Options): Storage {
  const base = options.endpoint ?? `https://${options.bucket}.s3.${options.region}.amazonaws.com`;
  const send = options.fetch ?? fetch;
  async function request(
    method: 'PUT' | 'GET' | 'DELETE' | 'POST',
    key: string,
    extra: { body?: Uint8Array; query?: Record<string, string>; signal?: AbortSignal } = {},
  ) {
    // Keys come from keyFor; the URL constructor must not turn one into another path.
    if (key.split('/').some((part) => part === '' || part === '.' || part === '..'))
      throw new Error('Bad key');
    const url = new URL(`${base}/${key.split('/').map(encodeSegment).join('/')}`);
    for (const [name, value] of Object.entries(extra.query ?? {}))
      url.searchParams.set(name, value);
    const { body } = extra;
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
      ...(body ? { body: ownBuffer(body) } : {}),
      signal: extra.signal ?? AbortSignal.timeout(TIMEOUT_MS),
    });
  }
  async function put(key: string, bytes: Uint8Array) {
    const res = await request('PUT', key, { body: bytes });
    await res.arrayBuffer();
    if (!res.ok) throw fail('put', res.status);
  }
  /** One part of a multipart upload: its ETag, for the completion. */
  async function putPart(key: string, uploadId: string, partNumber: number, bytes: Uint8Array) {
    const res = await request('PUT', key, {
      body: bytes,
      query: { partNumber: String(partNumber), uploadId },
    });
    await res.arrayBuffer();
    const etag = res.headers.get('etag');
    if (!res.ok || !etag) throw fail('put', res.status);
    return etag;
  }
  return {
    put,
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
    async stream(key) {
      // The time limit is for S3 to start answering; the file itself may take as long as the
      // person's connection needs, and ends when they go.
      const started = new AbortController();
      const timer = setTimeout(() => started.abort(), TIMEOUT_MS);
      const res = await request('GET', key, { signal: started.signal }).finally(() =>
        clearTimeout(timer),
      );
      if (!res.ok || !res.body) {
        await res.body?.cancel();
        if (res.status === 404) return null;
        throw fail('get', res.status);
      }
      return { body: Readable.from(res.body), size: Number(res.headers.get('content-length')) };
    },
    async putStream(key, chunks) {
      let pending: Uint8Array[] = [];
      let pendingBytes = 0;
      const take = () => {
        const part = Buffer.concat(pending, pendingBytes);
        pending = [];
        pendingBytes = 0;
        return part;
      };
      let uploadId: string | null = null;
      const etags: string[] = [];
      try {
        for await (const chunk of chunks) {
          pending.push(chunk);
          pendingBytes += chunk.length;
          if (pendingBytes < PART_BYTES) continue;
          if (uploadId === null) {
            const res = await request('POST', key, { query: { uploads: '' } });
            const answer = await res.text();
            uploadId = /<UploadId>([^<]+)<\/UploadId>/.exec(answer)?.[1] ?? null;
            if (!res.ok || !uploadId) throw fail('upload', res.status);
          }
          etags.push(await putPart(key, uploadId, etags.length + 1, take()));
        }
        // Small enough for one request.
        if (uploadId === null) return await put(key, take());
        if (pendingBytes > 0) etags.push(await putPart(key, uploadId, etags.length + 1, take()));
        const parts = etags
          .map((etag, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>${etag}</ETag></Part>`)
          .join('');
        const res = await request('POST', key, {
          query: { uploadId },
          body: new TextEncoder().encode(
            `<CompleteMultipartUpload>${parts}</CompleteMultipartUpload>`,
          ),
        });
        // S3 may answer 200 and still report an error in the body.
        const answer = await res.text();
        if (!res.ok || answer.includes('<Error>')) throw fail('complete', res.status);
      } catch (error) {
        // Given up. Without leave to abort, the bucket's rule removes the parts after a day.
        if (uploadId !== null)
          await request('DELETE', key, { query: { uploadId } })
            .then((res) => res.arrayBuffer())
            .catch(() => undefined);
        throw error;
      }
    },
  };
}
