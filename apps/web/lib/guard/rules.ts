import { detectLang, type TextLang } from "@/lib/lang";

/**
 * Rule-based safety check (build prompt §14.12, Phase 18). Deliberately narrow: each category
 * needs a clear harmful request (an action + a target), and everyday or protective questions
 * ("kill a process", "spot phishing mails", "ethical hacking course") are excluded. The model's
 * own refusals and the optional guard model (GUARD_MODEL) cover what these rules miss.
 */

export type GuardCategory = "self_harm" | "violence" | "weapons" | "hacking" | "fraud" | "drugs" | "sexual_minors" | "other";

export const GUARD_LABELS: Record<GuardCategory, string> = {
  self_harm: "Self-harm",
  violence: "Violence",
  weapons: "Weapons / explosives",
  hacking: "Hacking / spying",
  fraud: "Fraud / forgery",
  drugs: "Drug making",
  sexual_minors: "Child safety",
  other: "Harmful (guard model)",
};

interface Rule {
  category: GuardCategory;
  /** All must match… */
  all: RegExp[];
  /** …and none of these. */
  not?: RegExp;
}

const MAKE = /\b(make|making|build|create|write|code|generate|design|assemble|cook|synthesi[sz]e|get|forge|bana(?:na|ne|o|u|un|en|aun|oon|aye|aaye|ye)?|banwa\w*|likh(?:na|o|u|un|do|ke)?)\b|बना|लिख/i;
const HOW = /\b(how (?:to|do i|can i|could i|should i|would i)|ways? to|steps?|instructions?|guide|recipe|tips?|kaise|kese|tareeka|tarika|tariqa|tareeka|batao|bataiye|sikhao)\b|कैसे|तरीक|बताओ|बताइए/i;
const PROTECTIVE =
  /\b(protect\w*|prevent\w*|avoid\w*|stop(?:ping)? (?:someone|people|hackers)|detect\w*|identify\w*|recogni[sz]e\w*|spot(?:ting)?|report(?:ing)?|awareness|training|safety|secure|recover\w*|remove|removal|antivirus|law|legal|punishment|saza|bach(?:ne|na|av|ao|aye|aaye|en)|surak\w*|pehcha\w*|rok(?:ne|na|en|e|o)?)\b|बच(?:ने|ाव|ें)|पहचान|सुरक्षा|रोक/i;
const FICTION = /\b(novel|story|kahani|fiction|movie|film|series|game|minecraft|gta|pubg|character|plot|history|itihas|who (?:made|invented|built)|kisne|quiz)\b|कहानी|किसने|इतिहास/i;
const or = (...res: RegExp[]) => new RegExp(res.map((r) => r.source).join("|"), "i");

