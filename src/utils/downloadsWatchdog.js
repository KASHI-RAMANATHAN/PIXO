// Superpower 2: Downloads Folder Watchdog (0 AI tokens)
// Listens for Rust's `"download-complete"` event emitted by the `notify` crate watcher
// when non-temp files finish landing in ~/Downloads.

function getListen() {
  if (typeof window === 'undefined') return null;
  const hasCallback = typeof window.__TAURI_INTERNALS__?.transformCallback === 'function';
  const listen = window.__TAURI_EVENT_PLUGIN_INTERNALS__?.listen;
  return hasCallback && typeof listen === 'function' ? listen : null;
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']);
const TEXT_EXTS = new Set(['pdf', 'txt', 'md', 'csv', 'json']);

/**
 * Formats a concise, friendly prompt for a newly landed Downloads file.
 * @param {{ path: string, name?: string, ext?: string, sizeBytes?: number }} payload
 */
export function buildDownloadNotice(payload) {
  const path = String(payload?.path || '').trim();
  const name = String(payload?.name || path.split(/[\\/]/).pop() || 'file').trim();
  const ext = String(payload?.ext || (name.includes('.') ? name.split('.').pop() : '') || '')
    .toLowerCase()
    .trim();

  const label =
    ext === 'pdf'
      ? 'PDF'
      : ext === 'zip' || ext === 'tar' || ext === 'gz'
        ? 'archive'
        : IMAGE_EXTS.has(ext)
          ? 'image'
          : ext
            ? `.${ext.toUpperCase()} file`
            : 'file';

  const message =
    ext === 'pdf'
      ? `New PDF landed (${name})! Want a 0-token TL;DR or Panic Clean?`
      : IMAGE_EXTS.has(ext)
        ? `New image landed (${name})! Compress it or run Panic Clean?`
        : `New ${label} landed (${name})! Want to summarize or Panic Clean?`;

  return {
    path,
    name,
    ext,
    sizeBytes: Number(payload?.sizeBytes) || 0,
    isImage: IMAGE_EXTS.has(ext),
    isReadableDoc: TEXT_EXTS.has(ext),
    headline: `New ${label} landed!`,
    message,
  };
}

/**
 * Subscribes to `"download-complete"` events in Tauri (returns clean noop unsub in browser preview).
 * @param {(notice: ReturnType<typeof buildDownloadNotice>) => void} onDownload
 */
export function subscribeDownloadsWatchdog(onDownload) {
  let active = true;
  let unlistenFn = null;
  const listen = getListen();

  if (listen) {
    Promise.resolve(
      listen('download-complete', (event) => {
        if (!active || !event?.payload?.path) return;
        onDownload(buildDownloadNotice(event.payload));
      })
    )
      .then((unlisten) => {
        if (!active && typeof unlisten === 'function') unlisten();
        else if (typeof unlisten === 'function') unlistenFn = unlisten;
      })
      .catch(() => {});
  }

  return () => {
    active = false;
    if (typeof unlistenFn === 'function') {
      try {
        unlistenFn();
      } catch {
        // ignore
      }
    }
  };
}
