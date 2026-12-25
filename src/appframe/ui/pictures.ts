/** Small helpers for files and pictures. */

/** Whether a file is one of `accept` (media types, `image/*`, or endings like `.svg`). */
export function fitsAccept(file: { name: string; type: string }, accept: string[]): boolean {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return accept.some((a) => {
    const want = a.toLowerCase();
    if (want.startsWith(".")) return name.endsWith(want);
    if (want.endsWith("/*")) return type.startsWith(want.slice(0, -1));
    return type === want;
  });
}

/** A small copy of a picture as a `data:` URL, for lists and the history (`null`: not possible). */
export async function thumbnail(file: Blob, side = 160): Promise<string | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("not a picture"));
      img.src = url;
    });
    const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight, 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/webp", 0.8);
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
