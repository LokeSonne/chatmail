import { createRequire } from 'node:module';

// Loaded via require: Vite does not yet know `node:sqlite` as a built-in.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
import type { SqlDriver, SqlValue } from '../src/db/driver.ts';
import { migrate } from '../src/db/schema.ts';
import { Store } from '../src/db/store.ts';
import type { PipelineContext } from '../src/pipeline.ts';

/** node:sqlite driver for tests. */
export class NodeSqliteDriver implements SqlDriver {
  readonly db = new DatabaseSync(':memory:');
  async exec(sql: string) {
    this.db.exec(sql);
  }
  async run(sql: string, params: SqlValue[] = []) {
    this.db.prepare(sql).run(...(params as never[]));
  }
  async all<T>(sql: string, params: SqlValue[] = []) {
    return this.db.prepare(sql).all(...(params as never[])) as T[];
  }
}

export async function newStore(): Promise<Store> {
  const driver = new NodeSqliteDriver();
  await migrate(driver);
  return new Store(driver);
}

export const ME = 'me@example.com';
export const SELF = new Set([ME]);

export function counter(prefix: string) {
  let n = 0;
  return () => `${prefix}${++n}`;
}

export async function newContext(deviceId = 'dev-a', overrides: Partial<PipelineContext> = {}): Promise<PipelineContext> {
  let t = 1_000;
  return { store: await newStore(), self: SELF, deviceId, now: () => ++t, newId: counter(`${deviceId}-`), ...overrides };
}

export interface EmlOptions {
  id: string;
  from: string;
  to?: string[];
  cc?: string[];
  subject: string;
  date: string;
  inReplyTo?: string;
  references?: string[];
  body: string;
  headers?: Record<string, string>;
}

/** Builds a small RFC 822 message. Addresses are "Name <addr>" or bare. */
export function eml(o: EmlOptions): string {
  const lines = [
    `From: ${o.from}`,
    `To: ${(o.to ?? [ME]).join(', ')}`,
    ...(o.cc?.length ? [`Cc: ${o.cc.join(', ')}`] : []),
    `Subject: ${o.subject}`,
    `Date: ${o.date}`,
    `Message-ID: <${o.id}>`,
    ...(o.inReplyTo ? [`In-Reply-To: <${o.inReplyTo}>`] : []),
    ...(o.references?.length ? [`References: ${o.references.map((r) => `<${r}>`).join(' ')}`] : []),
    ...Object.entries(o.headers ?? {}).map(([k, v]) => `${k}: ${v}`),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
  ];
  return `${lines.join('\r\n')}\r\n\r\n${o.body.replace(/\n/g, '\r\n')}\r\n`;
}
