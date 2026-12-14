// An editable Word file (.docx) made without a library (Phase 15i): a Word file is a zip of a few
// XML parts, stored here uncompressed. Headings, paragraphs, tables and page breaks are enough for a
// student's sheets, which they then change in Word as they like.

export type WordBlock =
  | { kind: 'heading'; text: string; level: 1 | 2 | 3 }
  | { kind: 'para'; text: string; muted?: boolean }
  | { kind: 'table'; header: string[]; rows: string[][] }
  | { kind: 'page' };

// XML 1.0 forbids most control characters even escaped; a sheet never needs them.
// oxlint-disable-next-line no-control-regex -- the characters XML refuses, removed on purpose
const UNSAFE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
// One pass over the characters XML gives meaning to, as the branding and web modules escape.
const escape = (text: string) =>
  text
    .replace(UNSAFE, '')
    .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);

const run = (text: string, props = '') =>
  `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${escape(text)}</w:t></w:r>`;
const para = (text: string, props = '') => `<w:p>${run(text, props)}</w:p>`;
// Half-points: 32 is 16 pt.
const SIZES = { 1: 36, 2: 28, 3: 24 } as const;

const border = (side: string) =>
  `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`;
const cell = (text: string, bold: boolean) =>
  `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr>${para(text, bold ? '<w:b/>' : '')}</w:tc>`;
const row = (cells: string[], bold: boolean) =>
  `<w:tr>${cells.map((text) => cell(text, bold)).join('')}</w:tr>`;

function blockXml(block: WordBlock): string {
  if (block.kind === 'page') return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
  if (block.kind === 'heading')
    return `<w:p><w:pPr><w:spacing w:before="240" w:after="120"/></w:pPr>${run(block.text, `<w:b/><w:sz w:val="${SIZES[block.level]}"/>`)}</w:p>`;
  if (block.kind === 'para') {
    // Each line of the text is its own paragraph, as typed.
    const lines = block.text.split(/\r?\n/);
    return lines.map((line) => para(line, block.muted ? '<w:color w:val="666666"/>' : '')).join('');
  }
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders></w:tblPr><w:tblGrid>${block.header.map(() => '<w:gridCol/>').join('')}</w:tblGrid>${row(block.header, true)}${block.rows.map((r) => row(r, false)).join('')}</w:tbl><w:p/>`;
}

const PARTS = {
  '[Content_Types].xml':
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  '_rels/.rels':
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
};

/** The document part: the blocks in order, on A4 with 2 cm margins. */
export function documentXml(blocks: WordBlock[]): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${blocks.map(blockXml).join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr></w:body></w:document>`;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
/** CRC-32 as zip files use it. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A zip with the files stored as they are (no compression). */
function zip(files: [string, Uint8Array][]): Uint8Array {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBytes = encoder.encode(name);
    const crc = crc32(data);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // names in UTF-8
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    locals.push(local, data);
    centrals.push(central);
    offset += local.length + data.length;
  }
  const centralSize = centrals.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + centralSize + end.length);
  let at = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The whole .docx file. */
export function wordDocument(blocks: WordBlock[]): Uint8Array {
  const encoder = new TextEncoder();
  return zip([
    ...Object.entries(PARTS).map(([name, xml]): [string, Uint8Array] => [
      name,
      encoder.encode(xml),
    ]),
    ['word/document.xml', encoder.encode(documentXml(blocks))],
  ]);
}
