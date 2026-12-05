// Keeps packages/db/schema.sql a record of what the migrations made. pg-boss makes one statistics
// table per day at run time (pgboss.queue_stats_YYYYMMDD); a dump would carry whichever days the
// database happened to have, so the check that the dump matches the migrations failed by date.

/** The dump without the blocks of pg-boss's dated statistics partitions. */
export function withoutDatedPartitions(dump: string): string {
  return dump
    .split(/(?=^--\n-- Name: )/m)
    .filter((block) => !/queue_stats_\d{8}/.test(block))
    .join('');
}
