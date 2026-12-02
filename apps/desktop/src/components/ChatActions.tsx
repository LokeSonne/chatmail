import type { ConversationSummary } from '@chatmail/core';
import { useEffect, useRef, useState } from 'react';
import { Icon } from './ui.tsx';

/** Snooze choices, computed in the user's local time. */
export function snoozeOptions(now = new Date()): { label: string; until: number }[] {
  const at9 = (d: Date) => {
    const x = new Date(d);
    x.setHours(9, 0, 0, 0);
    return x;
  };
  const tomorrow = at9(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const daysToMonday = ((8 - now.getDay()) % 7) || 7;
  const nextWeek = at9(new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysToMonday));
  const fmt = (d: Date) => d.toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  const later = new Date(now.getTime() + 3 * 3_600_000);
  return [
    { label: `Later today · ${later.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`, until: later.getTime() },
    { label: `Tomorrow · ${fmt(tomorrow)}`, until: tomorrow.getTime() },
    { label: `Next week · ${fmt(nextWeek)}`, until: nextWeek.getTime() },
  ];
}

export function ChatActions(props: {
  conversation: ConversationSummary;
  onDone(): void;
  onInbox(): void;
  onSnooze(until: number | null): void;
  onUnread(): void;
  onMove(): void;
}) {
  const c = props.conversation;
  const [menu, setMenu] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menu]);

  const away = c.done || c.snoozed;
  return (
    <div className="chat-actions">
      {c.senders.length > 0 && (
        <button className="button" onClick={props.onMove}>
          {c.label === 'feed' ? 'Move to Chats' : 'Move to Feeds'}
        </button>
      )}
      <button className="icon-button icon-button--outline" aria-label="Mark unread" title="Mark unread" onClick={props.onUnread}>
        <Icon name="unread" />
      </button>
      <div className="chat-actions__snooze" ref={ref}>
        <button className="icon-button icon-button--outline" aria-label="Snooze" title="Snooze" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
          <Icon name="clock" />
        </button>
        {menu && (
          <div className="menu menu--down" role="menu" aria-label="Snooze until">
            <span className="menu__label">Snooze until</span>
            {snoozeOptions().map((o) => (
              <button
                key={o.label}
                role="menuitem"
                className="menu__item"
                onClick={() => {
                  setMenu(false);
                  props.onSnooze(o.until);
                }}
              >
                {o.label}
              </button>
            ))}
            {c.snoozed && (
              <>
                <div className="menu__sep" />
                <button
                  role="menuitem"
                  className="menu__item menu__item--action"
                  onClick={() => {
                    setMenu(false);
                    props.onSnooze(null);
                  }}
                >
                  Unsnooze
                </button>
              </>
            )}
          </div>
        )}
      </div>
      {away ? (
        <button className="button" onClick={props.onInbox}>
          <Icon name="inbox" size={16} />
          Back to {c.label === 'feed' ? 'Feeds' : 'Chats'}
        </button>
      ) : (
        <button className="button" onClick={props.onDone} title="Done: archive until something new arrives">
          <Icon name="check" size={16} />
          Done
        </button>
      )}
    </div>
  );
}
