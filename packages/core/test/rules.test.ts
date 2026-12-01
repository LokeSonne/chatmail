import { describe, expect, it } from 'vitest';
import { addr } from '../src/address.ts';
import { classifyFeedHeuristic, feedFeatures } from '../src/classify/feed.ts';
import { assignConversation, wasBcc } from '../src/conversation.ts';
import { diffMembership } from '../src/membership.ts';
import { parseMessageIds, parseMime } from '../src/mime/parse.ts';
import { compareSubjects, normalizeSubject } from '../src/subject.ts';
import { decideTopic, threadLookupIds } from '../src/topics.ts';
import { eml, ME, SELF } from './helpers.ts';

const base = { subject: 'Hello', date: 'Tue, 2 Dec 2025 10:00:00 +0000', body: 'Hi' };

describe('subjects', () => {
  it('strips reply prefixes and tags in several languages', () => {
    expect(normalizeSubject('Re: RE: Fwd: [EXT] Floor plan')).toBe('Floor plan');
    expect(normalizeSubject('SV: AW: Vs: Lease start date')).toBe('Lease start date');
    expect(normalizeSubject('Re[2]: Budget')).toBe('Budget');
  });

  it('tells same, renamed and new apart', () => {
    expect(compareSubjects('Revised floor plan — 4th floor', 'Re: Revised floor plan — 4th floor')).toBe('same');
    expect(compareSubjects('Lease start', 'Re: Lease start date')).toBe('renamed');
    expect(compareSubjects('Floor plan rev 3', 'Re: Floor plan rev 4')).toBe('renamed');
    expect(compareSubjects('Revised floor plan — 4th floor', 'Kitchen — glass or open?')).toBe('new');
    expect(compareSubjects('Anything', 'Re:')).toBe('same');
  });
});

describe('parsing', () => {
  it('extracts threading headers and addresses', async () => {
    const m = await parseMime(
      eml({ ...base, id: 'B@x', from: 'Mara Lindqvist <Mara@Lindqvist-ark.dk>', cc: ['erik@lindqvist-ark.dk'], inReplyTo: 'A@x', references: ['Z@x', 'A@x'] }),
    );
    expect(m.messageId).toBe('b@x');
    expect(m.inReplyTo).toBe('a@x');
    expect(m.references).toEqual(['z@x', 'a@x']);
    expect(m.from).toEqual({ name: 'Mara Lindqvist', address: 'mara@lindqvist-ark.dk' });
    expect(m.cc.map((a) => a.address)).toEqual(['erik@lindqvist-ark.dk']);
    expect(threadLookupIds(m)).toEqual(['a@x', 'z@x']);
  });

  it('reads message ID lists', () => {
    expect(parseMessageIds('<a@x>  <B@Y>')).toEqual(['a@x', 'b@y']);
  });
});

describe('chat assignment', () => {
  it('puts a message with one person on To and others on Cc in that person’s chat', async () => {
    const m = await parseMime(eml({ ...base, id: '1@x', from: 'mara@a.dk', to: [ME], cc: ['erik@a.dk'] }));
    expect(assignConversation(m, SELF)).toMatchObject({ key: 'person:mara@a.dk', kind: 'person' });
  });

  it('makes a group when two or more people are addressed directly', async () => {
    const m = await parseMime(eml({ ...base, id: '1@x', from: 'jonas@n.io', to: [ME, 'priya@n.io'] }));
    expect(assignConversation(m, SELF)).toMatchObject({ key: 'group:jonas@n.io,priya@n.io', kind: 'group' });
  });

  it('keys mailing lists by List-Id', async () => {
    const m = await parseMime(eml({ ...base, id: '1@x', from: 'a@b.c', headers: { 'List-Id': 'Board <board.n.io>' } }));
    expect(assignConversation(m, SELF)).toMatchObject({ key: 'list:board.n.io', kind: 'list' });
  });

  it('files outgoing mail under the recipient', async () => {
    const m = await parseMime(eml({ ...base, id: '1@x', from: ME, to: ['sofie@g.com'] }));
    expect(assignConversation(m, SELF).key).toBe('person:sofie@g.com');
  });

  it('detects Bcc', async () => {
    const bcc = await parseMime(eml({ ...base, id: '1@x', from: 'henrik@n.io', to: ['board@n.io'] }));
    const direct = await parseMime(eml({ ...base, id: '2@x', from: 'henrik@n.io', to: [ME] }));
    expect(wasBcc(bcc, SELF)).toBe(true);
    expect(wasBcc(direct, SELF)).toBe(false);
    expect(assignConversation(bcc, SELF)).toMatchObject({ key: 'person:henrik@n.io', kind: 'person' });
  });
});

describe('topics', () => {
  it('starts a linked topic when a reply changes the subject', async () => {
    const m = await parseMime(eml({ ...base, id: '2@x', from: 'erik@a.dk', subject: 'Kitchen — glass or open?', inReplyTo: '1@x' }));
    const d = decideTopic(m, { id: 't1', name: 'Revised floor plan — 4th floor', conversationKey: 'person:mara@a.dk' });
    expect(d).toMatchObject({ kind: 'new', name: 'Kitchen — glass or open?', parent: { id: 't1' } });
  });
});

describe('membership', () => {
  it('reports people added, and removed only on reply-all', async () => {
    const prev = [addr('jonas@n.io'), addr('anna@n.io')];
    const added = await parseMime(eml({ ...base, id: '1@x', from: 'jonas@n.io', to: [ME], cc: ['anna@n.io', 'priya@n.io'] }));
    expect(diffMembership(prev, added, SELF).map((c) => `${c.kind}:${c.person.address}`)).toEqual(['added:priya@n.io']);

    const replyAllWithoutAnna = await parseMime(eml({ ...base, id: '2@x', from: 'jonas@n.io', to: [ME, 'priya@n.io'] }));
    expect(diffMembership(prev, replyAllWithoutAnna, SELF).map((c) => `${c.kind}:${c.person.address}`)).toEqual(['added:priya@n.io', 'removed:anna@n.io']);

    const plainReply = await parseMime(eml({ ...base, id: '3@x', from: 'jonas@n.io', to: [ME] }));
    expect(diffMembership(prev, plainReply, SELF)).toEqual([]);
  });
});

describe('feed heuristics', () => {
  it('treats strong bulk signals as feeds with high confidence', async () => {
    const m = await parseMime(eml({ ...base, id: '1@x', from: 'news@brew.com', headers: { 'List-Unsubscribe': '<mailto:u@brew.com>', Precedence: 'bulk' } }));
    expect(classifyFeedHeuristic(feedFeatures(m))).toMatchObject({ label: 'feed' });
    expect(classifyFeedHeuristic(feedFeatures(m)).confidence).toBeGreaterThan(0.8);
  });

  it('treats a plain message from a person as a person', async () => {
    const m = await parseMime(eml({ ...base, id: '1@x', from: 'sofie@g.com' }));
    expect(classifyFeedHeuristic(feedFeatures(m))).toEqual({ label: 'person', confidence: 0.9, signals: [] });
  });

  it('is unsure about a single weak signal', async () => {
    const m = await parseMime(eml({ ...base, id: '1@x', from: 'info@smallshop.dk' }));
    expect(classifyFeedHeuristic(feedFeatures(m)).confidence).toBeLessThan(0.8);
  });
});
