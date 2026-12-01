import { shortName, type TimelineItem } from '@chatmail/core';
import { useEffect, useRef, useState } from 'react';
import { FileCard } from './Attachments.tsx';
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

export function Timeline(props: { items: TimelineItem[]; group: boolean; onToggleOriginal(messageId: string, show: boolean): void; onOpenAttachment(messageId: string, part: number): void }) {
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
              {item.attachments.map((a, i) => (
                <FileCard key={i} name={a.filename} size={a.size} onOpen={() => a.part !== undefined && props.onOpenAttachment(item.id, a.part)} />
              ))}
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
              {item.attachments.map((a, i) => (
                <FileCard key={i} name={a.filename} size={a.size} onOpen={() => a.part !== undefined && props.onOpenAttachment(item.id, a.part)} />
              ))}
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
  );
}
