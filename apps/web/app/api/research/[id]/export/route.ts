import type { NextRequest } from "next/server";
import { getDb } from "@/lib/db/client";
import { jsonError, requireUser, serverError } from "@/lib/http/api";
import { getResearch } from "@/lib/research/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET → the finished report as a Markdown file. (PDF: open the report and use Print → Save as PDF.) */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return jsonError(404, "Not found");
  try {
    const job = await getResearch(getDb(), auth.user.id, id);
    const md = typeof job?.result?.markdown === "string" ? job.result.markdown : null;
    if (!job || !md) return jsonError(404, "The report isn't ready yet");
    const name = (String(job.result?.title ?? "research").replace(/[^\w\- ]+/g, "").trim().slice(0, 60) || "research").replace(/\s+/g, "-");
    return new Response(md, {
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": `attachment; filename="${name}.md"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return serverError(err, "api/research/[id]/export");
  }
}
