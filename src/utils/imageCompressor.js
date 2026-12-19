// Module 2: Instant Local Image Compressor (0 AI tokens).
// Uses Rust's `image` crate (`compress_image`) in Tauri, or offscreen <canvas> JPEG 80% in browser preview.

function getInvoke() {
  if (typeof window === 'undefined') return null;
  const inv = window.__TAURI_INTERNALS__?.invoke;
  return typeof inv === 'function' ? inv : null;
}

export function isImageFilename(name) {
  return /\.(png|jpe?g|webp|bmp|gif)$/i.test(String(name || '').trim());
}

export function isImageDropEvent(dataTransfer) {
  if (!dataTransfer?.files || dataTransfer.files.length === 0) return null;
  for (const file of Array.from(dataTransfer.files)) {
    if (file.type?.startsWith('image/') || isImageFilename(file.name)) {
      return file;
    }
  }
  return null;
}

export function formatBytesCompact(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function buildMinJpgName(filename) {
  const clean = String(filename || 'image')
    .split(/[\\/]/)
    .pop()
    .replace(/\.[^.]+$/, '')
    .replace(/-min$/i, '');
  return `${clean || 'image'}-min.jpg`;
}

/**
 * Compresses a local image by filename or path (`compress <filename>`).
 * @param {string} pathOrQuery
 */
export async function compressImagePathOrQuery(pathOrQuery) {
  const target = String(pathOrQuery || '').trim();
  if (!target) {
    return { ok: false, error: 'Provide an image filename like `compress screenshot.png`.' };
  }

  const invoke = getInvoke();
  if (invoke) {
    try {
      const res = await invoke('compress_image', { path: target });
      const orig = Number(res?.originalBytes) || 0;
      const comp = Number(res?.compressedBytes) || 0;
      const saved = Number(res?.savedPercent) || 0;
      return {
        ok: true,
        simulated: false,
        inputPath: String(res?.inputPath || target),
        outputPath: String(res?.outputPath || buildMinJpgName(target)),
        outputName: String(res?.outputPath || buildMinJpgName(target)).split(/[\\/]/).pop() || buildMinJpgName(target),
        originalBytes: orig,
        compressedBytes: comp,
        savedPercent: saved,
      };
    } catch (err) {
      return { ok: false, simulated: false, error: String(err || 'Could not compress image.') };
    }
  }

  // Browser preview simulation for `compress <filename>`
  const outName = buildMinJpgName(target);
  const simOriginal = 482_400;
  const simCompressed = 134_900;
  return {
    ok: true,
    simulated: true,
    inputPath: `~/Downloads/${target}`,
    outputPath: `~/Downloads/${outName}`,
    outputName: outName,
    originalBytes: simOriginal,
    compressedBytes: simCompressed,
    savedPercent: 72,
  };
}

/**
 * Compresses an actual image File dropped onto the pet.
 * In Tauri tries native `compress_image` first; otherwise compresses at 80% JPEG on canvas.
 * @param {File & { path?: string }} file
 */
export async function compressDroppedImageFile(file) {
  if (!file) return { ok: false, error: 'No image file provided.' };
  const invoke = getInvoke();

  if (invoke) {
    const candidate = typeof file.path === 'string' && file.path ? file.path : file.name;
    const nativeRes = await compressImagePathOrQuery(candidate);
    if (nativeRes.ok) return nativeRes;
  }

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return compressImagePathOrQuery(file.name);
  }

  const outName = buildMinJpgName(file.name);
  try {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Could not read dropped image.'));
      reader.readAsDataURL(file);
    });

    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode dropped image.'));
      el.src = dataUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width || 1;
    canvas.height = img.naturalHeight || img.height || 1;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable.');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('JPEG encoding failed.'))),
        'image/jpeg',
        0.8
      );
    });

    // Save/download the compressed `<name>-min.jpg`
    const dlUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = dlUrl;
    a.download = outName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(dlUrl), 1500);

    const orig = Number(file.size) || 0;
    const comp = Number(blob.size) || 0;
    const saved = orig > 0 && comp < orig ? Math.round(((orig - comp) / orig) * 100) : 0;

    return {
      ok: true,
      simulated: !invoke,
      inputPath: file.name,
      outputPath: outName,
      outputName: outName,
      originalBytes: orig,
      compressedBytes: comp,
      savedPercent: saved,
    };
  } catch (err) {
    return {
      ok: false,
      simulated: !invoke,
      error: err instanceof Error ? err.message : 'Could not compress image.',
    };
  }
}
