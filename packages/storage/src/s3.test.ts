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
});
