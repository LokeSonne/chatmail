import { shortName, type TimelineItem } from '@chatmail/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AttachmentMeta } from '@chatmail/core';
import { FileCard } from './Attachments.tsx';
import { ImageGrid, isPreviewable, Lightbox, type ImageView } from './Images.tsx';
import { Avatar, formatTime, Icon } from './ui.tsx';

function hiddenLabel(h: { quote: number; signature: number; footer: number }): string | undefined {
  const parts: string[] = [];
  if (h.quote) parts.push(`${h.quote} quoted line${h.quote === 1 ? '' : 's'} hidden`);
  if (h.signature) parts.push('signature trimmed');
  if (h.footer) parts.push('footer trimmed');
  if (!parts.length) return undefined;
  const s = parts.join(', ');
  return s[0]!.toUpperCase() + s.slice(1);
}

const LONG = 280;

function MineBubble({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (!text.trim()) return null;
  const long = text.length > LONG || text.split('\n').length > 5;
  const shown = long && !open ? `${text.split('\n').slice(0, 4).join('\n').slice(0, LONG).trimEnd()}…` : text;
  return (
    <>
      <div className="bubble bubble--mine">{shown}</div>
      {long && (
        <button className="link-button" onClick={() => setOpen(!open)}>
          {open ? 'Show less' : 'Read full email'}
        </button>
      )}
    </>
  );
}

/** A message's attachments: images as previews, everything else (and images that cannot be previewed) as file cards. */
function MessageAttachments(props: {
  messageId: string;
  attachments: AttachmentMeta[];
  loadImage(messageId: string, part: number, size: number): Promise<string | undefined>;
  onOpen(messageId: string, part: number): void;
  onView(view: ImageView & { messageId: string }): void;
}) {
  const [failed, setFailed] = useState<Set<number>>(new Set());
  const images = props.attachments.filter((a) => isPreviewable(a) && !failed.has(a.part!));
  const files = props.attachments.filter((a) => !images.includes(a));
  return (
    <>
      <ImageGrid
        images={images}
        load={(part, size) => props.loadImage(props.messageId, part, size)}
        onView={(v) => props.onView({ ...v, messageId: props.messageId })}
        onUnpreviewable={(part) => setFailed((f) => new Set(f).add(part))}
      />
      {files.map((a, i) => (
        <FileCard key={i} name={a.filename} size={a.size} onOpen={() => a.part !== undefined && props.onOpen(props.messageId, a.part)} />
      ))}
    </>
  );
}

export function Timeline(props: {
  items: TimelineItem[];
  group: boolean;
  onToggleOriginal(messageId: string, show: boolean): void;
  onOpenAttachment(messageId: string, part: number): void;
  loadImage(messageId: string, part: number, size: number): Promise<string | undefined>;
  /** Which chat this is: opening a different chat starts at its newest message. */
  conversationKey: string;
  /** Reports the topic being read: the last topic divider above the top of the view (the newest topic when at the bottom). */
  onTopicInView?(topicId: string | undefined): void;
  /** Scroll to the start of a topic. `n` changes on every request, so the same topic can be asked for twice. */
  jumpTo?: { topicId: string; n: number };
}) {
  const [view, setView] = useState<ImageView & { messageId: string }>();
  const ref = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  /** Whether the user is reading the newest messages (within 80 px of the bottom). */
  const atBottom = useRef(true);
  const [unseen, setUnseen] = useState(false);

  // Identify the newest item by a stable key: refreshes rebuild the item objects without anything new arriving.
  const last = props.items[props.items.length - 1];
  const lastKey = !last ? '' : last.type === 'topic' ? `topic:${last.topicId}:${last.at}` : `${last.type}:${last.id}`;
  const lastMine = last?.type === 'message' && last.mine;

  const toBottom = () => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
    atBottom.current = true;
    setUnseen(false);
  };

  // Opening a chat starts at its newest message.
  useLayoutEffect(toBottom, [props.conversationKey]);

  // Something new at the end: follow it if the user was at the bottom or sent it; otherwise offer a button.
  const prevKey = useRef(lastKey);
  useLayoutEffect(() => {
    if (lastKey === prevKey.current) return;
    prevKey.current = lastKey;
    if (atBottom.current || lastMine) toBottom();
    else setUnseen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastKey]);

  // Images loading make the chat taller: stay at the bottom if that is where the user was.
  useEffect(() => {
    const el = inner.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (atBottom.current && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Which topic is in view: the last divider above the top of the view (a little slack for the
  // divider itself), or the newest topic when the user is at the bottom.
  const reported = useRef<string | undefined>(undefined);
  const reportTopic = () => {
    const el = ref.current;
    if (!el || !props.onTopicInView) return;
    const dividers = Array.from(el.querySelectorAll<HTMLElement>('[data-topic]'));
    let current: string | undefined;
    if (atBottom.current) current = dividers.at(-1)?.dataset['topic'];
    else {
      const top = el.getBoundingClientRect().top + 48;
      for (const d of dividers) if (d.getBoundingClientRect().top <= top) current = d.dataset['topic'];
      current ??= dividers[0]?.dataset['topic'];
    }
    if (current !== reported.current) {
      reported.current = current;
      props.onTopicInView(current);
    }
  };
  useEffect(() => {
    reported.current = undefined;
    reportTopic();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.conversationKey, lastKey]);

  // Jump to the start of a topic (its first divider).
  useEffect(() => {
    const el = ref.current;
    if (!el || !props.jumpTo) return;
    const divider = el.querySelector<HTMLElement>(`[data-topic="${CSS.escape(props.jumpTo.topicId)}"]`);
    if (!divider) return;
    atBottom.current = false;
    // Position on screen relative to the scroll container, plus how far it is already scrolled.
    const top = el.scrollTop + divider.getBoundingClientRect().top - el.getBoundingClientRect().top - 8;
    el.scrollTo({ top, behavior: 'smooth' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.jumpTo?.n]);

  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (atBottom.current) setUnseen(false);
    reportTopic();
  };

  let lastAuthor: string | undefined;
  return (
    <div className="timeline-wrap">
    <div className="timeline" role="log" aria-label="Messages" ref={ref} onScroll={onScroll}>
      <div className="timeline__inner" ref={inner}>
      {props.items.map((item) => {
        if (item.type === 'topic') {
          lastAuthor = undefined;
          return (
            <div key={`t-${item.topicId}-${item.at}`} className="divider" data-topic={item.topicId}>
              <div className="divider__label">
                <span className="divider__name">{item.name}</span>
                {item.parent && (
                  <span className="meta">
                    {item.startedBy ? `${shortName(item.startedBy)} started a new topic from ` : 'New topic from '}
                    <strong>{item.parent.name}</strong>
                  </span>
                )}
                <span className="meta">{formatTime(item.at)}</span>
              </div>
            </div>
          );
        }
        if (item.type === 'event') {
          return (
            <div key={item.id} className="event">
              <Icon name="people" size={12} />
              <span>{item.text}</span>
              <span className="meta">· {formatTime(item.at)}</span>
            </div>
          );
        }
        if (item.mine) {
          lastAuthor = undefined;
          return (
            <div key={item.id} className="msg msg--mine">
              <MineBubble text={item.text} />
              <MessageAttachments messageId={item.id} attachments={item.attachments} loadImage={props.loadImage} onOpen={props.onOpenAttachment} onView={setView} />
              <span className="meta">{formatTime(item.at)}</span>
            </div>
          );
        }
        const showAuthor = props.group || item.from.address !== lastAuthor;
        lastAuthor = item.from.address;
        const label = hiddenLabel(item.hidden);
        return (
          <div key={item.id} className="msg">
            <Avatar person={item.from} size="sm" />
            <div className="msg__col">
              {showAuthor && props.group && <span className="msg__author">{item.from.name || item.from.address}</span>}
              {item.text.trim() && <div className="bubble bubble--theirs">{item.text}</div>}
              <MessageAttachments messageId={item.id} attachments={item.attachments} loadImage={props.loadImage} onOpen={props.onOpenAttachment} onView={setView} />
              <div className="msg__foot">
                <span className="meta">{formatTime(item.at)}</span>
                {item.showsOriginal ? (
                  <button className="link-button" onClick={() => props.onToggleOriginal(item.id, false)}>
                    Trim again
                  </button>
                ) : (
                  label && (
                    <button className="link-button" onClick={() => props.onToggleOriginal(item.id, true)}>
                      {label} · Show original
                    </button>
                  )
                )}
              </div>
            </div>
          </div>
        );
      })}
      </div>
    </div>
      {unseen && (
        <button
          className="new-messages"
          onClick={() => {
            ref.current?.scrollTo({ top: ref.current.scrollHeight, behavior: 'smooth' });
            setUnseen(false);
          }}
        >
          New messages ↓
        </button>
      )}
      {view && (
        <Lightbox
          view={view}
          onClose={() => setView(undefined)}
          onOpenFile={() => view.attachment.part !== undefined && props.onOpenAttachment(view.messageId, view.attachment.part)}
        />
      )}
    </div>
  );
}
