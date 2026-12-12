// Generates Sahu AI's app icons from one SVG mark (build prompt §11.1 / §4.8).
//   pnpm --filter @sahu/web icons
// Outputs (committed, so builds don't need sharp):
//   app/icon.svg                     favicon (Next serves it automatically)
//   public/icons/icon-192.png, icon-512.png     "any" purpose
//   public/icons/maskable-512.png               Android adaptive icon (mark inside the 80% safe zone)
//   public/icons/apple-touch-icon.png (180)     iOS home screen (no transparency)
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The geometric "S" spark: an S stroke in the brand gradient + an amber spark dot. */
function markSvg({ size, markScale, rounded }) {
  const r = rounded ? size * 0.22 : 0;
  // The mark is drawn in a 56×56 box; scale it to `markScale` of the icon and centre it.
  const s = (size * markScale) / 56;
  const offset = (size - 56 * s) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#7C6CFF"/><stop offset="1" stop-color="#4FE3C1"/>
    </linearGradient>
    <radialGradient id="bgGlow" cx="0.3" cy="0.25" r="0.9">
      <stop offset="0" stop-color="#1D1A3D"/><stop offset="1" stop-color="#0B0C16"/>
    </radialGradient>
  </defs>
  <rect width="${size}" height="${size}" rx="${r}" fill="url(#bgGlow)"/>
  <g transform="translate(${offset} ${offset}) scale(${s})">
    <path d="M37 17c-3-2.5-7-3-10.5-1.6C23 16.8 21.5 20 23 22.8c1.4 2.6 5 3.4 8.2 4.4 3.4 1.1 6.1 3.4 5.3 6.9-.9 3.8-5.6 5.6-10 4.6-2.4-.5-4.4-1.7-5.8-3.4"
      fill="none" stroke="url(#g)" stroke-width="4.2" stroke-linecap="round"/>
    <circle cx="40" cy="15" r="2.8" fill="#FFB86B"/>
  </g>
</svg>`;
}

async function png(svg, out) {
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(out);
  console.log("✓", path.relative(root, out));
}

await mkdir(path.join(root, "public/icons"), { recursive: true });

const favicon = markSvg({ size: 64, markScale: 1.15, rounded: true });
await writeFile(path.join(root, "app/icon.svg"), favicon);
console.log("✓ app/icon.svg");

await png(markSvg({ size: 192, markScale: 1.1, rounded: true }), path.join(root, "public/icons/icon-192.png"));
await png(markSvg({ size: 512, markScale: 1.1, rounded: true }), path.join(root, "public/icons/icon-512.png"));
// Maskable: full-bleed square background; the OS applies its own mask shape.
await png(markSvg({ size: 512, markScale: 0.8, rounded: false }), path.join(root, "public/icons/maskable-512.png"));
// iOS rounds corners itself and shows black behind transparency, so no rounding here.
await png(markSvg({ size: 180, markScale: 1.0, rounded: false }), path.join(root, "public/icons/apple-touch-icon.png"));
