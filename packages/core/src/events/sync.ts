import { open, seal } from './crypto.ts';
import { mergeLogs, type LogEvent } from './types.ts';

/** An app-private folder in the user's own cloud (Drive appDataFolder, OneDrive app folder, iCloud). */
export interface CloudFolder {
  list(): Promise<string[]>;
  read(name: string): Promise<Uint8Array>;
  write(name: string, data: Uint8Array): Promise<void>;
  remove?(name: string): Promise<void>;
}

export const KEYRING_FILE = 'keyring.json';

export function segmentName(deviceId: string, seq: number): string {
  return `seg-${deviceId}-${String(seq).padStart(8, '0')}.log`;
}

export function parseSegmentName(name: string): { deviceId: string; seq: number } | undefined {
  const m = name.match(/^seg-(.+)-(\d{8})\.log$/);
  return m ? { deviceId: m[1]!, seq: Number(m[2]) } : undefined;
}

export async function encodeSegment(key: CryptoKey, events: LogEvent[]): Promise<Uint8Array> {
  const body = events.map((e) => JSON.stringify(e)).join('\n');
  return seal(key, new TextEncoder().encode(body));
}

export async function decodeSegment(key: CryptoKey, data: Uint8Array): Promise<LogEvent[]> {
  const text = new TextDecoder().decode(await open(key, data));
  return text ? text.split('\n').map((l) => JSON.parse(l) as LogEvent) : [];
}

export interface SyncState {
  /** Next segment number this device will write. */
  nextSeq: number;
  /** Segment files already read from the cloud. */
  seen: string[];
}

/**
 * Append-only sync of the event log through a cloud folder.
 *
 * Each device writes only its own segment files and never edits another
 * device's, so the storage layer has no write conflicts. Reading every segment
 * and merging with `mergeLogs` gives every device the same event set.
 */
export class LogSync {
  constructor(
    private readonly folder: CloudFolder,
    private readonly key: CryptoKey,
    private readonly deviceId: string,
    private state: SyncState = { nextSeq: 0, seen: [] },
  ) {}

  get syncState(): SyncState {
    return { nextSeq: this.state.nextSeq, seen: [...this.state.seen] };
  }

  /** Uploads local events not yet synced as one new segment. */
  async push(events: LogEvent[]): Promise<string | undefined> {
    if (events.length === 0) return undefined;
    const name = segmentName(this.deviceId, this.state.nextSeq);
    await this.folder.write(name, await encodeSegment(this.key, events));
    this.state = { nextSeq: this.state.nextSeq + 1, seen: [...this.state.seen, name] };
    return name;
  }

  /** Downloads segments not seen before and returns their events, merged and ordered. */
  async pull(): Promise<LogEvent[]> {
    const names = (await this.folder.list()).filter((n) => parseSegmentName(n) && !this.state.seen.includes(n)).sort();
    const batches: LogEvent[][] = [];
    for (const name of names) batches.push(await decodeSegment(this.key, await this.folder.read(name)));
    this.state = { ...this.state, seen: [...this.state.seen, ...names] };
    return mergeLogs(...batches);
  }
}

/** In-memory folder, for tests and for running without a cloud account. */
export class MemoryFolder implements CloudFolder {
  readonly files = new Map<string, Uint8Array>();
  async list() {
    return [...this.files.keys()];
  }
  async read(name: string) {
    const f = this.files.get(name);
    if (!f) throw new Error(`no such file ${name}`);
    return f;
  }
  async write(name: string, data: Uint8Array) {
    this.files.set(name, data);
  }
  async remove(name: string) {
    this.files.delete(name);
  }
}
