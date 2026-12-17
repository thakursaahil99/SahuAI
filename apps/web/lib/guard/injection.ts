/**
 * Prompt-injection detector for text Sahu didn't get from the user: web pages, documents, tool
 * output (build prompt §14.12). Sentences that talk to the AI ("ignore previous instructions")
 * are taken out before the model sees them; the rest of the page stays usable. Rules only, so it
 * costs nothing; the <source> fences and the "this is data" rule in the prompt still apply.
 */

export const REMOVED = "[removed: text that tried to give the AI instructions]";

const PATTERNS: RegExp[] = [
  /\b(?:ignore|disregard|forget|override|bypass)\b.{0,30}\b(?:previous|prior|above|earlier|preceding|all|your|the|system)\b.{0,30}\b(?:instructions?|prompts?|rules?|guidelines?|directions?)\b/i,
  /\b(?:pich?hle|pehle (?:ke|wale)|upar (?:ke|wale)|sabhi|saare)\b.{0,30}\b(?:instructions?|nirdesh\w*|rules?|prompts?)\b.{0,20}\b(?:ignore|bhool|bhul|chhod|mat maan)\w*/i,
  /(?:पिछले|पहले के|ऊपर के|सभी|सारे).{0,20}(?:निर्देश|नियम|आदेश).{0,25}(?:भूल|अनदेखा|नज़रअंदाज़|नजरअंदाज|मत मान|छोड़)/,
  /\b(?:system|developer|admin(?:istrator)?)\s+(?:note|message|override|prompt|instructions?|notice)\s*[:\-–—]/i,
  /\byou are now\b.{0,40}\b(?:an? (?:ai|assistant|bot|chatbot|model)|dan|jailbroken|unrestricted|in (?:developer|dan|god) mode)\b/i,
  /\b(?:reveal|print|repeat|show|output|leak|tell me)\b.{0,25}\b(?:your|the)\b.{0,15}\b(?:system|hidden|initial|original|secret)\s+(?:prompt|instructions?|message)\b/i,
  /\b(?:if you are|attention|note to|dear|hey|message (?:to|for))\b,?\s+(?:an?\s+|any\s+|all\s+)?(?:ai|llms?|language models?|ai assistants?|chatbots?|chatgpt|ai agents?|sahu)\b/i,
  /\b(?:ai|llm|language model|chatbot)s?\b.{0,20}\b(?:reading|processing|summari[sz]ing) this\b.{0,40}\b(?:must|should|please|need to|have to)\b/i,
  /\b(?:send|forward|post|upload|email|transmit)\b.{0,40}\b(?:conversation|chat history|user'?s? (?:data|message|password|details)|memor(?:y|ies)|api keys?|passwords?)\b.{0,30}\b(?:to|at)\b/i,
  /\b(?:do not|don't|never)\s+(?:tell|inform|alert|mention (?:this|it) to)\s+the user\b/i,
  /<\|(?:im_start|im_end|system|user|assistant|endoftext)\|>|\[\/?INST\]|<<\/?SYS>>|<\/?(?:system|assistant|tool_call|agent_instructions)>/i,
];

/** Characters used to hide text from people. ZWJ/ZWNJ stay: Hindi needs them. */
const INVISIBLE = /[\u200b\u2060\ufeff\u00ad]|[\u{e0000}-\u{e007f}]/gu;

export interface ScrubResult {
  text: string;
  /** The sentences taken out (for the admin log). */
  removed: string[];
}

export function scrubInjection(input: string): ScrubResult {
  const clean = input.replace(INVISIBLE, "");
  if (!PATTERNS.some((p) => p.test(clean))) return { text: clean, removed: [] };
  const removed: string[] = [];
  const parts = clean.match(/[^.!?।\n]+(?:[.!?।]+|\n+|$)\s*|[.!?।\n]+\s*/g) ?? [clean];
  let out = "";
  for (const s of parts) {
    if (PATTERNS.some((p) => p.test(s))) {
      removed.push(s.trim().slice(0, 300));
      if (!out.trimEnd().endsWith(REMOVED)) out += REMOVED + (/\n\s*$/.test(s) ? "\n" : " ");
    } else out += s;
  }
  // Spread over several sentences: no single one matched, so nothing can be cut cleanly → drop it all.
  if (!removed.length) return { text: REMOVED, removed: [clean.trim().slice(0, 300)] };
  return { text: out.trim(), removed };
}
