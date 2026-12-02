import type { Address } from '@chatmail/core';
import type { FileInfo, TopicInfo } from '../backend/backend.ts';
import { Avatar, fileExt, formatSize, formatTime } from './ui.tsx';

export function Details(props: {
  topics: TopicInfo[];
  people: Address[];
  files: FileInfo[];
  demo: boolean;
  onOpen(messageId: string, part: number): void;
  /** The topic being read in the chat, highlighted. */
  activeTopic: string | undefined;
  /** Scrolls the chat to the start of a topic. */
  onPickTopic(topicId: string): void;
}) {
  return (
    <aside className="details" aria-label="Conversation details">
      {props.demo && <p className="demo-note">Demo mode: sample mail, processed by the real pipeline. Sign in from the desktop app to use your own Gmail.</p>}
      <section>
        <h3>Topics</h3>
        {props.topics.map((t) => (
          <button
            key={t.id}
            className="topic-row"
            aria-current={t.id === props.activeTopic ? 'true' : undefined}
            title={`Go to ${t.name}`}
            onClick={() => props.onPickTopic(t.id)}
          >
            <span className="ellipsis">{t.name}</span>
            <span className="meta">{t.count}</span>
          </button>
        ))}
      </section>
      <section>
        <h3>People</h3>
        {props.people.map((p) => (
          <div key={p.address} className="person-row">
            <Avatar person={p} size="sm" />
            <div className="person-row__text">
              <span className="ellipsis">{p.name || p.address}</span>
              <span className="meta ellipsis">{p.address}</span>
            </div>
          </div>
        ))}
      </section>
      {props.files.length > 0 && (
        <section>
          <h3>Files</h3>
          {props.files.map((f, i) => (
            <button key={i} className="person-row file-row" onClick={() => props.onOpen(f.messageId, f.part)} title={`Open ${f.name}`}>
              <span className="file-icon" aria-hidden="true">
                {fileExt(f.name)}
              </span>
              <div className="person-row__text">
                <span className="ellipsis">{f.name}</span>
                <span className="meta">
                  {formatSize(f.size)} · {formatTime(f.at)}
                </span>
              </div>
            </button>
          ))}
        </section>
      )}
    </aside>
  );
}
