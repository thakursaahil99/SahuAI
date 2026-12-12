import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DocumentsView } from "@/components/documents/documents-view";
import { SetupNeeded } from "@/components/setup-needed";
import { getCurrentUser, isAuthConfigured } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { getIngestQueue } from "@/lib/rag";
import { listDocuments, listKnowledgeBases, toDocumentInfo } from "@/lib/rag/repo";

export const metadata: Metadata = { title: "Documents · Sahu AI" };
export const dynamic = "force-dynamic";

/** Phase 4: the user's uploaded files and knowledge bases. */
export default async function DocumentsPage() {
  if (!isAuthConfigured()) return <SetupNeeded />;

  const user = await getCurrentUser();
  if (!user) redirect(`/api/auth/refresh?next=${encodeURIComponent("/documents")}`);

  getIngestQueue(); // first call after a restart re-queues half-processed documents
  const db = getDb();
  const [docs, knowledgeBases] = await Promise.all([listDocuments(db, user.id), listKnowledgeBases(db, user.id)]);
  return (
    <DocumentsView
      initialDocuments={docs.map(toDocumentInfo)}
      initialKnowledgeBases={knowledgeBases}
      maxDocuments={getEnv().DOCS_MAX_PER_USER}
    />
  );
}
