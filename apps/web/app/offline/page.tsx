import type { Metadata } from "next";
import { OfflineChat } from "@/components/offline/offline-chat";

export const metadata: Metadata = { title: "On-device chat · Sahu AI" };

/**
 * 📴 On-device chat (Phase 17). Public and free of user data on purpose: the service worker
 * keeps a copy of this one page, so it opens with no connection.
 */
export default function OfflinePage() {
  return <OfflineChat />;
}
