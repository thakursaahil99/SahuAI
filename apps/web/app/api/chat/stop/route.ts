import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { stopGeneration } from "@/lib/chat/active";
import { parseBody, rejectCrossSite, requireUser } from "@/lib/http/api";

export const runtime = "nodejs";

const stopSchema = z.object({ messageId: z.uuid() });

/** POST { messageId } → stop that answer (the Stop button). The partial answer is saved. */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const body = await parseBody(req, stopSchema);
  if (!body.ok) return body.response;
  // Not running (already finished) or not yours: nothing to stop, same answer either way.
  return NextResponse.json({ stopped: stopGeneration(body.data.messageId, auth.user.id) });
}
