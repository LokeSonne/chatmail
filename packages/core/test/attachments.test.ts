import { describe, expect, it } from 'vitest';
import { addr } from '../src/address.ts';
import { attachmentsSize, buildMime, MAX_ATTACHMENT_BYTES } from '../src/compose.ts';
import { materialize } from '../src/events/materialize.ts';
import { GmailClient } from '../src/gmail/client.ts';
import type { FetchLike } from '../src/http.ts';
import { extractAttachment, parseMime } from '../src/mime/parse.ts';
import { processRaw } from '../src/pipeline.ts';
import { RateLimiter } from '../src/ratelimit.ts';
import { buildTimeline } from '../src/view.ts';
import { ME, newContext } from './helpers.ts';

const pdf = new TextEncoder().encode('%PDF-1.4\n% Floor plan\n');
const bytes = Uint8Array.from({ length: 300 }, (_, i) => i % 256);

describe('sending attachments', () => {
  it('builds multipart mail whose files come back byte for byte, with non-ASCII names', async () => {
    const mime = buildMime({
      from: addr(ME),
      to: [addr('erik@a.dk')],
      cc: [],
      subject: 'Plans',
      text: 'Both attached.',
      attachments: [
        { filename: 'Floorplan_4F_rev3.pdf', mimeType: 'application/pdf', content: pdf },
        { filename: 'Køkken skitse.bin', mimeType: 'application/octet-stream', content: bytes },
      ],
    });
    const parsed = await parseMime(mime);
    expect(parsed.text.trim()).toBe('Both attached.');
    expect(parsed.attachments.map((a) => [a.filename, a.mimeType, a.size, a.part, a.inline])).toEqual([
      ['Floorplan_4F_rev3.pdf', 'application/pdf', pdf.length, 0, false],
      ['Køkken skitse.bin', 'application/octet-stream', bytes.length, 1, false],
    ]);
    expect((await extractAttachment(mime, 1)).content).toEqual(bytes);
    expect((await extractAttachment(mime, 0)).content).toEqual(pdf);
  });

  it('keeps plain text mail single-part when there is nothing attached', () => {
    expect(buildMime({ from: addr(ME), to: [addr('a@b.c')], cc: [], subject: 'Hi', text: 'Hi' })).not.toContain('multipart');
  });

  it('measures the total against Gmail’s 25 MB limit', () => {
    expect(attachmentsSize([{ content: pdf }, { content: bytes }])).toBe(pdf.length + bytes.length);
    expect(MAX_ATTACHMENT_BYTES).toBe(25 * 1024 * 1024);
  });
});

describe('inline images', () => {
  it('flags signature logos as inline and leaves them out of the chat', async () => {
    const boundary = 'b1';
    const raw = [
      'From: Mara <mara@a.dk>',
      `To: ${ME}`,
      'Subject: Rev 3',
      'Date: Mon, 1 Dec 2025 10:00:00 +0000',
      'Message-ID: <r3@a.dk>',
      'MIME-Version: 1.0',
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/html; charset=utf-8',
      '',
      '<p>Here is rev 3.</p><img src="cid:logo@a.dk">',
      `--${boundary}`,
      'Content-Type: image/png; name="logo.png"',
      'Content-Disposition: inline; filename="logo.png"',
      'Content-ID: <logo@a.dk>',
      'Content-Transfer-Encoding: base64',
      '',
      'iVBORw0KGgo=',
      `--${boundary}`,
      'Content-Type: application/pdf; name="rev3.pdf"',
      'Content-Disposition: attachment; filename="rev3.pdf"',
      'Content-Transfer-Encoding: base64',
      '',
      btoa('%PDF-1.4'),
      `--${boundary}--`,
      '',
    ].join('\r\n');
    const parsed = await parseMime(raw);
    expect(parsed.attachments.map((a) => [a.filename, a.inline])).toEqual([
      ['logo.png', true],
      ['rev3.pdf', false],
    ]);

    const ctx = await newContext();
    await processRaw(raw, ctx, { id: 'r3' });
    const timeline = await buildTimeline(ctx.store, materialize([]), 'person:mara@a.dk', ctx.self);
    const msg = timeline.find((i) => i.type === 'message')!;
    expect(msg.type === 'message' && msg.attachments.map((a) => a.filename)).toEqual(['rev3.pdf']);
    // The file comes out of the cached raw mail, no extra download.
    expect(new TextDecoder().decode((await extractAttachment((await ctx.store.raw('r3'))!, 1)).content)).toBe('%PDF-1.4');
  });
});

