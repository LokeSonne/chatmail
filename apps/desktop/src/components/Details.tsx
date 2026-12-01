import type { Address } from '@chatmail/core';
import type { TopicInfo } from '../backend/backend.ts';
import { Avatar, fileExt, formatSize, formatTime } from './ui.tsx';

export function Details(props: { topics: TopicInfo[]; people: Address[]; files: { name: string; size: number; at: number }[]; demo: boolean }) {
  return (
    <aside className="details" aria-label="Conversation details">
      {props.demo && <p className="demo-note">Demo mode: sample mail, processed by the real pipeline. Sign in from the desktop app to use your own Gmail.</p>}
      <section>
        <h3>Topics</h3>
        {props.topics.map((t) => (
          <div key={t.id} className="topic-row">
            <span className="ellipsis">{t.name}</span>
            <span className="meta">{t.count}</span>
          </div>
        ))}
      </section>
      <section>
        <h3>People</h3>
        {props.people.map((p) => (
          <div key={p.address} className="person-row">
            <Avatar person={p} size="sm" />
            <div>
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
            <div key={i} className="person-row">
              <span className="file-icon" aria-hidden="true">
                {fileExt(f.name)}
              </span>
              <div>
                <span className="ellipsis">{f.name}</span>
                <span className="meta">
                  {formatSize(f.size)} · {formatTime(f.at)}
                </span>
              </div>
            </div>
          ))}
        </section>
      )}
    </aside>
  );
}
