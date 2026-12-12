import { NextResponse, type NextRequest } from "next/server";
import { deleteAccountSchema, updateAccountSchema } from "@sahu/shared";
import { deleteAccount, resolveSettings, updateAccount } from "@/lib/account/service";
import { toPublicUser } from "@/lib/auth/service";
import { clearSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { jsonError, parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

/** GET /api/account → profile + settings (with defaults filled in). */
export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  return NextResponse.json(
    { user: toPublicUser(auth.user), settings: resolveSettings(auth.user.settings) },
    { headers: noStore },
  );
}

/** PATCH /api/account { name?, settings? } → name change and/or partial settings merge. */
export async function PATCH(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const body = await parseBody(req, updateAccountSchema);
  if (!body.ok) return body.response;

  try {
    const user = await updateAccount(getDb(), auth.user.id, body.data);
    if (!user) return jsonError(404, "Account not found");
    return NextResponse.json({ user: toPublicUser(user), settings: resolveSettings(user.settings) }, { headers: noStore });
  } catch (err) {
    return serverError(err, "api/account PATCH");
  }
}

/** DELETE /api/account { password, confirm: "DELETE" } → deletes everything, logs out. */
export async function DELETE(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const body = await parseBody(req, deleteAccountSchema);
  if (!body.ok) return body.response;

  try {
    const result = await deleteAccount(getDb(), auth.user.id, body.data.password);
    if (result === "wrong_password") return jsonError(403, "Wrong password");
    if (result === "last_admin") {
      return jsonError(409, "You're the only admin — make someone else an admin first, then delete your account.");
    }
    const res = NextResponse.json({ ok: true }, { headers: noStore });
    clearSession(res, req);
    return res;
  } catch (err) {
    return serverError(err, "api/account DELETE");
  }
}
