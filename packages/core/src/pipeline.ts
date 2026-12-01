import { isSelf } from './address.ts';
import { classifyFeedHeuristic, feedFeatures } from './classify/feed.ts';
import { assignConversation, wasBcc } from './conversation.ts';
import type { Store } from './db/store.ts';
import { preferDecision } from './events/materialize.ts';
import type { DecisionEvent } from './events/types.ts';
import { diffMembership, participantsOf } from './membership.ts';
import { parseMime } from './mime/parse.ts';
import { MODEL_THRESHOLD, type FeedModel, type LineModel } from './models.ts';
import { decideTopic, threadLookupIds, type TopicRef } from './topics.ts';
import { keptRanges, splitLines, summarize, trimHeuristic } from './trim/heuristics.ts';
import type { FeedResult, ParsedMessage, TrimResult } from './types.ts';
import { RULES_VERSION } from './version.ts';
import { inInboxFromLabels } from './labels.ts';

export interface PipelineContext {
  store: Store;
  /** The user's own addresses, lower-cased (all aliases). */
  self: ReadonlySet<string>;
  deviceId: string;
  now?: () => number;
  newId?: () => string;
  feedModel?: FeedModel;
  lineModel?: LineModel;
}

export interface ProcessResult {
  messageId: string;
  topicId: string;
  conversationKey: string;
  newTopic: boolean;
  /** Decisions this device made (and logged) for steps 5 and 6. Empty when synced ones were reused. */
  decisions: DecisionEvent[];
  skipped?: 'duplicate';
}

const uuid = () => globalThis.crypto.randomUUID();

/** Runs the pipeline on raw MIME. See `processMessage`. */
export interface RawMeta {
  id?: string;
  providerThreadId?: string;
  /** Provider labels, e.g. Gmail's INBOX, SENT. */
  labels?: string[];
}

export async function processRaw(raw: string | Uint8Array, ctx: PipelineContext, meta: RawMeta = {}): Promise<ProcessResult> {
  const ids = { ...(meta.id ? { id: meta.id } : {}), ...(meta.providerThreadId ? { providerThreadId: meta.providerThreadId } : {}), sentByUser: !!meta.labels?.includes('SENT'), labels: meta.labels ?? [] };
  const parsed = await parseMime(raw, ids);
  // Never store a message that parsed to nothing: it means the bytes were damaged on the way.
  if (!('from' in parsed.headers) && !('date' in parsed.headers) && !('message-id' in parsed.headers)) {
    throw new Error(`Could not read message ${ids.id ?? '(no id)'}: no headers found in ${typeof raw === 'string' ? raw.length : raw.byteLength} bytes.`);
  }
  if (parsed.id && !(await ctx.store.hasMessage(parsed.id))) {
    const bytes = typeof raw === 'string' ? new TextEncoder().encode(raw) : raw;
    await ctx.store.putRaw(parsed.id, bytes, (ctx.now ?? Date.now)(), { ...(meta.providerThreadId ? { threadId: meta.providerThreadId } : {}), ...(meta.labels ? { labels: meta.labels } : {}) });
  }
  return processMessage(parsed, ctx);
}

/**
 * Steps 2–8 of the pipeline for one parsed message (step 1 is `parseMime`).
 *
 * Steps 2, 3, 4, 7 and 8 are deterministic given the rules version. Steps 5
 * (feed) and 6 (trim) reuse a synced decision when one exists; otherwise this
 * device decides, marks the result provisional and logs a decision event.
 */
