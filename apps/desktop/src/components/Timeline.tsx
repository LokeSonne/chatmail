import { shortName, type TimelineItem } from '@chatmail/core';
import { useEffect, useRef, useState } from 'react';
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
}) {
  const [view, setView] = useState<ImageView & { messageId: string }>();
  const ref = useRef<HTMLDivElement>(null);
  const lastId = props.items[props.items.length - 1];
  // Open at the newest message, and follow new ones.
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [lastId]);
  let lastAuthor: string | undefined;
  return (
    <div className="timeline" role="log" aria-label="Messages" ref={ref}>
      {props.items.map((item) => {
        if (item.type === 'topic') {
          lastAuthor = undefined;
          return (
            <div key={`t-${item.topicId}-${item.at}`} className="divider">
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
