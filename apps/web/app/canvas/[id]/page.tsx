import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { CanvasEditor } from "@/components/canvas/canvas-editor";
import { SetupNeeded } from "@/components/setup-needed";
import { getCurrentUser, isAuthConfigured } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Canvas · Sahu AI" };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function CanvasPage({ params }: { params: Promise<{ id: string }> }) {
  if (!isAuthConfigured()) return <SetupNeeded />;
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(`/api/auth/refresh?next=${encodeURIComponent(`/canvas/${id}`)}`);
  if (!UUID.test(id)) notFound();
  return (
    <div className="mx-auto h-dvh max-w-5xl">
      <CanvasEditor id={id} />
    </div>
  );
}
