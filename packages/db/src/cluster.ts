// One-time cluster setup, run as the database superuser: the three roles of ADR-0002 and the databases.
// Safe to run again: it creates what is missing and resets the role passwords.
import { Client } from 'pg';

export interface RolePasswords {
  owner: string;
  app: string;
  platform: string;
}

const ROLES = [
  // Owns the schema and runs migrations. Bypasses row-level security so security-definer
  // functions such as resolve_tenant(), and data migrations, can see every tenant.
  { name: 'praxis_owner', key: 'owner', rls: 'bypassrls' },
  // The runtime role. Row-level security always applies to it.
  { name: 'praxis_app', key: 'app', rls: 'nobypassrls' },
  // The super-admin CLI only. Never used by request code.
  { name: 'praxis_platform', key: 'platform', rls: 'bypassrls' },
] as const;

export async function ensureCluster(
  superuserUrl: string,
  passwords: RolePasswords,
  databases: readonly string[],
): Promise<void> {
  const client = new Client({ connectionString: superuserUrl });
  await client.connect();
  try {
    for (const role of ROLES) {
      const { rowCount } = await client.query('select 1 from pg_roles where rolname = $1', [
        role.name,
      ]);
      const password = client.escapeLiteral(passwords[role.key]);
      await client.query(
        `${rowCount ? 'alter' : 'create'} role ${role.name} login ${role.rls} password ${password}`,
      );
    }
    for (const database of databases) {
      if (!/^[a-z_]+$/.test(database)) throw new Error(`Bad database name: ${database}`);
      const { rowCount } = await client.query('select 1 from pg_database where datname = $1', [
        database,
      ]);
      if (!rowCount) await client.query(`create database ${database} owner praxis_owner`);
      await client.query(`revoke all on database ${database} from public`);
      await client.query(`grant connect on database ${database} to praxis_app, praxis_platform`);
    }
  } finally {
    await client.end();
  }
}
