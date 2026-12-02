import { authedFetch, type FetchLike, type TokenProvider } from '../http.ts';
import type { CloudFolder } from '../events/sync.ts';

/**
 * The event log's home for Gmail users: Google Drive's hidden `appDataFolder`.
 * Needs only the `drive.appdata` scope; the app cannot see the user's other files.
 */
export class DriveAppFolder implements CloudFolder {
  private ids = new Map<string, string>();

  constructor(
    private readonly token: TokenProvider,
    private readonly fetchImpl: FetchLike = globalThis.fetch as unknown as FetchLike,
  ) {}

  async list(): Promise<string[]> {
    const names: string[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({ spaces: 'appDataFolder', fields: 'nextPageToken, files(id, name)', pageSize: '1000' });
      if (pageToken) params.set('pageToken', pageToken);
      const res = await (await authedFetch(this.fetchImpl, this.token, `https://www.googleapis.com/drive/v3/files?${params}`)).json();
      for (const f of res.files ?? []) {
        this.ids.set(f.name, f.id);
        names.push(f.name);
      }
      pageToken = res.nextPageToken;
    } while (pageToken);
    return names;
  }

  async read(name: string): Promise<Uint8Array> {
    if (!this.ids.has(name)) await this.list();
    const id = this.ids.get(name);
    if (!id) throw new Error(`no such file ${name}`);
    const res = await authedFetch(this.fetchImpl, this.token, `https://www.googleapis.com/drive/v3/files/${id}?alt=media`);
    return new Uint8Array(await res.arrayBuffer());
  }

  async write(name: string, data: Uint8Array): Promise<void> {
    const boundary = `cm${globalThis.crypto.randomUUID()}`;
    const meta = JSON.stringify({ name, parents: ['appDataFolder'] });
    const head = new TextEncoder().encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`);
    const tail = new TextEncoder().encode(`\r\n--${boundary}--`);
    const body = new Uint8Array(head.length + data.length + tail.length);
    body.set(head, 0);
    body.set(data, head.length);
    body.set(tail, head.length + data.length);
    const res = await authedFetch(this.fetchImpl, this.token, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
    this.ids.set(name, (await res.json()).id);
  }
}
