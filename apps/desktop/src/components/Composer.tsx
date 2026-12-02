import type React from 'react';
import { displayName, shortName, type RecipientChip, type ReplyDefaults } from '@chatmail/core';
import { useEffect, useState } from 'react';
import type { OutgoingAttachment } from '@chatmail/core';
import type { TopicInfo } from '../backend/backend.ts';
import { AttachButton, PendingFiles, readFiles, type PendingFile } from './Attachments.tsx';
import { Avatar, Icon } from './ui.tsx';

export interface ComposerProps {
  title: string;
  firstName: string;
  topics: TopicInfo[];
  topicId: string | undefined;
  defaults: ReplyDefaults;
  onPickTopic(topicId: string): void;
  onToggleRole(chip: RecipientChip): void;
  onReplyAll(): void;
  /** The user says an address the email went to is theirs. */
  onThatsMe(address: string): void;
  onSend(text: string, newTopic: string | undefined, files: OutgoingAttachment[]): Promise<void>;
}

function Chip({ chip, onToggle, full }: { chip: RecipientChip; onToggle(): void; full?: boolean }) {
  const to = chip.role === 'to';
  const name = full ? displayName(chip.address) : shortName(chip.address);
  return (
    <button
      className={`person-chip${to ? ' person-chip--to' : ''}`}
      onClick={onToggle}
      aria-label={`${displayName(chip.address)}, ${to ? 'To' : 'Cc'}. Move to ${to ? 'Cc' : 'To'}`}
    >
      <span className="person-chip__role">{to ? 'To' : 'Cc'}</span>
      {name}
    </button>
  );
}

