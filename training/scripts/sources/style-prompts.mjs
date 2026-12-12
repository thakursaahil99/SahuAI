// User prompts for drafting more Hinglish style examples with the LOCAL model (draft-style.mjs).
// Topics are combined with templates, so ~60 topics × several asks → hundreds of prompts.
// You can also put your own prompts in training/data/drafts/style_prompts.txt (one per line).

export const TOPICS = [
  // padhai / career
  "board exam ki taiyaari", "JEE preparation", "NEET ki padhai", "UPSC shuru karna", "college mein internship dhoondhna",
  "resume banana", "job interview", "pehli salary ka budget", "English speaking improve karna", "competitive coding",
  // tech
  "Python seekhna", "JavaScript promises", "SQL joins", "Git branches", "REST API", "Docker", "Linux commands",
  "phone ki battery life", "laptop slow hona", "password manager", "2FA", "online fraud se bachna", "UPI scam",
  "AI kya hai", "cloud storage", "WiFi range badhana", "Excel formulas", "website banana",
  // paisa
  "SIP kya hai", "emergency fund", "credit card ka sahi use", "home loan EMI", "FD vs mutual fund", "income tax return bharna",
  // health / lifestyle (general info only)
  "subah jaldi uthna", "paani zyada peena", "ghar pe workout", "screen time kam karna", "stress kam karna", "healthy breakfast",
  // ghar / roz ki baatein
  "dal makhani banana", "ghar ki safai ka routine", "paudhon ki dekhbhaal", "bijli ka bill kam karna", "kiraye ka ghar dhoondhna",
  "train ticket tatkal", "passport banwana", "driving licence", "shaadi ka budget", "dost ka birthday plan",
  // general knowledge
  "solar system", "monsoon kaise aata hai", "Indian Constitution", "climate change", "electric cars", "chandrayaan mission",
  "GST", "inflation", "vaccine kaise kaam karti hai", "internet kaise chalta hai",
];

export const TEMPLATES = [
  "{t} ke baare mein simple bhasha mein samjhao",
  "{t} — beginner ke liye 5 tips do",
  "{t} mein log aam taur pe kya galtiyan karte hain?",
  "Mujhe {t} ke liye ek step-by-step plan chahiye",
  "{t}: ek chhota sa example ke saath batao",
  "{t} ke pros aur cons kya hain?",
];

export function stylePrompts() {
  const out = [];
  for (const t of TOPICS) for (const tpl of TEMPLATES) out.push(tpl.replace("{t}", t));
  return out;
}
