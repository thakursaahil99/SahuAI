import { eq } from "drizzle-orm";
import { exportPreferenceJsonl, exportTrainingJsonl } from "@/lib/admin/feedback";
import { users } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";
import { notifyUser } from "@/lib/notify";
import { lessonCounts } from "./lessons";

/** DPO needs at least this many pairs to teach more than noise (training/notebooks/05). */
export const PAIRS_FOR_TRAINING = 100;

export async function learningStatus(db: Db) {
  const [pairs, liked, counts] = await Promise.all([exportPreferenceJsonl(db), exportTrainingJsonl(db), lessonCounts(db)]);
  return { ...counts, pairs: pairs.examples, liked: liked.examples, needed: PAIRS_FOR_TRAINING, ready: pairs.examples >= PAIRS_FOR_TRAINING };
}

/** At 100, 200, 300 … pairs: tell the admins a new version can be trained. */
export async function notifyAdminsIfTrainingReady(db: Db): Promise<void> {
  const { examples } = await exportPreferenceJsonl(db);
  if (!examples || examples % PAIRS_FOR_TRAINING !== 0) return;
  const admins = await db.select({ id: users.id }).from(users).where(eq(users.role, "admin"));
  for (const a of admins) {
    await notifyUser(db, a.id, {
      title: `🎓 ${examples} corrected answers collected`,
      body: "Enough to train a new Sahu version. Admin → Learning has the steps.",
      url: "/admin",
    });
  }
}
