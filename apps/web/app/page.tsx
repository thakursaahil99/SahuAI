import { HomeDashboard } from "@/components/home/home-dashboard";
import { Landing } from "@/components/home/landing";
import { toPublicUser } from "@/lib/auth/service";
import { getCurrentUser, isAuthConfigured } from "@/lib/auth/session";
import type { User } from "@/lib/db/schema";
import { listConversations } from "@/lib/conversations/repo";
import { getDb } from "@/lib/db/client";
import { getModelSetup } from "@/lib/llm";
import { isSearchConfigured } from "@/lib/search";

export const dynamic = "force-dynamic";

/** "/" = personal home dashboard when logged in, otherwise the public landing page. */
export default async function HomePage() {
  const user = await currentUserOrNull();
  if (!user) return <Landing />;

  const db = getDb();
  const [recent, vision] = await Promise.all([
    listConversations(db, user.id, { limit: 5 }).catch(() => []),
    getModelSetup(db)
      .then((s) => s.capabilities.features.vision.available)
      .catch(() => false),
  ]);
  return <HomeDashboard user={toPublicUser(user)} recent={recent} features={{ search: isSearchConfigured(), vision }} />;
}

/** Auth not set up, DB down, or not logged in → visitors see the landing page instead of an error. */
async function currentUserOrNull(): Promise<User | null> {
  if (!isAuthConfigured()) return null;
  try {
    return await getCurrentUser();
  } catch {
    return null;
  }
}