export async function processMessage(message: ParsedMessage, ctx: PipelineContext): Promise<ProcessResult> {
  const { store } = ctx;
  // Mail the provider marks as sent is the user's, even from an address we did not know (a Send-as alias).
  const self: ReadonlySet<string> = message.sentByUser && !isSelf(message.from, ctx.self) ? new Set([...ctx.self, message.from.address]) : ctx.self;
  const now = ctx.now ?? Date.now;
  const newId = ctx.newId ?? uuid;

  if (await store.hasMessage(message.id)) {
    const existing = (await store.message(message.id))!;
    return { messageId: message.id, topicId: existing.topicId, conversationKey: existing.conversationKey, newTopic: false, decisions: [], skipped: 'duplicate' };
  }

  // 2. Thread: reply headers first, provider thread ID as fallback.
  let parentRow = await store.topicForMessageIds(threadLookupIds(message));
  if (!parentRow && message.providerThreadId) parentRow = await store.topicForProviderThread(message.providerThreadId);
  const parent: TopicRef | undefined = parentRow && { id: parentRow.id, name: parentRow.name, conversationKey: parentRow.conversation_key };

  // 3 + 4. Topic, then chat. Replies stay in their topic's chat.
  const decision = decideTopic(message, parent);
  let topicId: string;
  let conversationKey: string;
  let newTopic = false;
  if (decision.kind === 'new') {
    topicId = newId();
    newTopic = true;
    if (decision.parent) {
      conversationKey = decision.parent.conversationKey;
    } else {
      const assignment = assignConversation(message, self);
      conversationKey = assignment.key;
      await store.upsertConversation({ key: assignment.key, kind: assignment.kind, members: assignment.members, at: message.date });
    }
    await store.insertTopic({
      id: topicId,
      conversation_key: conversationKey,
      name: decision.name,
      parent_topic_id: decision.parent?.id ?? null,
      created_at: message.date,
      last_message_at: message.date,
    });
  } else {
    topicId = decision.topicId;
    conversationKey = decision.conversationKey;
    if (decision.kind === 'renamed') {
      await store.renameTopic(topicId, decision.to);
      await store.insertMembership([
        { id: `${message.id}:renamed`, topic_id: topicId, conversation_key: conversationKey, kind: 'renamed', actor_json: JSON.stringify(message.from), detail: JSON.stringify({ from: decision.from, to: decision.to }), at: message.date },
      ]);
    }
  }
  await store.upsertConversation({ key: conversationKey, kind: 'person', members: [], at: message.date });
  await store.touchTopic(topicId, message.date);

  const outgoing = isSelf(message.from, self);
  const made: DecisionEvent[] = [];

  // 5. Person vs feed.
  let feed: FeedResult;
  let feedProvisional = false;
  const syncedFeed = (await store.decisionsFor(message.id, 'feed')).reduce<DecisionEvent | undefined>((a, b) => preferDecision(a, b), undefined);
  if (outgoing) {
    feed = { label: 'person', confidence: 1 };
  } else if (syncedFeed && syncedFeed.step === 'feed') {
    feed = syncedFeed.result;
  } else {
    const features = feedFeatures(message);
    let modelVersion: string | undefined;
    feed = classifyFeedHeuristic(features);
    if (feed.confidence < MODEL_THRESHOLD && ctx.feedModel) {
      const signals = feed.signals ?? [];
      feed = await ctx.feedModel.predict(features);
      feed = { ...feed, signals: [...signals, `feed classifier ${ctx.feedModel.version}`] };
      modelVersion = ctx.feedModel.version;
    }
    feedProvisional = true;
    made.push({ id: newId(), deviceId: ctx.deviceId, ts: now(), kind: 'decision', step: 'feed', messageId: message.id, rulesVersion: RULES_VERSION, ...(modelVersion ? { modelVersion } : {}), result: feed });
  }

  // 6. Trim quotes, signatures and footers.
  let trim: TrimResult;
  let trimProvisional = false;
  const syncedTrim = (await store.decisionsFor(message.id, 'trim')).reduce<DecisionEvent | undefined>((a, b) => preferDecision(a, b), undefined);
  if (syncedTrim && syncedTrim.step === 'trim') {
    trim = syncedTrim.result;
  } else {
    let modelVersion: string | undefined;
    trim = trimHeuristic(message.text);
    if (trim.confidence < MODEL_THRESHOLD && ctx.lineModel) {
      const lines = splitLines(message.text);
      const predicted = await ctx.lineModel.predict(lines);
      const kept = keptRanges(lines, predicted.labels);
      trim = { kept: kept.length ? kept : trim.kept, hidden: summarize(lines, predicted.labels), confidence: predicted.confidence };
      modelVersion = ctx.lineModel.version;
    }
    trimProvisional = true;
    made.push({ id: newId(), deviceId: ctx.deviceId, ts: now(), kind: 'decision', step: 'trim', messageId: message.id, rulesVersion: RULES_VERSION, ...(modelVersion ? { modelVersion } : {}), result: trim });
  }

  // 7. Membership changes against the previous message in the topic.
  const previous = parentRow ? await store.lastMessageInTopic(decision.kind === 'new' ? parentRow.id : topicId) : undefined;
  const changes = previous ? diffMembership(participantsOf({ ...message, from: previous.from, to: previous.to, cc: previous.cc }, self), message, self) : [];
  await store.insertMembership(
    changes.map((c, i) => ({
      id: `${message.id}:m${i}`,
      topic_id: topicId,
      conversation_key: conversationKey,
      kind: c.kind,
      actor_json: JSON.stringify(c.actor),
      detail: JSON.stringify(c.person),
      at: message.date,
    })),
  );

  // 8. Write.
  for (const a of [message.from, ...message.to, ...message.cc]) await store.upsertPerson(a);
  await store.insertMessage({
    id: message.id,
    messageId: message.messageId,
    ...(message.providerThreadId ? { providerThreadId: message.providerThreadId } : {}),
    topicId,
    conversationKey,
    from: message.from,
    to: message.to,
    cc: message.cc,
    subject: message.subject,
    date: message.date,
    text: message.text,
    kept: trim.kept,
    hidden: trim.hidden,
    feedLabel: feed.label,
    outgoing,
    bcc: wasBcc(message, self),
    attachments: message.attachments,
    provisional: feedProvisional || trimProvisional,
    unread: !outgoing && !!message.labels?.includes('UNREAD'),
    inInbox: inInboxFromLabels(message.labels),
  });
  await store.appendEvents(made, false);
  await store.refreshConversationLabel(conversationKey);

  return { messageId: message.id, topicId, conversationKey, newTopic, decisions: made };
}

