import { NextResponse, type NextRequest } from "next/server";
import { MAX_MEMORIES, addMemorySchema } from "@sahu/shared";
import { getDb } from "@/lib/db/client";
import { jsonError, parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";
import { addMemory, clearMemories, listMemories, toMemoryItem } from "@/lib/memory/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

/** GET → the user's saved facts. */
export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  try {
    const memories = (await listMemories(getDb(), auth.user.id)).map(toMemoryItem);
    return NextResponse.json({ memories }, { headers: noStore });
  } catch (err) {
    return serverError(err, "api/account/memories GET");
  }
}

/** POST { content } → add a fact by hand from Settings. */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const body = await parseBody(req, addMemorySchema);
  if (!body.ok) return body.response;

  try {
    const r = await addMemory(getDb(), auth.user.id, body.data.content);
    if (r.status === "full") return jsonError(409, `You can save up to ${MAX_MEMORIES} memories — delete some old ones first.`);
    if (r.status === "empty") return jsonError(400, "That only contained a private number or password — we never save those 🔒");
    return NextResponse.json({ memory: toMemoryItem(r.memory), duplicate: r.status === "duplicate" }, { headers: noStore });
  } catch (err) {
    return serverError(err, "api/account/memories POST");
  }
}

/** DELETE → "Sab bhool jao": removes every saved fact. */
export async function DELETE(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  try {
    const removed = await clearMemories(getDb(), auth.user.id);
    return NextResponse.json({ removed }, { headers: noStore });
  } catch (err) {
    return serverError(err, "api/account/memories DELETE");
  }
}
