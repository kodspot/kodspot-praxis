// Builds docs/qa/asvs-l2.md from the official OWASP ASVS 5.0.0 CSV (the release asset
// OWASP_Application_Security_Verification_Standard_5.0.0_en.csv) and docs/qa/asvs-status.json.
//   node scripts/asvs.ts <path-to-csv>            write the checklist
//   node scripts/asvs.ts <path-to-csv> --sections list sections and counts at levels 1 and 2
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { repo } from './local.ts';

interface Requirement {
  chapter: string;
  chapterName: string;
  section: string;
  sectionName: string;
  id: string;
  text: string;
  level: number;
}

/** RFC 4180 CSV: quoted fields may hold commas, quotes ("") and newlines. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) rows.push([...row, field]);
  return rows.filter((r) => r.some((f) => f !== ''));
}

export function readRequirements(csv: string): Requirement[] {
  const [header, ...rows] = parseCsv(csv);
  const at = (name: string) => {
    const index = header?.indexOf(name) ?? -1;
    if (index < 0) throw new Error(`Column ${name} not found`);
    return index;
  };
  const columns = [
    'chapter_id',
    'chapter_name',
    'section_id',
    'section_name',
    'req_id',
    'req_description',
    'L',
  ].map(at);
  return rows.map((r) => {
    const get = (index: number) => r[columns[index] ?? -1] ?? '';
    return {
      chapter: get(0),
      chapterName: get(1),
      section: get(2),
      sectionName: get(3),
      id: get(4),
      text: get(5),
      level: Number(get(6)),
    };
  });
}

interface Status {
  status: 'Met' | 'Partial' | 'Planned' | 'N/A';
  note: string;
}

const cell = (text: string) => text.replaceAll('|', '\\|').replaceAll('\n', ' ');

const STATUSES = new Set(['Met', 'Partial', 'Planned', 'N/A']);

function isStatus(value: unknown): value is Status {
  return (
    typeof value === 'object' &&
    value !== null &&
    STATUSES.has(Reflect.get(value, 'status')) &&
    typeof Reflect.get(value, 'note') === 'string'
  );
}

function loadStatuses(text: string): {
  sections: Record<string, Status>;
  requirements: Record<string, Status>;
} {
  const raw: unknown = JSON.parse(text);
  const table = (key: string): Record<string, Status> => {
    const value: unknown =
      typeof raw === 'object' && raw !== null ? Reflect.get(raw, key) : undefined;
    const entries = typeof value === 'object' && value !== null ? Object.entries(value) : [];
    const bad = entries.filter(([, s]) => !isStatus(s)).map(([id]) => id);
    if (bad.length) throw new Error(`Bad status for ${bad.join(', ')}`);
    return Object.fromEntries(entries.filter((e): e is [string, Status] => isStatus(e[1])));
  };
  return { sections: table('sections'), requirements: table('requirements') };
}

if (import.meta.main) {
  const [csvPath, flag] = process.argv.slice(2);
  if (!csvPath) throw new Error('Usage: node scripts/asvs.ts <csv> [--sections]');
  const requirements = readRequirements(readFileSync(csvPath, 'utf8')).filter((r) => r.level <= 2);
  if (flag === '--sections') {
    const counts = new Map<string, number>();
    for (const r of requirements)
      counts.set(
        `${r.section} ${r.sectionName}`,
        (counts.get(`${r.section} ${r.sectionName}`) ?? 0) + 1,
      );
    for (const [section, n] of counts) console.log(`${String(n).padStart(3)}  ${section}`);
    console.log(`${requirements.length} requirements at levels 1 and 2`);
  } else {
    const statuses = loadStatuses(
      readFileSync(join(repo, 'docs', 'qa', 'asvs-status.json'), 'utf8'),
    );
    const lines: string[] = [];
    const tally = { Met: 0, Partial: 0, Planned: 0, 'N/A': 0 };
    let chapter = '';
    let section = '';
    for (const r of requirements) {
      if (r.chapter !== chapter) {
        chapter = r.chapter;
        lines.push('', `## ${r.chapter} ${r.chapterName}`);
      }
      if (r.section !== section) {
        section = r.section;
        lines.push(
          '',
          `### ${r.section} ${r.sectionName}`,
          '',
          '| ID | L | Requirement | Status | Evidence or plan |',
          '|---|---|---|---|---|',
        );
      }
      const s = statuses.requirements[r.id] ??
        statuses.sections[r.section] ?? { status: 'Planned', note: 'To be assessed in Phase 13' };
      tally[s.status]++;
      lines.push(`| ${r.id} | ${r.level} | ${cell(r.text)} | ${s.status} | ${cell(s.note)} |`);
    }
    const head = [
      '# OWASP ASVS 5.0.0, Level 2 checklist',
      '',
      'Every Level 1 and Level 2 requirement of the official ASVS 5.0.0 list, with where KodSpot Praxis stands. Generated by `node scripts/asvs.ts <csv>` from the OWASP release file and `docs/qa/asvs-status.json`; edit the JSON, not this file. Completed in Phase 13 (hardening).',
      '',
      `**Status now:** ${tally.Met} met, ${tally.Partial} partly met, ${tally.Planned} planned, ${tally['N/A']} not applicable, of ${requirements.length}.`,
      '',
      '"Met" means built and proved by a test or a configuration that CI checks. "Planned" names the phase that builds it.',
    ];
    writeFileSync(join(repo, 'docs', 'qa', 'asvs-l2.md'), `${[...head, ...lines].join('\n')}\n`);
    console.log(`Wrote docs/qa/asvs-l2.md: ${JSON.stringify(tally)}`);
  }
}
