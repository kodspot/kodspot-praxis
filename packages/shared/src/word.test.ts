import { crc32 as nodeCrc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { crc32, wordDocument } from './word.ts';

/** The zip's files, read back from their local headers, with their stored CRC. */
function unzip(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const files: { name: string; data: Uint8Array; crc: number }[] = [];
  let at = 0;
  while (view.getUint32(at, true) === 0x04034b50) {
    const crc = view.getUint32(at + 14, true);
    const size = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + nameLength));
    const start = at + 30 + nameLength;
    files.push({ name, data: bytes.subarray(start, start + size), crc });
    at = start + size;
  }
  return files;
}

describe('J4.13: an editable Word file of a student’s sheets', () => {
  it('is a zip Word opens: its three parts, each with the right CRC', () => {
    const file = wordDocument([
      { kind: 'heading', text: 'Sheet 1 · Dal tadka', level: 1 },
      { kind: 'para', text: 'Boil the dal.\nTemper with ghee & jeera <hot>.' },
      { kind: 'table', header: ['Ingredient', 'Quantity'], rows: [['Toor dal', '250 g']] },
      { kind: 'page' },
    ]);
    const files = unzip(file);
    expect(files.map((f) => f.name)).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'word/document.xml',
    ]);
    for (const f of files) expect(f.crc).toBe(nodeCrc32(f.data));
    const xml = new TextDecoder().decode(files[2]?.data);
    // Escaped, each typed line its own paragraph, the table's cells there.
    expect(xml).toContain('Temper with ghee &amp; jeera &lt;hot&gt;.');
    expect(xml).toContain('<w:t xml:space="preserve">Boil the dal.</w:t>');
    expect(xml).toContain('Toor dal');
    // Word wants a table's grid: one column each.
    expect(xml).toContain('<w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid>');
    expect(xml).toContain('<w:br w:type="page"/>');
    // The end of the zip says where its directory is.
    const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
    expect(view.getUint32(file.length - 22, true)).toBe(0x06054b50);
    expect(view.getUint16(file.length - 22 + 10, true)).toBe(3);
  });

  it('works out CRC-32 as zip does, and drops characters XML refuses', () => {
    const bytes = new TextEncoder().encode('The quick brown fox');
    expect(crc32(bytes)).toBe(nodeCrc32(bytes));
    const xml = new TextDecoder().decode(
      unzip(wordDocument([{ kind: 'para', text: 'a\u0001b' }]))[2]?.data,
    );
    expect(xml).toContain('>ab<');
  });
});
