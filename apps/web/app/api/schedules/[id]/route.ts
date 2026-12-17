import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { refuseIfHarmful } from "@/lib/guard/http";
import { jsonError, parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";
import { deleteSchedule, toScheduleDto, updateSchedule } from "@/lib/schedules/repo";
import { scheduleInputSchema } from "@/lib/schedules/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const notFound = () => jsonError(404, "Task not found");

export async function PUT(req: NextRequest, { params }: Ctx) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return notFound();
  const body = await parseBody(req, scheduleInputSchema);
  if (!body.ok) return body.response;
  const refused = refuseIfHarmful(body.data.prompt, auth.user.id);
  if (refused) return refused;
  try {
    const row = await updateSchedule(getDb(), auth.user.id, id, body.data);
    return row ? NextResponse.json({ schedule: toScheduleDto(row) }) : notFound();
  } catch (err) {
    return serverError(err, "api/schedules/[id] PUT");
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return notFound();
  try {
    return (await deleteSchedule(getDb(), auth.user.id, id)) ? NextResponse.json({ ok: true }) : notFound();
  } catch (err) {
    return serverError(err, "api/schedules/[id] DELETE");
  }
}
