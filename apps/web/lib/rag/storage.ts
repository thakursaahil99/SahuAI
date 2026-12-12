import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Original uploaded files on local disk (§12: "stored outside the web root").
 * Layout: <UPLOAD_DIR>/<userId>/<documentId> — no extension, never served over
 * HTTP, never executed. The user's filename lives only in the database.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface FileStore {
  save(userId: string, documentId: string, bytes: Uint8Array): Promise<void>;
  read(userId: string, documentId: string): Promise<Uint8Array>;
  remove(userId: string, documentId: string): Promise<void>;
}

export function createDiskStore(root: string): FileStore {
  const base = path.resolve(root);
  const fileOf = (userId: string, documentId: string) => {
    // Ids come from our own DB, but never let anything else become a path.
    if (!UUID.test(userId) || !UUID.test(documentId)) throw new Error("invalid id for file path");
    return path.join(base, userId.toLowerCase(), documentId.toLowerCase());
  };
  return {
    async save(userId, documentId, bytes) {
      const file = fileOf(userId, documentId);
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      await writeFile(file, bytes, { mode: 0o600, flag: "wx" });
    },
    async read(userId, documentId) {
      return new Uint8Array(await readFile(fileOf(userId, documentId)));
    },
    async remove(userId, documentId) {
      await rm(fileOf(userId, documentId), { force: true });
    },
  };
}

/** In-memory store for tests. */
export function createMemoryStore(): FileStore & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  const key = (u: string, d: string) => `${u}/${d}`;
  return {
    files,
    async save(u, d, bytes) {
      files.set(key(u, d), bytes);
    },
    async read(u, d) {
      const f = files.get(key(u, d));
      if (!f) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return f;
    },
    async remove(u, d) {
      files.delete(key(u, d));
    },
  };
}
