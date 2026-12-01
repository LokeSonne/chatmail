import { shortName, type Address, type ConversationSummary, type RecipientChip, type ReplyDefaults, type TimelineItem } from '@chatmail/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Backend, FileInfo, TopicInfo } from './backend/backend.ts';
import { Composer } from './components/Composer.tsx';
import { ConversationList } from './components/ConversationList.tsx';
import { Details } from './components/Details.tsx';
import { NewMessage } from './components/NewMessage.tsx';
import { ChatActions } from './components/ChatActions.tsx';
import { Timeline } from './components/Timeline.tsx';
import { Avatar, Icon } from './components/ui.tsx';

type Box = 'chats' | 'feeds' | 'done';

interface Open {
  timeline: TimelineItem[];
  topics: TopicInfo[];
  people: Address[];
  files: FileInfo[];
  topicId: string | undefined;
  defaults: ReplyDefaults;
}

export function App({ backend }: { backend: Backend }) {
  const [box, setBox] = useState<Box>('chats');
  const [all, setAll] = useState<ConversationSummary[]>([]);
  const [selected, setSelected] = useState<string>();
  const [open, setOpen] = useState<Open>();
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<Set<string>>();
  const [topicChoice, setTopicChoice] = useState<Record<string, string>>({});
  const [syncing, setSyncing] = useState<string>();
  const [notice, setNotice] = useState<string | undefined>(backend.notice);
  const [signingIn, setSigningIn] = useState(false);
  const [composing, setComposing] = useState(false);
  const [backfill, setBackfill] = useState<Awaited<ReturnType<Backend['backfill']>>>();
  const [loadingOlder, setLoadingOlder] = useState<string>();
  const [version, setVersion] = useState(0);
  const [stats, setStats] = useState<Awaited<ReturnType<Backend['stats']>>>();

  useEffect(() => backend.onChange(() => setVersion((v) => v + 1)), [backend]);

  useEffect(() => {
    void backend.conversations().then(setAll);
    void backend.stats().then(setStats);
    void backend.backfill().then(setBackfill);
  }, [backend, version]);

  useEffect(() => {
    if (!query.trim()) return setMatches(undefined);
    const t = setTimeout(() => void backend.searchConversations(query.trim()).then(setMatches), 150);
    return () => clearTimeout(t);
  }, [backend, query, version]);

  const inBox = (c: ConversationSummary, b: Box) => (b === 'done' ? c.done || c.snoozed : !c.done && !c.snoozed && c.label === (b === 'feeds' ? 'feed' : 'person'));
  const items = useMemo(
    () => all.filter((c) => inBox(c, box)).filter((c) => !matches || matches.has(c.key) || c.title.toLowerCase().includes(query.toLowerCase())),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [all, box, matches, query],
  );
  const unreadIn = (b: Box) => all.filter((c) => inBox(c, b) && c.unread > 0).length;
  const chatUnread = unreadIn('chats');
  const feedUnread = unreadIn('feeds');

  // Snoozed chats come back on time: re-check the list every minute, even in demo mode.
  useEffect(() => {
    const tick = setInterval(() => setVersion((v) => v + 1), 60_000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    if (!selected || !items.some((c) => c.key === selected)) setSelected(items[0]?.key);
  }, [items, selected]);

  const load = useCallback(async () => {
    if (!selected) return setOpen(undefined);
    const [timeline, topics, people, files] = await Promise.all([backend.timeline(selected), backend.topics(selected), backend.people(selected), backend.files(selected)]);
    const lastTopic = [...timeline].reverse().find((i) => i.type === 'topic');
    const fallback = lastTopic?.type === 'topic' ? lastTopic.topicId : topics[0]?.id;
    const topicId = topicChoice[selected] && topics.some((t) => t.id === topicChoice[selected]) ? topicChoice[selected] : fallback;
    const defaults = topicId ? await backend.replyDefaults(topicId) : { chips: [], bccWarning: false };
    setOpen({ timeline, topics, people, files, topicId, defaults });
  }, [backend, selected, topicChoice]);

  useEffect(() => {
    void load();
  }, [load, version]);

  const conversation = all.find((c) => c.key === selected);

  /** Runs an action and shows its error, e.g. Gmail refusing an archive. */
  async function act(what: string, p: Promise<unknown>) {
    try {
      await p;
    } catch (e) {
      setNotice(`${what} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // Opening a chat marks it read, in Gmail too, unless the user just chose "Mark unread" for it.
  const markedUnread = useRef<string>();
  useEffect(() => {
    if (!conversation || conversation.unread === 0) return;
    if (markedUnread.current === conversation.key) return;
    const t = setTimeout(() => void act('Marking as read', backend.markRead(conversation.key)), 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversation?.key, conversation?.unread]);
  useEffect(() => {
    if (markedUnread.current && markedUnread.current !== selected) markedUnread.current = undefined;
  }, [selected]);

  async function sync() {
    setSyncing('Syncing…');
    try {
      await backend.sync((n) => setSyncing(`Fetched ${n}`));
      setNotice(undefined);
    } catch (e) {
      setNotice(`Sync failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSyncing(undefined);
    }
  }

  // No push yet (the doorbell server is phase 2): check for new mail on start, every minute, and when the window gets focus.
  // An incremental check costs 2 Gmail quota units.
  useEffect(() => {
    if (backend.account.demo) return;
    void sync();
    const every = setInterval(() => void sync(), 60_000);
    const onFocus = () => void sync();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(every);
      window.removeEventListener('focus', onFocus);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backend]);

  return (
    <div className="app">
      <nav className="rail" aria-label="Mailboxes">
        <div className="rail__logo" aria-hidden="true">
          m
        </div>
        <button className="rail__item" aria-current={box === 'chats' ? 'page' : undefined} onClick={() => setBox('chats')} aria-label={`Chats, ${chatUnread} unread`}>
          <Icon name="chat" size={20} />
          Chats
          {chatUnread > 0 && <span className="badge">{chatUnread}</span>}
        </button>
        <button className="rail__item" aria-current={box === 'feeds' ? 'page' : undefined} onClick={() => setBox('feeds')} aria-label={`Feeds, ${feedUnread} unread`}>
          <Icon name="feed" size={20} />
          Feeds
          {feedUnread > 0 && <span className="badge badge--feed">{feedUnread}</span>}
        </button>
        <button className="rail__item" aria-current={box === 'done' ? 'page' : undefined} onClick={() => setBox('done')}>
          <Icon name="check" size={20} />
          Done
        </button>
        <div className="rail__spacer" />
        {!backend.account.demo && (
          <button className="rail__item" onClick={() => void sync()} disabled={!!syncing} title={syncing ?? 'Sync now'}>
            <Icon name="sync" size={20} />
            {syncing ? '…' : 'Sync'}
          </button>
        )}
        {backend.account.demo && backend.canSignIn && (
          <button
            className="rail__item"
            disabled={signingIn}
            title={signingIn ? 'Finish signing in in your browser' : 'Sign in with Google'}
            onClick={() => {
              setSigningIn(true);
              setNotice(undefined);
              backend
                .signIn()
                .catch((e: unknown) => setNotice(`Sign-in failed. ${e instanceof Error ? e.message : String(e)}`))
                .finally(() => setSigningIn(false));
            }}
          >
            <Icon name="plus" size={20} />
            {signingIn ? '…' : 'Sign in'}
          </button>
        )}
        <div title={backend.account.address}>
          <Avatar person={{ name: '', address: backend.account.address }} size="sm" />
        </div>
      </nav>

      {notice && (
        <div className="notice" role="alert">
          <span>{notice}</span>
          <button className="link-button" onClick={() => setNotice(undefined)}>
            Dismiss
          </button>
        </div>
      )}

      {composing && (
        <NewMessage
          onClose={() => setComposing(false)}
          onSend={async (mail) => {
            const key = await backend.sendNew(mail);
            // Refresh the list first, or the selection resets because the new chat is not in it yet.
            setAll(await backend.conversations());
            setComposing(false);
            setBox('chats');
            setQuery('');
            setSelected(key);
          }}
        />
      )}

      <ConversationList
        footer={
          backfill && (
            <>
              <span className="hint">
                {backfill.hasOlder ? `Mail since ${new Date(backfill.before).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}` : 'All mail loaded'}
              </span>
              {backfill.hasOlder && (
                <button
                  className="link-button"
                  disabled={!!loadingOlder}
                  onClick={() => {
                    setLoadingOlder('Loading…');
                    setNotice(undefined);
                    backend
                      .loadOlder((n) => setLoadingOlder(`Fetched ${n}…`))
                      .then((r) => r && r.fetched === 0 && !r.hasOlder && setNotice('There is no older mail in this account.'))
                      .catch((e: unknown) => setNotice(`Loading older mail failed: ${e instanceof Error ? e.message : String(e)}`))
                      .finally(() => setLoadingOlder(undefined));
                  }}
                >
                  {loadingOlder ?? 'Load older mail'}
                </button>
              )}
            </>
          )
        }
        onCompose={() => setComposing(true)}
        title={box === 'chats' ? 'Chats' : box === 'feeds' ? 'Feeds' : 'Done'}
        items={items}
        selected={selected}
        query={query}
        onQuery={setQuery}
        onSelect={setSelected}
        empty={
          box === 'done' ? (
            <p className="list__empty">Chats you mark Done or snooze go here. They return when someone writes again, or when the snooze ends.</p>
          ) : stats && (
            <div className="list__empty">
              {syncing ? (
                <p>Syncing… {syncing}</p>
              ) : stats.messages === 0 ? (
                <p>No mail synced yet.</p>
              ) : (
                <>
                  <p>
                    Synced {stats.messages} messages{stats.oldest ? ` from ${new Date(stats.oldest).toLocaleDateString()} to ${new Date(stats.newest!).toLocaleDateString()}` : ''}: {stats.fromPeople} from people,{' '}
                    {stats.sent} sent by you, {stats.feeds} newsletters and notifications.
                  </p>
                  {box === 'chats' &&
                    (stats.fromPeople === 0 && stats.sent === 0 ? (
                      <p>
                        None of it looks like a person writing to you, and none of it was sent by you. If a feed is really a person, open it in Feeds and choose{' '}
                        <strong>Move to Chats</strong>.
                      </p>
                    ) : (
                      <p>Every chat has been moved to Feeds. Open one in Feeds and choose <strong>Move to Chats</strong> to bring it back.</p>
                    ))}
                  {stats.rawCached > stats.messages && <p>{stats.rawCached - stats.messages} downloaded messages are not processed yet. Choose Sync to finish.</p>}
                </>
              )}
            </div>
          )
        }
      />

      <main className="chat">
        {conversation && open ? (
          <>
            <header className="chat__head">
              <Avatar person={conversation.members[0]} size="md" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <h2 className="chat__title ellipsis">{conversation.title}</h2>
                <div className="chat__sub ellipsis">
                  {conversation.label === 'feed'
                    ? conversation.placement.byUser
                      ? 'In Feeds because you moved it here'
                      : `In Feeds because it ${conversation.placement.signals.join(', ') || 'looks automated'}`
                    : open.people.map((p) => p.name || p.address).join(', ')}
                </div>
              </div>
              <ChatActions
                conversation={conversation}
                onMove={() => void act(conversation.label === 'feed' ? 'Moving to Chats' : 'Moving to Feeds', backend.moveSenders(conversation.senders, conversation.label === 'feed' ? 'person' : 'feed'))}
                onDone={() => void act('Marking as done', backend.markDone(conversation.key))}
                onInbox={() => void act('Moving back', backend.moveToInbox(conversation.key))}
                onSnooze={(until) => void act('Snoozing', backend.snooze(conversation.key, until))}
                onUnread={() => {
                  markedUnread.current = conversation.key;
                  void act('Marking as unread', backend.markUnread(conversation.key));
                }}
              />
            </header>
            <Timeline
              items={open.timeline}
              group={conversation.kind !== 'person' || open.people.length > 1}
              onToggleOriginal={(messageId, show) => void backend.log({ kind: 'trim.override', messageId, showOriginal: show })}
              onOpenAttachment={(messageId, part) => void act('Opening the attachment', backend.openAttachment(messageId, part))}
            />
            {open.topicId && (
              <Composer
                title={conversation.title}
                firstName={open.defaults.chips[0] ? shortName(open.defaults.chips[0].address) : conversation.title}
                topics={open.topics}
                topicId={open.topicId}
                defaults={open.defaults}
                onPickTopic={(id) => setTopicChoice({ ...topicChoice, [conversation.key]: id })}
                onToggleRole={(chip: RecipientChip) =>
                  void backend.log({ kind: 'recipient.role', topicId: open.topicId!, address: chip.address.address, role: chip.role === 'to' ? 'cc' : 'to' })
                }
                onReplyAll={() => void backend.log({ kind: 'bcc.replyAll', topicId: open.topicId!, enabled: true })}
                onSend={async (text, newTopic, files) => {
                  await backend.send({ conversationKey: conversation.key, topicId: open.topicId!, ...(newTopic ? { newTopic } : {}), chips: open.defaults.chips, text, attachments: files });
                  setTopicChoice({ ...topicChoice, [conversation.key]: '' });
                }}
              />
            )}
          </>
        ) : (
          <div className="chat__empty">Pick a conversation.</div>
        )}
      </main>

      {open && (
        <Details
          topics={open.topics}
          people={open.people}
          files={open.files}
          demo={backend.account.demo}
          onOpen={(messageId, part) => void act('Opening the attachment', backend.openAttachment(messageId, part))}
        />
      )}
    </div>
  );
}