/**
 * Applies events that arrived from other devices. Decision events replace this
 * device's provisional results when they win (see `preferDecision`).
 * Returns the IDs of messages whose shown result changed.
 */
export async function ingestRemoteEvents(store: Store, events: import('./events/types.ts').LogEvent[]): Promise<string[]> {
  const added = await store.appendEvents(events, true);
  const changed = new Set<string>();
  for (const e of added) {
    if (e.kind !== 'decision') continue;
    const winner = (await store.decisionsFor(e.messageId, e.step)).reduce<DecisionEvent | undefined>((a, b) => preferDecision(a, b), undefined);
    if (!winner || !(await store.hasMessage(e.messageId))) continue;
    if (winner.step === 'feed') {
      await store.setFeedResult(e.messageId, winner.result.label, false);
      const m = await store.message(e.messageId);
      if (m) await store.refreshConversationLabel(m.conversationKey);
    } else {
      await store.setTrimResult(e.messageId, winner.result, false);
    }
    changed.add(e.messageId);
  }
  return [...changed];
}

/**
 * Rebuilds every chat from the raw mail cache, e.g. after the user's own
 * addresses changed. Decisions already in the log are reused, so feeds and
 * trimming stay as they were; user edits are untouched.
 */
export async function rebuildFromRaw(ctx: PipelineContext): Promise<number> {
  await ctx.store.resetDerived();
  const entries = await ctx.store.rawEntries();
  const parsed: { meta: RawMeta; raw: Uint8Array; date: number }[] = [];
  for (const e of entries) {
    const raw = (await ctx.store.raw(e.id))!;
    const m = await parseMime(raw, { id: e.id });
    parsed.push({ meta: { id: e.id, ...(e.threadId ? { providerThreadId: e.threadId } : {}), labels: e.labels }, raw, date: m.date });
  }
  parsed.sort((a, b) => a.date - b.date || (a.meta.id! < b.meta.id! ? -1 : 1));
  for (const p of parsed) await processRaw(p.raw, ctx, p.meta);
  return parsed.length;
}
