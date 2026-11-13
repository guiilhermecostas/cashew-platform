/** Keeps letters, digits, dot, dash and underscore; everything else becomes "-". Never returns an empty or hidden name. */
export function sanitizeFilename(name: string, fallback = 'download.md'): string {
  const clean = name
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[.-]+/, '')
    .slice(0, 80);
  return clean || fallback;
}

/** Offers `text` as a file download (a Blob URL that is revoked right away). Nothing is uploaded anywhere. */
export function downloadText(filename: string, text: string, mime = 'text/markdown'): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = sanitizeFilename(filename);
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Offers raw bytes (for example a zip built in the browser) as a download. Nothing is uploaded anywhere. */
export function downloadBytes(filename: string, bytes: Uint8Array, mime: string, fallback = 'download.bin'): void {
  const blob = new Blob([bytes as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = sanitizeFilename(filename, fallback);
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
