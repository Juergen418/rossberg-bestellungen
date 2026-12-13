import type { Pool, PoolClient } from 'pg';
import { getDatabase } from '@netlify/database';

export type Queryable = Pool | PoolClient;

let pool: Pool | null = null;

/** Nur für Tests: eigene Verbindung setzen. */
export function setPool(p: Pool): void {
  pool = p;
}

export function getPool(): Pool {
  if (!pool) pool = getDatabase().pool as unknown as Pool;
  return pool;
}

export async function q<T = Record<string, any>>(text: string, params: unknown[] = [], db: Queryable = getPool()): Promise<T[]> {
  const r = await db.query(text, params as any[]);
  return r.rows as T[];
}

export async function one<T = Record<string, any>>(text: string, params: unknown[] = [], db: Queryable = getPool()): Promise<T | null> {
  const rows = await q<T>(text, params, db);
  return rows[0] ?? null;
}

export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}
