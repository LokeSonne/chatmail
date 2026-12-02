import type { AttachmentMeta } from '@chatmail/core';
import { useEffect, useRef, useState } from 'react';
import { formatSize, Icon } from './ui.tsx';

/** Image types a webview can show. HEIC works in macOS's WebKit only; anything that fails to load falls back to a file card. */
const PREVIEWABLE = /^image\/(jpeg|jpg|pjpeg|png|gif|webp|bmp|avif|svg\+xml|heic|heif)$/i;

export function isPreviewable(a: AttachmentMeta): boolean {
  return PREVIEWABLE.test(a.mimeType) && a.part !== undefined;
}

export type ImageLoader = (part: number, size: number) => Promise<string | undefined>;

/** One image, loaded only when scrolled into view. Calls `onFail` if it cannot be shown. */
function Thumb(props: { a: AttachmentMeta; load: ImageLoader; single: boolean; onOpen(url: string): void; onFail(): void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [url, setUrl] = useState<string>();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setVisible(true), { rootMargin: '400px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let live = true;
    void props.load(props.a.part!, props.a.size).then((u) => {
      if (!live) return;
      if (u) setUrl(u);
      else props.onFail();
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  return (
    <button ref={ref} className={`image-thumb${props.single ? ' image-thumb--single' : ''}`} onClick={() => url && props.onOpen(url)} aria-label={`View ${props.a.filename}`} title={props.a.filename}>
      {url ? <img src={url} alt={props.a.filename} loading="lazy" onError={props.onFail} /> : <span className="image-thumb__placeholder" aria-hidden="true" />}
    </button>
  );
}

/**
 * The images of one message, shown in the chat: one large, or a grid.
 * Images that cannot be previewed are handed back via `onUnpreviewable` and shown as file cards.
 */
export function ImageGrid(props: { images: AttachmentMeta[]; load: ImageLoader; onView(view: ImageView): void; onUnpreviewable(part: number): void }) {
  if (props.images.length === 0) return null;
  const single = props.images.length === 1;
  return (
    <div className={`image-grid${single ? ' image-grid--single' : ''}`}>
      {props.images.map((a) => (
        <Thumb key={a.part} a={a} load={props.load} single={single} onOpen={(url) => props.onView({ url, attachment: a })} onFail={() => props.onUnpreviewable(a.part!)} />
      ))}
    </div>
  );
}

export interface ImageView {
  url: string;
  attachment: AttachmentMeta;
}

/** Full-size view of one image. Esc or a click outside closes it. */
export function Lightbox(props: { view: ImageView; onClose(): void; onOpenFile(): void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props]);
  const a = props.view.attachment;
  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={a.filename} onClick={props.onClose}>
      <div className="lightbox__bar" onClick={(e) => e.stopPropagation()}>
        <span className="lightbox__name ellipsis">{a.filename}</span>
        <span className="lightbox__size">{formatSize(a.size)}</span>
        <button className="button" onClick={props.onOpenFile}>
          Open
        </button>
        <button className="icon-button lightbox__close" aria-label="Close" onClick={props.onClose}>
          <Icon name="close" />
        </button>
      </div>
      <img className="lightbox__img" src={props.view.url} alt={a.filename} onClick={(e) => e.stopPropagation()} />
    </div>
  );
}
