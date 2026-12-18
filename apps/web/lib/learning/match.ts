/**
 * Is a new message the same question as a lesson's? nomic-embed-text alone can't tell
 * "Punjab ki capital" from "Himachal ki capital" (both 0.81), so a lesson must also pass a word
 * check: the important words agree, and neither side has an important word the other lacks.
 * Misses are fine (Sahu just answers normally); a wrong lesson is not.
 */

export const MIN_SIMILARITY = 0.68;

const STOP = new Set(
  (
    "a an the is are was were be am do does did can could will would should shall may might i me my we our you your he she it they them this that these those " +
    "what which who whom whose when where why how many much of at in on for to from by with about into and or but not no yes please tell give get got " +
    "kya kyaa hai hain ho hoon hu tha thi the ka ki ke ko mein me main mai se par pe bhi toh aur ya na nahi nahin " +
    "kitna kitne kitni kaise kese kab kahan kaha kaun kaunsa kaunsi kaunse kyun kyon konsa konsi " +
    "batao bataiye bata btao samjhao karna karne karo karte karta karti kar hota hoti hote milta milti milte mil " +
    "wala wali wale apna apni apne mujhe mera meri mere hum humein aap aapka aapki tum tumhara " +
    "क्या है हैं हो था थी का की के को में से पर भी और या नहीं कितना कितने कितनी कैसे कब कहाँ कौन क्यों बताओ बताइए मुझे मेरा मेरी आप"
  ).split(/\s+/),
);

export function contentWords(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .normalize("NFKC")
    .replace(/(\p{L})-(\p{L})/gu, "$1$2") // check-out → checkout
    .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  return new Set(words.filter((w) => w.length > 1 && !STOP.has(w)).map((w) => (/^[a-z]{5,}s$/.test(w) ? w.slice(0, -1) : w)));
}

export function sameQuestion(query: string, stored: string, similarity: number): boolean {
  if (similarity < MIN_SIMILARITY) return false;
  const q = contentWords(query);
  const s = contentWords(stored);
  if (!q.size || !s.size) return false;
  const shared = [...q].filter((w) => s.has(w)).length;
  const onlyQuery = q.size - shared;
  const onlyStored = s.size - shared;
  return shared > 0 && shared / s.size >= 0.5 && (onlyQuery === 0 || onlyStored === 0);
}
