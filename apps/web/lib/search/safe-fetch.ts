import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import type { LookupFunction } from "node:net";
import zlib from "node:zlib";
import { BlockedUrlError, assertPublicUrl, isPrivateAddress } from "./net";

/**
 * Fetches a public web page safely (build prompt §4.2, §12):
 *  - URL checked up front (assertPublicUrl), and every resolved IP checked at
 *    connect time, so DNS tricks / rebinding can't reach internal services
 *  - redirects followed manually (max 3), each hop re-checked
 *  - hard timeout, max response size (2 MB, also after decompression)
 *  - our own honest User-Agent
 *
 * Uses node:http(s) instead of fetch() because only there we can hook the DNS
 * lookup that the actual connection uses.
 */

export interface SafeFetchOptions {
  userAgent: string;
  timeoutMs: number;
  maxBytes: number;
  maxRedirects?: number;
  accept?: string;
  signal?: AbortSignal;
}

export interface SafeResponse {
  url: string;
  status: number;
  contentType: string;
  body: Buffer;
}

export class FetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FetchError";
  }
}

type Resolver = (host: string, cb: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void) => void;

const systemResolver: Resolver = (host, cb) => dnsLookup(host, { all: true, verbatim: true }, cb);

/**
 * A `lookup` for http.request that refuses hosts resolving to any private
 * address (fail closed: one bad record blocks the host).
 */
export function createSafeLookup(resolve: Resolver = systemResolver): LookupFunction {
  return ((hostname: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) => {
    resolve(hostname, (err, addresses) => {
      if (err) return callback(err);
      if (!addresses.length) return callback(new FetchError(`No address for ${hostname}`));
      const bad = addresses.find((a) => isPrivateAddress(a.address));
      if (bad) return callback(new BlockedUrlError(`${hostname} resolves to a private address`));
      if (options?.all) return callback(null, addresses);
      const first = addresses[0]!;
      callback(null, first.address, first.family);
    });
  }) as unknown as LookupFunction;
}

const safeLookup = createSafeLookup();

function decoder(encoding: string | undefined, maxBytes: number): zlib.Gunzip | zlib.Inflate | zlib.BrotliDecompress | null {
  const opts = { maxOutputLength: maxBytes };
  switch ((encoding ?? "").trim().toLowerCase()) {
    case "gzip":
    case "x-gzip":
      return zlib.createGunzip(opts);
    case "deflate":
      return zlib.createInflate(opts);
    case "br":
      return zlib.createBrotliDecompress(opts);
    default:
      return null;
  }
}

/** One request, no redirect handling. */
function requestOnce(url: URL, opts: SafeFetchOptions, signal: AbortSignal): Promise<{ res: IncomingMessage; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === "https:" ? https : http;
    const req = mod.request(
      url,
      {
        method: "GET",
        lookup: safeLookup,
        signal,
        headers: {
          "user-agent": opts.userAgent,
          accept: opts.accept ?? "text/html,application/xhtml+xml;q=0.9,text/plain;q=0.8,*/*;q=0.1",
          "accept-encoding": "gzip, deflate, br",
          "accept-language": "en-IN,en;q=0.9,hi;q=0.8",
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          return resolve({ res, body: Buffer.alloc(0) });
        }
        const declared = Number(res.headers["content-length"]);
        if (Number.isFinite(declared) && declared > opts.maxBytes) {
          res.destroy();
          return reject(new FetchError(`Too large (${declared} bytes)`));
        }

        const dec = decoder(res.headers["content-encoding"], opts.maxBytes);
        const stream = dec ? res.pipe(dec) : res;
        const chunks: Buffer[] = [];
        let size = 0;
        stream.on("data", (c: Buffer) => {
          size += c.length;
          if (size > opts.maxBytes) {
            res.destroy();
            dec?.destroy();
            reject(new FetchError(`Too large (> ${opts.maxBytes} bytes)`));
            return;
          }
          chunks.push(c);
        });
        stream.on("end", () => resolve({ res, body: Buffer.concat(chunks) }));
        stream.on("error", (e) => reject(e));
        res.on("error", (e) => reject(e));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

export async function safeFetch(rawUrl: string, opts: SafeFetchOptions): Promise<SafeResponse> {
  const signal = opts.signal
    ? AbortSignal.any([opts.signal, AbortSignal.timeout(opts.timeoutMs)])
    : AbortSignal.timeout(opts.timeoutMs);
  const maxRedirects = opts.maxRedirects ?? 3;

  let url = assertPublicUrl(rawUrl);
  for (let hop = 0; ; hop++) {
    const { res, body } = await requestOnce(url, opts, signal);
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      if (hop >= maxRedirects) throw new FetchError("Too many redirects");
      url = assertPublicUrl(new URL(res.headers.location, url));
      continue;
    }
    return {
      url: url.toString(),
      status,
      contentType: String(res.headers["content-type"] ?? "").toLowerCase(),
      body,
    };
  }
}

/** Decodes a body using the charset from Content-Type or <meta charset>, defaulting to UTF-8. */
export function decodeBody(body: Buffer, contentType: string): string {
  const fromHeader = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  const head = body.subarray(0, 2048).toString("latin1");
  const fromMeta = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  const charset = (fromHeader ?? fromMeta ?? "utf-8").toLowerCase();
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return new TextDecoder("utf-8").decode(body);
  }
}
