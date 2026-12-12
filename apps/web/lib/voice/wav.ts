/**
 * Tiny PCM WAV helpers (Phase 7). No Node or DOM APIs, so the browser (recording → WAV)
 * and the server (validation, joining Piper output) share them.
 */

export interface WavInfo {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  /** Byte offset of the PCM samples. */
  dataOffset: number;
  /** PCM byte length (clamped to what is really there). */
  dataLength: number;
  durationSec: number;
}

const ascii = (b: Uint8Array, at: number, len: number) => String.fromCharCode(...b.subarray(at, at + len));

/** Reads a RIFF/WAVE header. Returns null for anything that isn't uncompressed PCM WAV. */
export function parseWav(bytes: Uint8Array): WavInfo | null {
  if (bytes.length < 44 || ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 4) !== "WAVE") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 12;
  let fmt: { format: number; channels: number; sampleRate: number; bits: number } | null = null;
  while (pos + 8 <= bytes.length) {
    const id = ascii(bytes, pos, 4);
    const size = view.getUint32(pos + 4, true);
    const body = pos + 8;
    if (id === "fmt " && size >= 16 && body + 16 <= bytes.length) {
      fmt = {
        format: view.getUint16(body, true),
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bits: view.getUint16(body + 14, true),
      };
    } else if (id === "data") {
      if (!fmt || fmt.format !== 1 || !fmt.channels || !fmt.sampleRate) return null;
      const dataLength = Math.min(size, bytes.length - body);
      const bytesPerSec = fmt.sampleRate * fmt.channels * (fmt.bits / 8);
      return {
        sampleRate: fmt.sampleRate,
        channels: fmt.channels,
        bitsPerSample: fmt.bits,
        dataOffset: body,
        dataLength,
        durationSec: bytesPerSec ? dataLength / bytesPerSec : 0,
      };
    }
    pos = body + size + (size % 2); // chunks are word-aligned
  }
  return null;
}

/** 16-bit mono PCM (little-endian bytes) → a complete WAV file. */
export function encodeWav(pcm: Uint8Array, sampleRate: number): Uint8Array {
  const out = new Uint8Array(44 + pcm.length);
  const v = new DataView(out.buffer);
  const tag = (at: number, s: string) => {
    for (let i = 0; i < 4; i++) out[at + i] = s.charCodeAt(i);
  };
  tag(0, "RIFF");
  v.setUint32(4, 36 + pcm.length, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  tag(36, "data");
  v.setUint32(40, pcm.length, true);
  out.set(pcm, 44);
  return out;
}

/** Float samples in [-1, 1] → 16-bit little-endian PCM bytes. */
export function floatToPcm16(samples: Float32Array): Uint8Array {
  const out = new Uint8Array(samples.length * 2);
  const v = new DataView(out.buffer);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    v.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return out;
}

/** Linear resampling of 16-bit mono PCM (used when two Piper voices differ in sample rate). */
export function resamplePcm16(pcm: Uint8Array, from: number, to: number): Uint8Array {
  if (from === to || pcm.length < 4) return pcm;
  const src = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const n = Math.floor(pcm.length / 2);
  const m = Math.max(1, Math.round((n * to) / from));
  const out = new Uint8Array(m * 2);
  const dst = new DataView(out.buffer);
  for (let i = 0; i < m; i++) {
    const x = (i * (n - 1)) / Math.max(1, m - 1);
    const i0 = Math.floor(x);
    const i1 = Math.min(n - 1, i0 + 1);
    const a = src.getInt16(i0 * 2, true);
    const b = src.getInt16(i1 * 2, true);
    dst.setInt16(i * 2, Math.round(a + (b - a) * (x - i0)), true);
  }
  return out;
}

/** Silence of `ms` milliseconds as 16-bit PCM. */
export function silencePcm16(ms: number, sampleRate: number): Uint8Array {
  return new Uint8Array(Math.round((sampleRate * ms) / 1000) * 2);
}
