// Shared by integration tests. Each test file makes its own colleges, so files never collide.
import { randomUUID } from 'node:crypto';
import { createDb, type Db } from '../src/index.ts';

export function testUrl(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Run the tests through \`pnpm test:int\`.`);
  return value;
}

/** The runtime role: row-level security applies. */
export const appDb: Db = createDb(testUrl('TEST_DATABASE_URL_APP'), { max: 4 });
/** The super-admin role: bypasses row-level security. Used here only to arrange test data. */
export const platformDb: Db = createDb(testUrl('TEST_DATABASE_URL_PLATFORM'), { max: 2 });

export async function closeDbs(): Promise<void> {
  await Promise.all([appDb.destroy(), platformDb.destroy()]);
}

export interface TestTenant {
  id: string;
  host: string;
}

export async function createTenant(): Promise<TestTenant> {
  const slug = `t-${randomUUID().slice(0, 8)}`;
  const host = `${slug}.test.localhost`;
  const { id } = await platformDb
    .insertInto('tenants')
    .values({ name: `Synthetic college ${slug}`, short_name: slug, slug })
    .returning('id')
    .executeTakeFirstOrThrow();
  await platformDb
    .insertInto('tenant_domains')
    .values({ tenant_id: id, host, is_primary: true })
    .execute();
  return { id, host };
}

export async function createUser(tenantId: string, email = `${randomUUID()}@example.com`) {
  return platformDb
    .insertInto('users')
    .values({ tenant_id: tenantId, email, name: 'Synthetic Person' })
    .returning(['id', 'email'])
    .executeTakeFirstOrThrow();
}