describe('Gmail send', () => {
  it('uses the upload endpoint with the thread ID and the message as message/rfc822', async () => {
    let seen: { url: string; type: string; body: string } | undefined;
    const fetchImpl: FetchLike = async (url, init) => {
      seen = { url, type: init?.headers?.['Content-Type'] ?? '', body: String(init?.body) };
      return { ok: true, status: 200, json: async () => ({}), text: async () => '{"id":"s1","threadId":"t1"}', arrayBuffer: async () => new ArrayBuffer(0) };
    };
    const gmail = new GmailClient(async () => 't', fetchImpl, new RateLimiter(1e9, 1e9));
    const mime = buildMime({ from: addr(ME), to: [addr('a@b.c')], cc: [], subject: 'Hi', text: 'Hi', attachments: [{ filename: 'a.pdf', mimeType: 'application/pdf', content: pdf }] });
    expect(await gmail.send(mime, 't1')).toEqual({ id: 's1', threadId: 't1' });
    expect(seen!.url).toBe('https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart');
    const boundary = seen!.type.match(/boundary=(\S+)/)![1];
    expect(seen!.body).toContain(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{"threadId":"t1"}`);
    expect(seen!.body).toContain(`Content-Type: message/rfc822\r\n\r\n${mime}`);
    expect(seen!.body.endsWith(`--${boundary}--\r\n`)).toBe(true);
  });
});

describe('file-only messages', () => {
  it('preview as the file name in the chat list', async () => {
    const { listConversations } = await import('../src/view.ts');
    const ctx = await newContext();
    const mime = buildMime({ from: addr(ME), to: [addr('ana@x.org')], cc: [], subject: 'Plan', text: '', attachments: [{ filename: 'plan.pdf', mimeType: 'application/pdf', content: pdf }, { filename: 'b.pdf', mimeType: 'application/pdf', content: pdf }] });
    await processRaw(mime, ctx, { id: 's1', labels: ['SENT'] });
    const [c] = await listConversations(ctx.store, materialize([]), ctx.self);
    expect(c!.preview).toBe('You: plan.pdf and 1 more');
  });
});

describe('photos marked inline', () => {
  const mixed = (parts: string[]) =>
    [
      'From: Sofie <sofie@g.com>',
      `To: ${ME}`,
      'Subject: Photos',
      'Date: Mon, 1 Dec 2025 10:00:00 +0000',
      'Message-ID: <p@g.com>',
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="b"',
      '',
      ...parts.flatMap((p) => ['--b', p]),
      '--b--',
      '',
    ].join('\r\n');
  const png = 'iVBORw0KGgo=';

  it('treats an iPhone photo (disposition inline, no cid reference) as an attachment', async () => {
    const raw = mixed([
      'Content-Type: text/plain; charset=utf-8\r\n\r\nFrom the trip',
      `Content-Type: image/jpeg; name="IMG_1234.jpeg"\r\nContent-Disposition: inline; filename="IMG_1234.jpeg"\r\nContent-Transfer-Encoding: base64\r\n\r\n${png}`,
    ]);
    const parsed = await parseMime(raw);
    expect(parsed.attachments.map((a) => [a.filename, a.mimeType, a.inline])).toEqual([['IMG_1234.jpeg', 'image/jpeg', false]]);
  });

  it('still hides an image the HTML places with cid:, and parts of multipart/related', async () => {
    const raw = mixed([
      'Content-Type: text/html; charset=utf-8\r\n\r\n<p>Hi</p><img src="cid:Logo@G">',
      `Content-Type: image/png; name="logo.png"\r\nContent-ID: <logo@g>\r\nContent-Transfer-Encoding: base64\r\n\r\n${png}`,
      `Content-Type: image/png; name="unused.png"\r\nContent-ID: <other@g>\r\nContent-Transfer-Encoding: base64\r\n\r\n${png}`,
    ]);
    expect((await parseMime(raw)).attachments.map((a) => [a.filename, a.inline])).toEqual([
      ['logo.png', true],
      ['unused.png', false],
    ]);
  });
});
