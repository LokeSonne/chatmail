import type { SqlDriver, SqlValue } from '@chatmail/core';

export const isTauri = (): boolean => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

type PluginDb = { execute(sql: string, params?: unknown[]): Promise<unknown>; select<T>(sql: string, params?: unknown[]): Promise<T> };

/** Persistent SQLite file via the Tauri SQL plugin (bundled SQLite, FTS5 included). */
export class TauriSqlDriver implements SqlDriver {
  private constructor(private readonly db: PluginDb) {}

  static async open(file = 'sqlite:chatmail.db'): Promise<TauriSqlDriver> {
    const { default: Database } = await import('@tauri-apps/plugin-sql');
    return new TauriSqlDriver((await Database.load(file)) as unknown as PluginDb);
  }

  async exec(sql: string) {
    // The plugin runs one statement per call.
    for (const stmt of splitStatements(sql)) await this.db.execute(stmt);
  }

  async run(sql: string, params: SqlValue[] = []) {
    await this.db.execute(toNumbered(sql), params.map(toPluginValue));
  }

  async all<T>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    return this.db.select<T[]>(toNumbered(sql), params.map(toPluginValue));
  }
}

function toPluginValue(v: SqlValue): unknown {
  // The plugin binds arrays as JSON text, so bytes would be silently corrupted. The core stores bytes as base64.
  if (v instanceof Uint8Array) throw new Error('TauriSqlDriver cannot store raw bytes; encode them as text first.');
  return v;
}

/** The plugin uses numbered placeholders. */
export function toNumbered(sql: string): string {
  let i = 0;
  return sql.replace(/\?/g, () => '$' + String(++i));
}

/** Splits a schema script on semicolons outside quotes and comments. */
export function splitStatements(sql: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: string | null = null;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i]!;
    if (!quote && c === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i++;
      continue;
    }
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === "'" || c === '"') quote = c;
    else if (c === ';') {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Runs the OAuth loopback flow in Rust: opens the browser, waits for the redirect, returns the code. */
export async function loopbackSignIn(authUrlFor: (redirectUri: string) => string, host = '127.0.0.1'): Promise<{ code: string; redirectUri: string; state: string }> {
  const { invoke } = await import('@tauri-apps/api/core');
  const port = await invoke<number>('oauth_listen');
  const redirectUri = `http://${host}:${port}`;
  const { openUrl } = await import('@tauri-apps/plugin-opener');
  await openUrl(authUrlFor(redirectUri));
  const result = await invoke<{ code: string; state: string }>('oauth_wait', { port });
  return { ...result, redirectUri };
}

/** Secrets (refresh token, log key) go to the OS keychain through a Rust command. */
export async function keychainGet(key: string): Promise<string | null> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string | null>('keychain_get', { key });
}

export async function keychainSet(key: string, value: string): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('keychain_set', { key, value });
}

export async function keychainDelete(key: string): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('keychain_delete', { key });
}
