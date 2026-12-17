import { refuseIfHarmful } from "@/lib/guard/http";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db/client";
import { jsonError, parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";
import { createSchedule, listSchedules, MAX_SCHEDULES_PER_USER, toScheduleDto } from "@/lib/schedules/repo";
import { scheduleInputSchema } from "@/lib/schedules/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  try {
    return NextResponse.json({ schedules: (await listSchedules(getDb(), auth.user.id)).map(toScheduleDto) });
  } catch (err) {
    return serverError(err, "api/schedules GET");
  }
}

export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const body = await parseBody(req, scheduleInputSchema);
  if (!body.ok) return body.response;
  const refused = refuseIfHarmful(body.data.prompt, auth.user.id);
  if (refused) return refused;
  try {
    const row = await createSchedule(getDb(), auth.user.id, body.data);
    if (row === "full") return jsonError(409, `You can have up to ${MAX_SCHEDULES_PER_USER} scheduled tasks.`);
    return NextResponse.json({ schedule: toScheduleDto(row) }, { status: 201 });
  } catch (err) {
    return serverError(err, "api/schedules POST");
  }
}
