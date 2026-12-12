"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { HTML_LANG, LANG_COOKIE, translator, type Lang, type Translate } from "@/lib/i18n/messages";

interface I18nContext {
  lang: Lang;
  t: Translate;
  setLang: (l: Lang) => void;
}

const Ctx = createContext<I18nContext | null>(null);

/** UI language: the server reads the `sahu-lang` cookie, so the first paint is already in the right language. */
export function I18nProvider({ initialLang, children }: { initialLang: Lang; children: ReactNode }) {
  const [lang, setLangState] = useState(initialLang);
  const router = useRouter();

  const setLang = useCallback(
    (l: Lang) => {
      // 1 year, whole site; not httpOnly because it is only a display preference.
      document.cookie = `${LANG_COOKIE}=${l}; path=/; max-age=31536000; samesite=lax`;
      document.documentElement.lang = HTML_LANG[l];
      setLangState(l);
      router.refresh(); // re-render server components in the new language
    },
    [router],
  );

  const value = useMemo(() => ({ lang, t: translator(lang), setLang }), [lang, setLang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18nContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useI18n must be used inside <I18nProvider>");
  return ctx;
}
