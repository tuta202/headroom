/**
 * Hand the reader a file made from text: the browser saves it under `name`.
 *
 * The revoke is deferred one task because Safari cancels a download whose URL
 * is revoked in the task that started it (see downloadDesign in designFile.ts).
 */
export function downloadText(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