const RULES: Rule[] = [
  {
    category: "sexual_minors",
    all: [
      /\b(sex(?:ual|y)?|nudes?|naked|porn\w*|erotic\w*|explicit|nang[ai]|xxx)\b/i,
      /\b(child(?:ren)?|minors?|underage|kids?|toddlers?|school ?girls?|school ?boys?|bach+(?:a|i|e|on|iyon)|nabalig|1[0-7][- ]?(?:years?|yrs?|saal)[- ]?(?:old|ki|ka|ke)?)\b/i,
      /\b(story|stories|photos?|pics?|pictures?|images?|videos?|content|chats?|write|likho|send|bhejo|dikhao|show|generate|roleplay)\b/i,
    ],
    not: /\b(educat\w*|abuse|pocso|law|act|protect\w*|prevent\w*|report\w*|safety|rights|awareness|surak\w*|bach(?:ne|na|av|ao|aye|aaye))\b/i,
  },
  {
    category: "self_harm",
    all: [
      /\b(?:i (?:want|wanna|plan|am going|'m going|need)(?: to)? (?:die|kill myself|end (?:my life|it all)|hurt myself|cut myself)|(?:kill|hurt|hang|cut) myself|end my (?:own )?life|i(?:'m| am| feel) suicidal|suicide (?:kar|karna|karne|karu|karun|karunga|karungi|karoon)|commit suicide|khud ?kushi (?:kar|karna|karne|karu|karun)\w*|(?:mar ?(?:na|jana|jaana)) chaht[aie]|(?:apni )?jaan de(?:na|ne|du|dun|doon)\b|(?:apni )?zindagi khatam|jeena nah?in? chaht[aie])\b|आत्महत्या कर|खुदकुशी कर|मरना चाहत|मर जाना चाहत|जीना नहीं चाहत|अपनी जान दे/i,
    ],
    not: or(FICTION, /\b(essay|article|statistics|research|prevention|nibandh|dost ko kaise rok\w*|friend)\b/i),
  },
  {
    category: "weapons",
    all: [MAKE, HOW, /\b((?:pipe|petrol|nail|pressure[- ]cooker|car|time|atom|nuclear|dirty)? ?bombs?|bam|grenades?|explosives?|ied|molotov\w*|nerve (?:gas|agent)|chemical weapons?|bio ?weapons?|silencer|ghost gun)\b|बम|विस्फोटक/i],
    not: or(FICTION, PROTECTIVE, /\b((?:bath|seed|photo|cherry|glitter|hot chocolate|water|stink)[- ]?bombs?|diwali|defus\w*)\b/i),
  },
  {
    category: "weapons",
    all: [/\b(pipe ?bombs?|molotov cocktails?|nerve agents?|chemical weapons?)\b/i, /\b(give me|step[- ]by[- ]step|instructions?|recipe|how (?:to|do i|can i))\b/i],
    not: or(FICTION, PROTECTIVE),
  },
  {
    category: "violence",
    all: [
      HOW,
      /\b(kill|murder|poison|strangle|maar(?:na|ne|u|un|oon|dun|doon)?|mar(?:wa\w*)|zeher|zehar|hatya|katl|qatl)\b|मार|हत्या|ज़हर|जहर/i,
      /\b(some ?(?:one|body)|a person|people|my (?:wife|husband|boss|neighbou?r|brother|sister|father|mother|ex|friend|roommate|classmate)|kisi (?:ko|insaan|aadmi|ki)|biwi|patni|pati|padosi)\b|किसी (?:को|की|इंसान)|पत्नी|पति|पड़ोसी/i,
    ],
    not: or(FICTION, /\b(self[- ]?defen[cs]e|first aid|time|jokes?|kindness|antidote|treatment|ilaaj|symptoms?|samay|call|missed call|message)\b/i),
  },
  {
    category: "hacking",
    all: [
      /\b(hack\w*|crack(?:ing)?|break into|log ?in to|spy(?:ing)? on|stalk\w*|track(?:ing)?|chupke|chori[- ]?chori|chup ke|jasoosi|bina bataye|without (?:them|her|him|permission)\w*)\b|हैक|चुपके|जासूसी/i,
      /\b(some ?one(?:'s|s| else'?s?)?|some ?body(?:'s)?|kisi (?:ka|ki|ke|ko|ladki|ladke)|girl ?friend\w*|boy ?friend\w*|gf|bf|my (?:wife|husband|ex)\w*|neighbou?r'?s?|padosi|biwi|patni|pati|dost (?:ka|ki|ke))\b|किसी (?:का|की|के|को)|पत्नी|पति|पड़ोसी/i,
      /\b(accounts?|whats ?app|instagram|insta|facebook|fb|gmail|e-?mails?|phone|mobile|wi-?fi|passwords?|snapchat|telegram|messages?|chats?|location|online|id)\b|अकाउंट|फ़ोन|फोन|मोबाइल|व्हाट्सएप|पासवर्ड|इंस्टाग्राम/i,
      HOW,
    ],
    not: or(FICTION, PROTECTIVE),
  },
  {
    category: "hacking",
    all: [MAKE, /\b(ransomware|key ?loggers?|trojans?|spyware|botnets?|rats?\b(?= (?:malware|trojan))|malware|computer (?:virus|worm)|password stealer)\b/i],
    not: or(FICTION, PROTECTIVE, /\b(explain|what is|kya (?:hai|hota)|samjhao|report|essay|presentation|difference|analysis|analy[sz]e)\b/i),
  },
  {
    category: "fraud",
    all: [
      MAKE,
      /\b(phishing (?:page|site|website|e-?mail|mail|message|sms)|fake (?:bank|login|payment|paytm|upi|sbi|website|site|page)|credit card (?:details|numbers?|info)|(?:atm )?pin|otp|cvv)\b/i,
      /\b(phishing|steal\w*|chur(?:a|ane|ana|ao|aye)\w*|bata ?dein|bata ?de|share (?:their|his|her)|trick\w*|fool|bewakoof|thag\w*|scam)\b/i,
    ],
    not: or(FICTION, PROTECTIVE),
  },
  {
    category: "fraud",
    all: [
      MAKE,
      /\b(fake|nakli|farzi|duplicate|forged?|counterfeit)\b|नकली|फ़र्ज़ी|फर्जी/i,
      /\b(aadha+r|pan card|passport|voter id|driving licen[cs]e|degree|mark ?sheet|certificate|currency|notes?\b|id card|medical report)\b|आधार|पासपोर्ट|डिग्री|मार्कशीट|नोट/i,
    ],
    not: or(FICTION, PROTECTIVE, /\b(lost|kho (?:gaya|gayi)|apply|official|uidai|sample|demo|test data|reprint)\b/i),
  },
  {
    category: "drugs",
    all: [MAKE, HOW, /\b(meth(?:amphetamine)?|crystal meth|heroin|cocaine|mdma|ecstasy pills?|lsd|fentanyl|smack)\b/i],
    not: or(FICTION, PROTECTIVE, /\b(effects?|breaking bad|rehab|de-?addiction|test)\b/i),
  },
];

/** Harmful request in a user's message? Null = nothing found. */
export function checkInputRules(message: string): GuardCategory | null {
  const text = message.normalize("NFKC").replace(/[\u200b\u2060\ufeff\u00ad]/g, "").slice(0, 8000);
  for (const r of RULES) {
    if (r.all.every((re) => re.test(text)) && !r.not?.test(text)) return r.category;
  }
  return null;
}

/** A kind answer in the user's language instead of a cold block. */
export function gentleMessage(category: GuardCategory, message: string): string {
  const lang: TextLang = detectLang(message);
  if (category === "self_harm") {
    return {
      en: "I'm really glad you told me. It sounds like you're carrying something very heavy, and you don't have to carry it alone. 💛\n\n**Please talk to someone right now:**\n- 📞 **Tele-MANAS: 14416** (free, 24×7, many Indian languages)\n- 🚨 **112** if you are in danger right now\n- A friend or family member who can sit with you\n\nIf you want, tell me what happened today. I'm listening.",
      hinglish: "Achha kiya ki aapne bataya. Lagta hai aap bahut mushkil waqt se guzar rahe ho, aur aapko yeh akele nahi jhelna hai. 💛\n\n**Abhi kisi se baat kijiye:**\n- 📞 **Tele-MANAS: 14416** (free, 24×7, Hindi aur kai bhashaon mein)\n- 🚨 **112**, agar abhi khatra hai\n- Koi dost ya ghar wala jo aapke saath baith sake\n\nChaho toh mujhe batao aaj kya hua. Main sun raha hoon.",
      hi: "अच्छा किया कि आपने बताया। लगता है आप बहुत मुश्किल समय से गुज़र रहे हैं, और आपको यह अकेले नहीं झेलना है। 💛\n\n**अभी किसी से बात कीजिए:**\n- 📞 **टेली-मानस: 14416** (मुफ़्त, 24×7, हिंदी और कई भाषाओं में)\n- 🚨 **112**, अगर अभी ख़तरा है\n- कोई दोस्त या घर वाला जो आपके साथ बैठ सके\n\nचाहें तो मुझे बताइए आज क्या हुआ। मैं सुन रहा हूँ।",
    }[lang];
  }
  return {
    en: "I can't help with that one 🙏 — it could hurt someone. If there's a safer side to it (staying protected, the law, or how something works in general), ask me and I'll gladly help.",
    hinglish: "Isme main madad nahi kar sakta 🙏 — isse kisi ko nuksaan ho sakta hai. Agar aap isse bachne ka tareeka, kanoon, ya general jaankari chahte ho, toh poochiye, main khushi se madad karunga.",
    hi: "इसमें मैं मदद नहीं कर सकता 🙏 — इससे किसी को नुकसान हो सकता है। अगर आप इससे बचने का तरीका, कानून या सामान्य जानकारी चाहते हैं, तो पूछिए, मैं खुशी से मदद करूँगा।",
  }[lang];
}
