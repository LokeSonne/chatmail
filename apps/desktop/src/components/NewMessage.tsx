import { addr, type Address } from '@chatmail/core';
import { useState } from 'react';
import { Icon } from './ui.tsx';

/** Parses "Name <a@b.c>, d@e.f" into addresses. Returns the pieces it could not read. */
export function parseRecipients(input: string): { ok: Address[]; bad: string[] } {
  const ok: Address[] = [];
  const bad: string[] = [];
  for (const part of input.split(/[,;\n]/).map((p) => p.trim()).filter(Boolean)) {
    const m = part.match(/^(.*?)\s*<([^<>\s]+@[^<>\s]+\.[^<>\s]+)>$/) ?? part.match(/^()([^\s<>]+@[^\s<>]+\.[^\s<>]+)$/);
    if (m) ok.push(addr(m[2]!, m[1]!.replace(/^"|"$/g, '')));
    else bad.push(part);
  }
  return { ok, bad };
}

export function NewMessage(props: { onClose(): void; onSend(mail: { to: Address[]; cc: Address[]; subject: string; text: string }): Promise<void> }) {
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [showCc, setShowCc] = useState(false);
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);

  async function send() {
    const t = parseRecipients(to);
    const c = parseRecipients(cc);
    const bad = [...t.bad, ...c.bad];
    if (bad.length) return setError(`Not an email address: ${bad.join(', ')}`);
    if (!text.trim()) return setError('Write a message first.');
    setSending(true);
    setError(undefined);
    try {
      await props.onSend({ to: t.ok, cc: c.ok, subject, text: text.trim() });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSending(false);
    }
  }

  return (
    <div className="overlay overlay--app" onKeyDown={(e) => e.key === 'Escape' && props.onClose()}>
      <div className="writer" role="dialog" aria-modal="true" aria-label="New message">
        <div className="writer__head">
          <h3 className="writer__title">New message</h3>
          <button className="icon-button" aria-label="Close" onClick={props.onClose}>
            <Icon name="collapse" />
          </button>
        </div>
        <label className="writer__field">
          <span>To</span>
          <input autoFocus value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@example.com, another@example.com" />
          {!showCc && (
            <button className="link-button" style={{ fontSize: 'var(--cm-font-size-md)' }} onClick={() => setShowCc(true)}>
              Cc
            </button>
          )}
        </label>
        {showCc && (
          <label className="writer__field">
            <span>Cc</span>
            <input value={cc} onChange={(e) => setCc(e.target.value)} />
          </label>
        )}
        <label className="writer__field writer__subject">
          <span>Subject</span>
          <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Becomes the topic in the chat" />
        </label>
        <label style={{ flex: 1, display: 'flex', minHeight: 0 }}>
          <span className="sr-only">Message</span>
          <textarea className="writer__body" value={text} onChange={(e) => setText(e.target.value)} placeholder="Write your message…" />
        </label>
        <div className="writer__foot">
          <span className={error ? 'error' : 'hint'} style={{ flex: 1, minWidth: 200 }}>
            {error ?? 'One person on To starts a chat with them; two or more start a group.'}
          </span>
          <button className="button" onClick={props.onClose}>
            Cancel
          </button>
          <button className="button button--primary" onClick={() => void send()} disabled={sending}>
            {sending ? 'Sending…' : 'Send'}
          </button>
        </div>
      </div>
    </div>
  );
}
