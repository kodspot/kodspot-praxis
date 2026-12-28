import { describe, expect, it } from 'vitest';
import { createS3Storage, signV4 } from './s3.ts';

const EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

// AWS's own documentation key, split so secret scanners do not mistake it for a real one.
const EXAMPLE_KEY_ID = ['AKIA', 'IOSFODNN7EXAMPLE'].join('');

describe('signV4', () => {
  it("matches AWS's published example (S3 user guide, GET object with a Range header)", () => {
    const headers = signV4({
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      headers: { Range: 'bytes=0-9' },
      payloadHash: EMPTY,
      region: 'us-east-1',
      accessKeyId: EXAMPLE_KEY_ID,
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      date: new Date('2013-05-24T00:00:00Z'),
    });
    expect(headers.authorization).toBe(
      `AWS4-HMAC-SHA256 Credential=${EXAMPLE_KEY_ID}/20130524/us-east-1/s3/aws4_request, ` +
        'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, ' +
        'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });
});

describe('createS3Storage', () => {
  const calls: { method: string; url: string; body: unknown }[] = [];
  const answers: Response[] = [];
  const storage = createS3Storage({
    bucket: 'synthetic-bucket',
    region: 'ap-south-1',
    accessKeyId: 'SYNTHETICKEYID000000',
    secretAccessKey: 'synthetic-secret',
    fetch: async (url, init) => {
      const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
      calls.push({ method: init?.method ?? 'GET', url: href, body: init?.body });
      return answers.shift() ?? new Response(null, { status: 200 });
    },
  });

  it('puts, gets and removes at the regional address, signed', async () => {
    answers.push(new Response(null, { status: 200 }));
    await storage.put('t/photos/m/screen.jpg', new Uint8Array([1, 2, 3]));
    answers.push(new Response(new Uint8Array([7, 8]), { status: 200 }));
    expect(await storage.get('t/photos/m/screen.jpg')).toEqual(Buffer.from([7, 8]));
    answers.push(new Response(null, { status: 204 }));
    await storage.remove('t/photos/m/screen.jpg');
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'PUT https://synthetic-bucket.s3.ap-south-1.amazonaws.com/t/photos/m/screen.jpg',
      'GET https://synthetic-bucket.s3.ap-south-1.amazonaws.com/t/photos/m/screen.jpg',
      'DELETE https://synthetic-bucket.s3.ap-south-1.amazonaws.com/t/photos/m/screen.jpg',
    ]);
  });

  it('answers null for a missing file, and fails loudly on any other error', async () => {
    answers.push(new Response('<Error><Code>NoSuchKey</Code></Error>', { status: 404 }));
    expect(await storage.get('t/photos/m/gone.jpg')).toBeNull();
    answers.push(new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 }));
    await expect(storage.get('t/photos/m/x.jpg')).rejects.toThrow('S3 get failed with 403');
    answers.push(new Response(null, { status: 500 }));
    await expect(storage.put('t/photos/m/x.jpg', new Uint8Array([1]))).rejects.toThrow(
      'S3 put failed with 500',
    );
  });

  it('refuses a key that could reach another path', async () => {
    await expect(storage.get('../other/key')).rejects.toThrow('Bad key');
    await expect(storage.get('a//b')).rejects.toThrow('Bad key');
  });

  it('streams a file from S3, with its size, and answers null for a missing one (audit A32)', async () => {
    answers.push(
      new Response(new Uint8Array([4, 5, 6]), { status: 200, headers: { 'content-length': '3' } }),
    );
    const file = await storage.stream('t/exports/m/journal.pdf');
    expect(file?.size).toBe(3);
    const chunks: Buffer[] = [];
    for await (const chunk of file?.body ?? []) chunks.push(Buffer.from(chunk));
    expect(Buffer.concat(chunks)).toEqual(Buffer.from([4, 5, 6]));
    answers.push(new Response('<Error><Code>NoSuchKey</Code></Error>', { status: 404 }));
    expect(await storage.stream('t/exports/m/gone.pdf')).toBeNull();
    answers.push(new Response(null, { status: 403 }));
    await expect(storage.stream('t/exports/m/x.pdf')).rejects.toThrow('S3 get failed with 403');
  });

  it('keeps a small streamed file with one PUT', async () => {
    calls.length = 0;
    answers.push(new Response(null, { status: 200 }));
    await storage.putStream('t/data-exports/m/bundle.zip', chunksOf([3, 4]));
    expect(calls.map((c) => `${c.method} ${new URL(c.url).search}`)).toEqual(['PUT ']);
    expect(Buffer.from(bodyOf(calls[0]))).toEqual(Buffer.from([...fill(3, 0), ...fill(4, 1)]));
  });

  it('keeps a large streamed file in parts of 8 MiB, never all of it at once (audit A32)', async () => {
    calls.length = 0;
    const MiB = 1_048_576;
    answers.push(
      new Response(
        '<InitiateMultipartUploadResult><UploadId>up.1-x</UploadId></InitiateMultipartUploadResult>',
      ),
      new Response(null, { headers: { etag: '"e1"' } }),
      new Response(null, { headers: { etag: '"e2"' } }),
      new Response('<CompleteMultipartUploadResult></CompleteMultipartUploadResult>'),
    );
    await storage.putStream('t/data-exports/m/bundle.zip', chunksOf([5 * MiB, 5 * MiB, 2 * MiB]));
    expect(calls.map((c) => `${c.method} ${new URL(c.url).search}`)).toEqual([
      'POST ?uploads=',
      'PUT ?partNumber=1&uploadId=up.1-x',
      'PUT ?partNumber=2&uploadId=up.1-x',
      'POST ?uploadId=up.1-x',
    ]);
    expect(bodyOf(calls[1]).length).toBe(10 * MiB);
    expect(bodyOf(calls[2]).length).toBe(2 * MiB);
    expect(new TextDecoder().decode(bodyOf(calls[3]))).toBe(
      '<CompleteMultipartUpload><Part><PartNumber>1</PartNumber><ETag>"e1"</ETag></Part><Part><PartNumber>2</PartNumber><ETag>"e2"</ETag></Part></CompleteMultipartUpload>',
    );
  });

  it('gives up a large streamed file that failed part way, and says so', async () => {
    calls.length = 0;
    answers.push(
      new Response(
        '<InitiateMultipartUploadResult><UploadId>up2</UploadId></InitiateMultipartUploadResult>',
      ),
      new Response(null, { status: 500 }),
      new Response(null, { status: 204 }),
    );
    await expect(
      storage.putStream('t/data-exports/m/bundle.zip', chunksOf([9 * 1_048_576])),
    ).rejects.toThrow('S3 put failed with 500');
    expect(calls.map((c) => `${c.method} ${new URL(c.url).search}`)).toEqual([
      'POST ?uploads=',
      'PUT ?partNumber=1&uploadId=up2',
      'DELETE ?uploadId=up2',
    ]);
    // A completion S3 answers 200 with an error inside is a failure too.
    calls.length = 0;
    answers.push(
      new Response(
        '<InitiateMultipartUploadResult><UploadId>up3</UploadId></InitiateMultipartUploadResult>',
      ),
      new Response(null, { headers: { etag: '"e1"' } }),
      new Response('<Error><Code>InternalError</Code></Error>'),
      new Response(null, { status: 204 }),
    );
    await expect(
      storage.putStream('t/data-exports/m/bundle.zip', chunksOf([9 * 1_048_576])),
    ).rejects.toThrow('S3 complete failed with 200');
  });
});

const fill = (size: number, value: number) => new Uint8Array(size).fill(value);
async function* chunksOf(sizes: number[]) {
  for (const [i, size] of sizes.entries()) yield fill(size, i);
}
const bodyOf = (call: { body: unknown } | undefined) =>
  call?.body instanceof Uint8Array ? call.body : new Uint8Array();
