import { describe, expect, it } from 'vitest';
import { withoutDatedPartitions } from './schema-dump.ts';

const block = (name: string, statement: string) =>
  `--\n-- Name: ${name}; Type: TABLE; Schema: pgboss; Owner: -\n--\n\n${statement}\n\n`;

describe('withoutDatedPartitions', () => {
  it('drops pg-boss daily statistics partitions and keeps everything else', () => {
    const dump =
      "SET client_encoding = 'UTF8';\n\n" +
      block(
        'queue_stats',
        'CREATE TABLE pgboss.queue_stats (id bigint) PARTITION BY RANGE (captured_on);',
      ) +
      block('queue_stats_20261204', 'CREATE TABLE pgboss.queue_stats_20261204 (id bigint);') +
      block(
        'queue_stats_20261205_name_idx',
        'CREATE INDEX queue_stats_20261205_name_idx ON pgboss.queue_stats_20261205 USING btree (name);',
      ) +
      block('work_records', 'CREATE TABLE public.work_records (id uuid);');
    const out = withoutDatedPartitions(dump);
    expect(out).not.toMatch(/queue_stats_\d{8}/);
    expect(out).toContain('CREATE TABLE pgboss.queue_stats (id bigint)');
    expect(out).toContain('CREATE TABLE public.work_records (id uuid);');
    expect(out.startsWith("SET client_encoding = 'UTF8';")).toBe(true);
  });
});
