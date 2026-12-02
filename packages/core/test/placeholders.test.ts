import { describe, expect, it } from 'vitest';
import { shownAttachments, stripImagePlaceholders } from '../src/placeholders.ts';
import type { AttachmentMeta } from '../src/types.ts';

describe('image placeholders in plain text', () => {
  it('removes the forms mail programs write', () => {
    expect(stripImagePlaceholders('See the poll:\n<group-poll.png>\n<group-poll.png>\n<group-poll.png>\nVote by Friday')).toBe('See the poll:\nVote by Friday');
    expect(stripImagePlaceholders('[01b689c0-d2f4-49f1-8ce7-98512e4fd212.png] [2e9201be-a2eb-4a39-b250-ac313c8f2992.png]')).toBe('');
    expect(stripImagePlaceholders('Thanks!\n\nBest,\nErik\n[image001.png]\n[cid:image002.jpg@01DA1234.ABCD]')).toBe('Thanks!\n\nBest,\nErik');
    expect(stripImagePlaceholders('Logo below [image: Lindqvist Arkitekter] ok')).toBe('Logo below  ok');
  });

  it('leaves ordinary text, addresses and links alone', () => {
    const text = 'Use [this option] and mail <erik@a.dk> or see <https://x.dk/plan.png> and [rev 3]';
    expect(stripImagePlaceholders(text)).toBe(text);
    expect(stripImagePlaceholders('a < b and c > d')).toBe('a < b and c > d');
  });
});

describe('embedded images shown with a message', () => {
  const a = (filename: string, size: number, inline: boolean, mimeType = 'image/png'): AttachmentMeta => ({ filename, mimeType, size, inline, part: 0 });

  it('shows attachments, big embedded images once each, and hides logos', () => {
    const shown = shownAttachments([
      a('report.pdf', 5_000, false, 'application/pdf'),
      a('logo.png', 4_000, true),
      a('group-poll.png', 80_000, true),
      a('group-poll.png', 80_000, true),
      a('group-poll.png', 80_000, true),
      a('screenshot.png', 300_000, true),
    ]);
    expect(shown.map((x) => x.filename)).toEqual(['report.pdf', 'group-poll.png', 'screenshot.png']);
  });
});
