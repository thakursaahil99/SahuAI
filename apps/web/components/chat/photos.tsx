"use client";

import { Camera, X } from "lucide-react";
import { useCallback, useRef, useState } from "react";

/** Same limits as lib/vision/images.ts (kept here so the client bundle has no server code). */
const MAX_PHOTOS = 3;
const MAX_SIDE = 1280;
const MAX_INPUT_BYTES = 25 * 1024 * 1024;

export function isPhoto(file: File): boolean {
  return /^image\/(jpeg|png|webp|heic|heif|gif|bmp)$/i.test(file.type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name);
}

/**
 * Shrinks a photo in the browser (max 1280 px, JPEG 0.85, EXIF rotation applied) so a 6 MB phone
 * photo uploads as ~200 KB. Also strips EXIF metadata such as GPS location.
 */
export async function shrinkPhoto(file: File): Promise<string> {
  if (file.size > MAX_INPUT_BYTES) throw new Error("That photo is too big (max 25 MB).");
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => {
    throw new Error("This photo format can't be opened here. Try a JPG or PNG.");
  });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Couldn't prepare the photo.");
  ctx.fillStyle = "#fff"; // transparent PNGs → white, not black, in JPEG
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}

export interface PhotoItem {
  id: number;
  url: string | null;
  error?: string;
}

/** 📷 Photos waiting to be sent with the next message. */
export function usePhotos() {
  const [items, setItems] = useState<PhotoItem[]>([]);
  const next = useRef(1);

  const add = useCallback((files: File[]) => {
    const room = MAX_PHOTOS - items.filter((p) => p.url).length;
    for (const file of files.slice(0, Math.max(0, room))) {
      const id = next.current++;
      setItems((xs) => [...xs, { id, url: null }]);
      shrinkPhoto(file).then(
        (url) => setItems((xs) => xs.map((p) => (p.id === id ? { ...p, url } : p))),
        (err: unknown) =>
          setItems((xs) => xs.map((p) => (p.id === id ? { ...p, error: err instanceof Error ? err.message : "Couldn't read the photo" } : p))),
      );
    }
  }, [items]);

  const remove = useCallback((id: number) => setItems((xs) => xs.filter((p) => p.id !== id)), []);
  const clear = useCallback(() => setItems([]), []);
  const urls = items.map((p) => p.url).filter((u): u is string => Boolean(u));
  const pending = items.some((p) => !p.url && !p.error);
  return { items, urls, pending, add, remove, clear };
}

export function PhotoButton({ onFiles, disabled }: { onFiles: (files: File[]) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => input.current?.click()}
        title="Ask about a photo: a bill, notes, a screenshot, an error message… (up to 3)"
        aria-label="Add photo"
        className="grid size-8 place-items-center rounded-full text-muted ring-1 ring-white/10 transition-colors hover:text-ink disabled:opacity-40"
      >
        <Camera className="size-4" aria-hidden />
      </button>
      <input
        ref={input}
        type="file"
        multiple
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}

export function PhotoChips({ items, onRemove }: { items: PhotoItem[]; onRemove: (id: number) => void }) {
  if (!items.length) return null;
  return (
    <ul className="flex flex-wrap gap-2 px-2 pt-1 pb-2" aria-label="Attached photos">
      {items.map((p) => (
        <li key={p.id} className="relative" title={p.error}>
          {p.url ? (
            // eslint-disable-next-line @next/next/no-img-element -- local data URL preview
            <img src={p.url} alt="Attached photo" className="size-16 rounded-xl object-cover ring-1 ring-white/15" />
          ) : (
            <div className={`grid size-16 place-items-center rounded-xl text-[10px] ring-1 ${p.error ? "bg-fail/10 p-1 text-fail ring-fail/40" : "animate-pulse bg-white/5 ring-white/10"}`}>
              {p.error ? "Couldn't read" : ""}
            </div>
          )}
          <button
            type="button"
            onClick={() => onRemove(p.id)}
            aria-label="Remove photo"
            className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-bg text-muted ring-1 ring-white/20 hover:text-ink"
          >
            <X className="size-3" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Photos shown in a sent user message. */
export function MessagePhotos({ urls }: { urls: string[] }) {
  if (!urls.length) return null;
  return (
    <div className="flex flex-wrap justify-end gap-2">
      {urls.map((u, i) => (
        <a key={i} href={u} target="_blank" rel="noreferrer" aria-label={`Photo ${i + 1}`}>
          {/* eslint-disable-next-line @next/next/no-img-element -- data URL saved with the message */}
          <img src={u} alt={`Photo ${i + 1}`} className="max-h-48 max-w-[12rem] rounded-2xl object-cover ring-1 ring-white/15" />
        </a>
      ))}
    </div>
  );
}