export function Composer(props: ComposerProps) {
  const [text, setText] = useState('');
  const [menu, setMenu] = useState(false);
  const [newTopic, setNewTopic] = useState<string | undefined>(undefined);
  const [expanded, setExpanded] = useState(false);
  const [bccField, setBccField] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [dragging, setDragging] = useState(false);
  const addFiles = (more: PendingFile[]) => setFiles((f) => [...f, ...more]);
  const useOriginal = (i: number) => setFiles((f) => f.map((x, j) => (j === i && x.original ? x.original : x)));
  const removeFile = (i: number) => setFiles((f) => f.filter((_, j) => j !== i));
  const dropProps = {
    onDragOver: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes('Files')) {
        e.preventDefault();
        setDragging(true);
      }
    },
    onDragLeave: () => setDragging(false),
    onDrop: async (e: React.DragEvent) => {
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      setDragging(false);
      addFiles(await readFiles(e.dataTransfer.files));
    },
  };

  useEffect(() => {
    setText('');
    setNewTopic(undefined);
    setMenu(false);
    setExpanded(false);
    setError(undefined);
    setFiles([]);
  }, [props.title]);

  const current = props.topics.find((t) => t.id === props.topicId);
  const isNew = newTopic !== undefined;
  const to = props.defaults.chips.filter((c) => c.role === 'to');
  const cc = props.defaults.chips.filter((c) => c.role === 'cc');

  async function send() {
    if ((!text.trim() && files.length === 0) || sending) return;
    setSending(true);
    setError(undefined);
    try {
      await props.onSend(text.trim(), isNew ? newTopic || text.split('\n')[0]!.slice(0, 60) || files[0]?.filename : undefined, files);
      setText('');
      setFiles([]);
      setNewTopic(undefined);
      setExpanded(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  }

  const sendNote = props.defaults.bccWarning
    ? `Sends only to ${to[0]?.address.address ?? 'the sender'}. Your Bcc stays private.`
    : `Sends as an email to ${to.map((c) => shortName(c.address)).join(', ') || '—'}${cc.length ? ` (cc ${cc.map((c) => shortName(c.address)).join(', ')})` : ''}. They don’t need this app.`;

  return (
    <div className="composer">
      {props.defaults.bccWarning && (
        <div className="banner" role="status">
          <Icon name="eyeOff" />
          <div className="banner__text">
            <strong>You were Bcc’d on this email</strong>
            <span>Your reply goes only to {props.firstName}, so the other recipients won’t learn you were included.</span>
            {props.defaults.bccSentTo.length > 0 && (
              <span className="banner__alias">
                It was sent to{' '}
                {props.defaults.bccSentTo.slice(0, 3).map((a, i) => (
                  <span key={a.address}>
                    {i > 0 && ', '}
                    <strong>{a.address}</strong>{' '}
                    <button className="link-button banner__mine" onClick={() => props.onThatsMe(a.address)} aria-label={`${a.address} is my address`}>
                      That’s me
                    </button>
                  </span>
                ))}
                {props.defaults.bccSentTo.length > 3 && ` and ${props.defaults.bccSentTo.length - 3} more`}
              </span>
            )}
          </div>
          <button onClick={props.onReplyAll}>Reply all anyway</button>
        </div>
      )}
      <div className={`composer__box${dragging ? ' composer__box--drop' : ''}`} {...dropProps}>
        <div className="composer__fields">
          <div className="chips">
            {props.defaults.chips.map((c) => (
              <Chip key={c.address.address} chip={c} onToggle={() => props.onToggleRole(c)} />
            ))}
            <span className="vsep" aria-hidden="true" />
            <button className="topic-button" aria-expanded={menu} aria-haspopup="menu" onClick={() => setMenu(!menu)}>
              <span className="ellipsis">{isNew ? 'New topic' : `Replying in: ${current?.name ?? ''}`}</span>
              <Icon name="chevron" size={12} />
            </button>
          </div>
          {isNew && (
            <label className="inline-subject">
              <span>Subject</span>
              <input autoFocus value={newTopic} onChange={(e) => setNewTopic(e.target.value)} placeholder="Name the new topic" />
            </label>
          )}
          <PendingFiles files={files} onRemove={removeFile} onUseOriginal={useOriginal} />
          <label style={{ display: 'flex' }}>
            <span className="sr-only">Message</span>
            <input
              className="composer__input"
              value={text}
              placeholder={`Message ${props.firstName}…`}
              onChange={(e) => setText(e.target.value)}
              onPaste={(e) => {
                if (e.clipboardData.getData('text').split('\n').length > 3) {
                  e.preventDefault();
                  setText(text + e.clipboardData.getData('text'));
                  setExpanded(true);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
          </label>
        </div>
        <AttachButton onFiles={addFiles} />
        <button className="icon-button" aria-label="Expand to full email" onClick={() => setExpanded(true)}>
          <Icon name="expand" />
        </button>
        <button className="icon-button icon-button--primary" aria-label="Send" onClick={() => void send()} disabled={sending}>
          <Icon name="send" />
        </button>
        {menu && (
          <div className="menu" role="menu" aria-label="Reply in topic">
            <span className="menu__label">Reply in</span>
            {props.topics.map((t) => (
              <button
                key={t.id}
                role="menuitemradio"
                aria-checked={!isNew && t.id === props.topicId}
                className="menu__item"
                onClick={() => {
                  props.onPickTopic(t.id);
                  setNewTopic(undefined);
                  setMenu(false);
                }}
              >
                <span className="ellipsis" style={{ flex: 1 }}>
                  {t.name}
                </span>
                {!isNew && t.id === props.topicId && <Icon name="check" size={14} />}
              </button>
            ))}
            <div className="menu__sep" />
            <button
              role="menuitem"
              className="menu__item menu__item--action"
              onClick={() => {
                setNewTopic('');
                setMenu(false);
              }}
            >
              <Icon name="plus" size={14} /> New topic…
            </button>
          </div>
        )}
      </div>
      {error ? <span className="error">{error}</span> : <span className="hint">{sendNote}</span>}

      {expanded && (
        <div className="overlay">
          <div className={`writer${dragging ? ' writer--drop' : ''}`} role="dialog" aria-modal="true" aria-label="Write email" {...dropProps}>
            <div className="writer__head">
              <Avatar person={to[0]?.address} size="sm" />
              <h3 className="writer__title">Email in {props.title}</h3>
              <button className="icon-button" aria-label="Back to chat" onClick={() => setExpanded(false)}>
                <Icon name="collapse" />
              </button>
            </div>
            <div className="writer__field">
              <span>To</span>
              {to.map((c) => (
                <Chip key={c.address.address} chip={c} onToggle={() => props.onToggleRole(c)} full />
              ))}
              <span style={{ flex: 1 }} />
              <button className="link-button" style={{ fontSize: 'var(--cm-font-size-md)' }} onClick={() => setBccField(!bccField)}>
                Bcc
              </button>
            </div>
            <div className="writer__field">
              <span>Cc</span>
              {cc.map((c) => (
                <Chip key={c.address.address} chip={c} onToggle={() => props.onToggleRole(c)} full />
              ))}
            </div>
            {bccField && (
              <label className="writer__field">
                <span>Bcc</span>
                <input placeholder="Hidden from everyone else (not yet supported)" disabled />
              </label>
            )}
            <label className="writer__field writer__subject">
              <span>Subject</span>
              <input
                value={isNew ? newTopic : `Re: ${current?.name ?? ''}`}
                onChange={(e) => setNewTopic(e.target.value.replace(/^Re:\s*/, ''))}
              />
              <span className="hint">{isNew ? 'Starts a new topic' : 'Edit to start a new topic'}</span>
            </label>
            <label style={{ flex: 1, display: 'flex', minHeight: 0 }}>
              <span className="sr-only">Email body</span>
              <textarea className="writer__body" value={text} onChange={(e) => setText(e.target.value)} placeholder="Write your email…" autoFocus />
            </label>
            {files.length > 0 && (
              <div className="writer__files">
                <PendingFiles files={files} onRemove={removeFile} onUseOriginal={useOriginal} />
              </div>
            )}
            <div className="writer__foot">
              <AttachButton onFiles={addFiles} />
              <span className="hint" style={{ flex: 1, minWidth: 200 }}>
                Shows in the chat as a short preview with “Read full email”. Drop files here to attach them.
              </span>
              <button className="button" onClick={() => setExpanded(false)}>
                Back to chat
              </button>
              <button className="button button--primary" onClick={() => void send()} disabled={sending}>
                Send email
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
