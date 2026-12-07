/**
 * Sample mail for demo mode. It is processed by the real pipeline, so the demo
 * shows what the rules actually produce: topics, renames, new topics, Feeds,
 * trimmed quotes and signatures, a group with someone added, and a Bcc.
 */

export const DEMO_SELF = 'you@example.com';

interface Demo {
  id: string;
  from: string;
  to?: string[];
  cc?: string[];
  subject: string;
  date: string;
  inReplyTo?: string;
  headers?: Record<string, string>;
  body: string;
  /** Gmail labels; defaults to INBOX (read). */
  labels?: string[];
  attachments?: { filename: string; mimeType: string; content: string }[];
}

const ME = `You <${DEMO_SELF}>`;

/** A simple floor-plan sketch, so the demo shows image previews. */
function sketch(label: string, glass: boolean): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320" viewBox="0 0 480 320">
<rect width="480" height="320" fill="#faf8f2"/>
<rect x="40" y="40" width="400" height="240" fill="none" stroke="#2b2b2b" stroke-width="6"/>
<rect x="60" y="60" width="160" height="60" fill="#d9cbb3" stroke="#2b2b2b" stroke-width="2"/>
<text x="140" y="96" font-family="sans-serif" font-size="16" text-anchor="middle" fill="#2b2b2b">Kitchen</text>
${glass ? '<line x1="240" y1="40" x2="240" y2="280" stroke="#4aa3df" stroke-width="8" stroke-dasharray="2 0"/>' : ''}
<rect x="300" y="160" width="110" height="80" fill="#c9d7c2" stroke="#2b2b2b" stroke-width="2"/>
<text x="355" y="206" font-family="sans-serif" font-size="14" text-anchor="middle" fill="#2b2b2b">Desks</text>
<text x="240" y="310" font-family="sans-serif" font-size="18" text-anchor="middle" fill="#2b2b2b">${label}</text>
</svg>`;
}

/** A tiny valid one-page PDF, so opening the demo attachment works. */
const DEMO_PDF =
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 52>>stream\nBT /F1 18 Tf 40 100 Td (Floor plan, 4th floor, rev 3) Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n';

const mails: Demo[] = [
  {
    id: 'lease-1@lindqvist-ark.dk',
    from: 'Mara Lindqvist <mara@lindqvist-ark.dk>',
    cc: ['Erik Holm <erik@lindqvist-ark.dk>'],
    subject: 'Lease start',
    date: '2025-11-18T14:05:00Z',
    body: 'Landlord confirmed they can hand over keys on 1 February. Does that still work for your move?\n\nBest,\nMara\nArchitect, Lindqvist Arkitekter\n+45 33 12 34 56\nwww.lindqvist-ark.dk',
  },
  {
    id: 'lease-2@example.com',
    from: ME,
    to: ['Mara Lindqvist <mara@lindqvist-ark.dk>'],
    cc: ['Erik Holm <erik@lindqvist-ark.dk>'],
    subject: 'Re: Lease start date',
    date: '2025-11-18T14:20:00Z',
    inReplyTo: 'lease-1@lindqvist-ark.dk',
    body: 'Works for us. Let’s lock it in.\n\nOn Tue, 18 Nov 2025 at 14:05, Mara Lindqvist <mara@lindqvist-ark.dk> wrote:\n> Landlord confirmed they can hand over keys on 1 February.',
  },
  {
    id: 'plan-1@lindqvist-ark.dk',
    from: 'Mara Lindqvist <mara@lindqvist-ark.dk>',
    cc: ['Erik Holm <erik@lindqvist-ark.dk>'],
    subject: 'Revised floor plan — 4th floor',
    date: '2025-12-01T10:31:00Z',
    body: 'Hi! Here’s rev 3 with the meeting room moved to the window side, as discussed.\n\nSent from my iPhone',
    attachments: [{ filename: 'Floorplan_4F_rev3.pdf', mimeType: 'application/pdf', content: DEMO_PDF }],
  },
  {
    id: 'kitchen-1@lindqvist-ark.dk',
    labels: ['INBOX', 'UNREAD'],
    from: 'Erik Holm <erik@lindqvist-ark.dk>',
    cc: ['Mara Lindqvist <mara@lindqvist-ark.dk>'],
    subject: 'Kitchen — glass or open?',
    date: '2025-12-01T10:42:00Z',
    inReplyTo: 'plan-1@lindqvist-ark.dk',
    body: 'Splitting this out so it doesn’t get lost: do you want the kitchen kept open, or closed off with glass?\nGlass adds roughly two weeks.\n\nOn Mon, 1 Dec 2025 at 10:31, Mara Lindqvist <mara@lindqvist-ark.dk> wrote:\n> Hi! Here’s rev 3 with the meeting room moved to the window side.\n> Mara',
    attachments: [
      { filename: 'kitchen-open.svg', mimeType: 'image/svg+xml', content: sketch('Open kitchen', false) },
      { filename: 'kitchen-glass.svg', mimeType: 'image/svg+xml', content: sketch('Glass wall', true) },
    ],
  },
  {
    id: 'hiring-1@northbeam.io',
    from: 'Jonas Berg <jonas@northbeam.io>',
    to: [ME, 'Anna Kjær <anna@northbeam.io>'],
    subject: 'Hiring plan draft',
    date: '2025-12-01T08:50:00Z',
    body: 'First pass at the hiring plan is in the sheet. Comments welcome before Thursday.',
  },
  {
    id: 'hiring-2@northbeam.io',
    from: 'Jonas Berg <jonas@northbeam.io>',
    to: [ME, 'Anna Kjær <anna@northbeam.io>'],
    cc: ['Priya Nair <priya@northbeam.io>'],
    subject: 'Re: Hiring plan draft',
    date: '2025-12-01T09:02:00Z',
    inReplyTo: 'hiring-1@northbeam.io',
    body: 'Adding Priya, who owns the data team budget.',
  },
  {
    id: 'hiring-3@northbeam.io',
    labels: ['INBOX', 'UNREAD'],
    from: 'Priya Nair <priya@northbeam.io>',
    to: [ME, 'Jonas Berg <jonas@northbeam.io>', 'Anna Kjær <anna@northbeam.io>'],
    subject: 'Re: Hiring plan draft',
    date: '2025-12-01T09:15:00Z',
    inReplyTo: 'hiring-2@northbeam.io',
    body: 'Thanks for looping me in. Can we move the data role up to January?\n\n________________________________\nFrom: Jonas Berg <jonas@northbeam.io>\nSent: Monday, 1 December 2025 09:02\nTo: Priya Nair\nSubject: Re: Hiring plan draft\n\nAdding Priya, who owns the data team budget.',
  },
  {
    id: 'board-1@northbeam.io',
    labels: ['INBOX', 'UNREAD'],
    from: 'Henrik Dahl <henrik@northbeam.io>',
    to: ['Board <board@northbeam.io>'],
    subject: 'Board update — December',
    date: '2025-12-01T08:12:00Z',
    body: 'Sharing the December board update with the group. The deck has the numbers; happy to take questions before the meeting.\n\n-- \nHenrik Dahl\nCFO, Northbeam',
  },
  {
    id: 'dinner-1@gmail.com',
    from: 'Sofie Hansen <sofie.hansen@example.org>',
    subject: 'Dinner on Friday?',
    date: '2025-11-30T18:02:00Z',
    body: 'Are you free Friday? Thinking that new place on Jægersborggade.',
  },
  {
    id: 'dinner-2@example.com',
    from: ME,
    to: ['Sofie Hansen <sofie.hansen@example.org>'],
    subject: 'Re: Dinner on Friday?',
    date: '2025-11-30T18:30:00Z',
    inReplyTo: 'dinner-1@gmail.com',
    body: 'Yes! 19:00?',
  },
  {
    id: 'dinner-3@gmail.com',
    from: 'Sofie Hansen <sofie.hansen@example.org>',
    subject: 'Re: Dinner on Friday?',
    date: '2025-11-30T18:34:00Z',
    inReplyTo: 'dinner-2@example.com',
    body: 'Perfect, I’ll book a table for two.',
  },
  {
    id: 'invoice-2291@northwind.dk',
    from: 'Northwind Accounting <invoices@northwind.dk>',
    subject: 'Invoice #2291 — November',
    date: '2025-11-24T09:00:00Z',
    body: 'Please find November’s invoice attached. Payment due within 14 days.\n\nThis email and any attachments are confidential and intended solely for the addressee.\nIf you received this email in error, please notify the sender.',
  },
  {
    id: 'brew-1@news.example.com',
    labels: ['INBOX', 'UNREAD'],
    from: 'Morning Brew <crew@news.example.com>',
    subject: 'Rates hold steady; retail earnings this week',
    date: '2025-12-01T07:00:00Z',
    headers: { 'List-Unsubscribe': '<mailto:unsub@news.example.com>', 'List-Id': 'Morning Brew <brew.news.example.com>', Precedence: 'bulk' },
    body: 'Good morning. Here is what moved markets yesterday.',
  },
  {
    id: 'gh-1@notifications.example.com',
    labels: ['INBOX', 'UNREAD'],
    from: 'GitHub <notifications@notifications.example.com>',
    subject: '2 review requests waiting',
    date: '2025-12-01T06:40:00Z',
    headers: { 'Auto-Submitted': 'auto-generated', 'List-Unsubscribe': '<mailto:u@notifications.example.com>' },
    body: 'You have 2 pull requests waiting for your review.',
  },
];

function toEml(m: Demo): string {
  const headers = [
    `From: ${m.from}`,
    `To: ${(m.to ?? [ME]).join(', ')}`,
    ...(m.cc ? [`Cc: ${m.cc.join(', ')}`] : []),
    `Subject: ${m.subject}`,
    `Date: ${new Date(m.date).toUTCString()}`,
    `Message-ID: <${m.id}>`,
    ...(m.inReplyTo ? [`In-Reply-To: <${m.inReplyTo}>`, `References: <${m.inReplyTo}>`] : []),
    ...Object.entries(m.headers ?? {}).map(([k, v]) => `${k}: ${v}`),
    'MIME-Version: 1.0',
  ];
  const text = ['Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: 8bit', '', m.body.replace(/\n/g, '\r\n')].join('\r\n');
  if (!m.attachments?.length) return `${[...headers, text].join('\r\n')}\r\n`;
  const b = 'demo-boundary';
  const files = m.attachments.map((a) =>
    [`Content-Type: ${a.mimeType}; name="${a.filename}"`, `Content-Disposition: attachment; filename="${a.filename}"`, 'Content-Transfer-Encoding: base64', '', btoa(a.content)].join('\r\n'),
  );
  return [...headers, `Content-Type: multipart/mixed; boundary="${b}"`, '', `--${b}`, text, ...files.map((f) => `--${b}\r\n${f}`), `--${b}--`, ''].join('\r\n');
}

/** Demo mail as raw MIME, oldest first. */
export function demoMail(): { id: string; raw: string; labels: string[] }[] {
  return [...mails]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((m) => ({ id: m.id, raw: toEml(m), labels: m.labels ?? (m.from.includes(DEMO_SELF) ? ['SENT'] : ['INBOX']) }));
}

/** How long after start the demo's "new mail" arrives, to show live delivery and notifications. */
export const DEMO_ARRIVAL_MS = 20_000;

/** A reply from Sofie that arrives while the demo is open. */
export function demoArrival(now: number): { id: string; raw: string; labels: string[] } {
  const m: Demo = {
    id: 'dinner-4@gmail.com',
    from: 'Sofie Hansen <sofie.hansen@example.org>',
    subject: 'Re: Dinner on Friday?',
    date: new Date(now).toISOString(),
    inReplyTo: 'dinner-3@gmail.com',
    body: 'Booked! 19:00, under Hansen. Shall we get a drink nearby first?',
  };
  return { id: m.id, raw: toEml(m), labels: ['INBOX', 'UNREAD'] };
}
