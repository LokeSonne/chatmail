import type React from 'react';
import type { ConversationSummary } from '@chatmail/core';
import { Avatar, formatTime, Icon } from './ui.tsx';

export function ConversationList(props: {
  title: string;
  items: ConversationSummary[];
  selected: string | undefined;
  query: string;
  onQuery(q: string): void;
  onSelect(key: string): void;
  onCompose?(): void;
  /** Shown instead of the default text when the list is empty and there is no search. */
  empty?: React.ReactNode;
  /** Shown under the list, e.g. how far back mail goes. */
  footer?: React.ReactNode;
}) {
  return (
    <section className="list" aria-label="Conversations">
      <div className="list__head">
        <div className="list__titlebar">
          <h1 className="list__title">{props.title}</h1>
          {props.onCompose && (
            <button className="icon-button icon-button--outline" aria-label="New message" title="New message" onClick={props.onCompose}>
              <Icon name="compose" />
            </button>
          )}
        </div>
        <label className="search">
          <Icon name="search" size={16} />
          <span className="sr-only">Search mail</span>
          <input type="search" placeholder="Search people, topics, text" value={props.query} onChange={(e) => props.onQuery(e.target.value)} />
        </label>
      </div>
      <div className="list__items">
        {props.items.length === 0 && (props.query || !props.empty ? <p className="list__empty">{props.query ? 'No conversations match.' : 'Nothing here yet.'}</p> : props.empty)}
        {props.items.map((c) => (
          <button key={c.key} className="row" aria-current={c.key === props.selected} onClick={() => props.onSelect(c.key)}>
            <Avatar person={c.members[0]} label={c.kind === 'group' ? c.members.map((m) => m.name[0] ?? m.address[0]).slice(0, 2).join('').toUpperCase() : undefined} size="lg" />
            <span className="row__body">
              <span className="row__top">
                <span className={`row__name ellipsis${c.unread ? ' row__name--unread' : ''}`}>{c.title}</span>
                <span className="row__time">{formatTime(c.lastMessageAt)}</span>
              </span>
              <span className="row__preview ellipsis">{c.preview}</span>
              <span className="row__chips">
                <span className="chip ellipsis">{c.currentTopic}</span>
                {c.bcc && <span className="chip chip--warn">Bcc</span>}
                {c.snoozed && c.snoozedUntil && (
                  <span className="chip">Until {new Date(c.snoozedUntil).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                )}
                {c.unread > 0 && (
                  <span className="badge" style={{ marginLeft: 'auto' }} aria-label={`${c.unread} unread`}>
                    {c.unread}
                  </span>
                )}
              </span>
            </span>
          </button>
        ))}
      </div>
      {props.footer && <div className="list__foot">{props.footer}</div>}
    </section>
  );
}
