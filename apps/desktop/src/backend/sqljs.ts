import type { SqlDriver, SqlValue } from '@chatmail/core';
import initSqlJs, { type Database } from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';

/** In-memory SQLite in the browser (demo mode and plain web dev). No FTS5: search falls back to LIKE. */
export class SqlJsDriver implements SqlDriver {
  private constructor(private readonly db: Database) {}

  static async create(): Promise<SqlJsDriver> {
    const SQL = await initSqlJs({ locateFile: () => wasmUrl });
    return new SqlJsDriver(new SQL.Database());
  }

  async exec(sql: string) {
    this.db.exec(sql);
  }

  async run(sql: string, params: SqlValue[] = []) {
    this.db.run(sql, params as never);
  }

  async all<T>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params as never);
      const rows: T[] = [];
      while (stmt.step()) rows.push(stmt.getAsObject() as T);
      return rows;
    } finally {
      stmt.free();
    }
  }
}
