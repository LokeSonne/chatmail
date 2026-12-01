export type SqlValue = string | number | null | Uint8Array;

/**
 * The SQLite access the core needs. Implemented per platform:
 * Tauri SQL plugin (desktop), expo-sqlite (mobile), sql.js / wa-sqlite on OPFS (web),
 * node:sqlite (tests).
 */
export interface SqlDriver {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: SqlValue[]): Promise<void>;
  all<T = Record<string, SqlValue>>(sql: string, params?: SqlValue[]): Promise<T[]>;
}

export async function first<T>(db: SqlDriver, sql: string, params: SqlValue[] = []): Promise<T | undefined> {
  return (await db.all<T>(sql, params))[0];
}
