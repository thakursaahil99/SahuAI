import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "@/lib/admin/guard";
import { getPgliteClient, isPgliteUrl } from "@/lib/db/pglite";
import { getEnv } from "@/lib/env";
import { jsonError, serverError } from "@/lib/http/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/backup → a consistent snapshot of the embedded database
 * (DATABASE_URL=pglite:…), taken while the server keeps running.
 * For a real Postgres server use infra/scripts/backup.sh (pg_dump) instead.
 *
 * Restore: stop the server, move the old folder away, extract the .tar.gz into
 * the folder named in DATABASE_URL, start the server.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const url = getEnv().DATABASE_URL;
  if (!isPgliteUrl(url)) {
    return jsonError(400, "This server uses a Postgres server — back it up with infra/scripts/backup.sh (pg_dump).");
  }
  try {
    const dump = await getPgliteClient(url).dumpDataDir("gzip");
    console.info(`[admin] ${auth.user.email} downloaded a database backup (${dump.size} bytes)`);
    const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
    return new NextResponse(dump.stream(), {
      headers: {
        "Content-Type": "application/gzip",
        "Content-Disposition": `attachment; filename="sahu-db-${stamp}.tar.gz"`,
        "Content-Length": String(dump.size),
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return serverError(err, "api/admin/backup");
  }
}
