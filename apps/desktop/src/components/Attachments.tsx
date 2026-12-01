import type { OutgoingAttachment } from '@chatmail/core';
import { useEffect, useState } from 'react';
import { convertHeicForSending } from '../heic/convert.ts';
import { fileExt, formatSize, Icon } from './ui.tsx';

/** Reads picked or dropped files into attachments ready to send. HEIC photos become JPEG. */
export async function readFiles(files: FileList | File[]): Promise<OutgoingAttachment[]> {
  return Promise.all(
    Array.from(files).map(async (f) =>
      convertHeicForSending({
        filename: f.name,
        mimeType: f.type || 'application/octet-stream',
        content: new Uint8Array(await f.arrayBuffer()),
      }),
    ),
  );
}

/** A received or sent file. Clicking opens it. */
export function FileCard(props: { name: string; size: number; onOpen(): void; compact?: boolean }) {
  return (
    <button className={`attachment${props.compact ? ' attachment--compact' : ''}`} onClick={props.onOpen} title={`Open ${props.name}`}>
      <span className="file-icon" aria-hidden="true">
        {fileExt(props.name)}
      </span>
      <span className="attachment__text">
        <span className="attachment__name ellipsis">{props.name}</span>
        <span className="meta">{formatSize(props.size)}</span>
      </span>
    </button>
  );
}

/** Files waiting to be sent, each removable. */
export function PendingFiles(props: { files: OutgoingAttachment[]; onRemove(index: number): void }) {
  if (props.files.length === 0) return null;
  return (
    <div className="pending-files">
      {props.files.map((f, i) => (
        <span key={`${f.filename}-${i}`} className="pending-file">
          <PendingIcon file={f} />
          <span className="ellipsis">{f.filename}</span>
          <span className="meta">{formatSize(f.content.byteLength)}</span>
          <button className="pending-file__remove" aria-label={`Remove ${f.filename}`} onClick={() => props.onRemove(i)}>
            ×
          </button>
        </span>
      ))}
    </div>
  );
}

/** A paperclip button backed by a hidden file input. */
export function AttachButton(props: { onFiles(files: OutgoingAttachment[]): void; className?: string }) {
  return (
    <label className={props.className ?? 'icon-button'} title="Attach files" style={{ cursor: 'pointer' }}>
      <span className="sr-only">Attach files</span>
      <Icon name="paperclip" />
      <input
        type="file"
        multiple
        hidden
        onChange={async (e) => {
          const input = e.currentTarget;
          if (input.files?.length) props.onFiles(await readFiles(input.files));
          input.value = '';
        }}
      />
    </label>
  );
}

/** A small thumbnail for an image waiting to be sent, else the file-type badge. */
function PendingIcon({ file }: { file: OutgoingAttachment }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!/^image\//.test(file.mimeType)) return;
    const u = URL.createObjectURL(new Blob([file.content as BlobPart], { type: file.mimeType }));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  if (url) return <img className="pending-file__thumb" src={url} alt="" aria-hidden="true" />;
  return (
    <span className="file-icon file-icon--small" aria-hidden="true">
      {fileExt(file.filename)}
    </span>
  );
}
