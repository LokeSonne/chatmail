import { describe, expect, it } from 'vitest';
import { createKeyring, exportKey, importKey, unlockKeyring } from '../src/events/crypto.ts';
import { effectiveTopic, materialize, preferDecision } from '../src/events/materialize.ts';
import { LogSync, MemoryFolder } from '../src/events/sync.ts';
import { mergeLogs, type DecisionBody, type DecisionEvent, type LogEvent, type UserEventBody } from '../src/events/types.ts';

const ev = (id: string, deviceId: string, ts: number, body: UserEventBody | DecisionBody) => ({ id, deviceId, ts, ...body }) as LogEvent;

describe('materialize', () => {
  it('applies last-writer-wins per target in the shared order', () => {
    const state = materialize([
      ev('2', 'b', 10, { kind: 'topic.rename', topicId: 't', name: 'From B' }),
      ev('1', 'a', 10, { kind: 'topic.rename', topicId: 't', name: 'From A' }),
    ]);
    // Same timestamp: device "b" sorts after "a", so B's rename is applied last.
    expect(state.topicNames.get('t')).toBe('From B');
  });

  it('follows merge chains, ignores cycles and supports unmerge', () => {
    const state = materialize([
      ev('1', 'a', 1, { kind: 'topic.merge', sourceTopicId: 'x', targetTopicId: 'y' }),
      ev('2', 'a', 2, { kind: 'topic.merge', sourceTopicId: 'y', targetTopicId: 'z' }),
      ev('3', 'a', 3, { kind: 'topic.merge', sourceTopicId: 'z', targetTopicId: 'x' }),
    ]);
    expect(effectiveTopic(state, 'x')).toBe('z');
    expect(effectiveTopic(state, 'z')).toBe('z');
    const undone = materialize([ev('1', 'a', 1, { kind: 'topic.merge', sourceTopicId: 'x', targetTopicId: 'y' }), ev('2', 'a', 2, { kind: 'topic.unmerge', sourceTopicId: 'x' })]);
    expect(effectiveTopic(undone, 'x')).toBe('x');
  });

  it('prefers the earliest decision within a rules version and the newest rules version overall', () => {
    const base = { kind: 'decision', step: 'feed', messageId: 'm', result: { label: 'feed', confidence: 0.9 } } as const;
    const early = { id: 'e', deviceId: 'b', ts: 1, rulesVersion: 1, ...base } as DecisionEvent;
    const late = { id: 'l', deviceId: 'a', ts: 2, rulesVersion: 1, ...base } as DecisionEvent;
    const newer = { id: 'n', deviceId: 'a', ts: 3, rulesVersion: 2, ...base } as DecisionEvent;
    expect(preferDecision(late, early).id).toBe('e');
    expect(preferDecision(early, late).id).toBe('e');
    expect(preferDecision(early, newer).id).toBe('n');
  });

  it('de-duplicates merged logs by ID', () => {
    const a = ev('1', 'a', 1, { kind: 'topic.rename', topicId: 't', name: 'x' });
    expect(mergeLogs([a], [a, ev('2', 'b', 0, { kind: 'topic.rename', topicId: 't', name: 'y' })]).map((e) => e.id)).toEqual(['2', '1']);
  });
});

describe('encrypted sync', () => {
  it('unlocks the data key with the passphrase and rejects a wrong one', async () => {
    const { keyring, key } = await createKeyring('correct horse', 1_000);
    const again = await unlockKeyring(keyring, 'correct horse');
    expect(await exportKey(again)).toBe(await exportKey(key));
    await expect(unlockKeyring(keyring, 'wrong')).rejects.toThrow();
  });

  it('lets two devices exchange events through a shared folder and converge', async () => {
    const { key } = await createKeyring('pw', 1_000);
    const keyB = await importKey(await exportKey(key));
    const folder = new MemoryFolder();
    const a = new LogSync(folder, key, 'dev-a');
    const b = new LogSync(folder, keyB, 'dev-b');
    const eA = ev('a1', 'dev-a', 1, { kind: 'topic.rename', topicId: 't', name: 'A' });
    const eB = ev('b1', 'dev-b', 2, { kind: 'topic.rename', topicId: 't', name: 'B' });

    await a.push([eA]);
    await b.push([eB]);
    const seenByA = mergeLogs([eA], await a.pull());
    const seenByB = mergeLogs([eB], await b.pull());
    expect(seenByA).toEqual(seenByB);
    expect(materialize(seenByA).topicNames.get('t')).toBe('B');

    // Segments are encrypted at rest.
    const bytes = [...folder.files.values()][0]!;
    expect(new TextDecoder().decode(bytes)).not.toContain('topic.rename');
    // Nothing new on a second pull.
    expect(await a.pull()).toEqual([]);
  });
});
