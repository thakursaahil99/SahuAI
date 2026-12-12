"use client";

import { Bot, House, MessagesSquare, Mic, UserRound } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentType } from "react";
import { useI18n } from "@/components/i18n/i18n-provider";
import type { MessageKey } from "@/lib/i18n/messages";

interface Item {
  href: string;
  label: MessageKey;
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  /** Not built yet: shown dimmed with a "Jald" badge instead of a dead link. */
  soon?: MessageKey;
  /** The raised centre button. */
  center?: boolean;
}

const ITEMS: Item[] = [
  { href: "/", label: "nav.home", icon: House },
  { href: "/chat", label: "nav.chats", icon: MessagesSquare },
  { href: "/voice", label: "nav.voice", icon: Mic, soon: "nav.voiceSoon", center: true },
  { href: "/agents", label: "nav.agents", icon: Bot, soon: "nav.agentsSoon" },
  { href: "/settings", label: "nav.profile", icon: UserRound },
];

/**
 * Mobile bottom navigation (build prompt §11.9): Home · Chats · Voice (raised) ·
 * Agents · Profile. Hidden from md up, where the sidebar takes over. Pages
 * that use it need bottom padding: `pb-[calc(5rem+env(safe-area-inset-bottom))]`.
 */
export function BottomNav() {
  const pathname = usePathname();
  const { t } = useI18n();
  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-panel/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden"
    >
      <ul className="mx-auto flex max-w-md items-end justify-around px-2">
        {ITEMS.map((item) => {
          const Icon = item.icon;
          const active = isActive(item.href);
          const content = (
            <>
              <span
                className={
                  item.center
                    ? "-mt-5 grid size-14 place-items-center rounded-full bg-gradient-to-br from-primary to-primary-2 text-white shadow-lg shadow-primary/40 ring-4 ring-bg"
                    : `grid size-8 place-items-center rounded-full ${active ? "text-primary-2" : ""}`
                }
              >
                <Icon className={item.center ? "size-6" : "size-5"} aria-hidden />
              </span>
              <span className="relative">
                {t(item.label)}
                {item.soon && (
                  <span className="absolute -top-2 -right-5 rounded-full bg-accent/20 px-1 text-[9px] text-accent">{t("nav.soon")}</span>
                )}
              </span>
            </>
          );
          const cls = `flex min-w-14 flex-col items-center gap-0.5 py-2 text-[11px] ${active ? "text-ink" : "text-muted"}`;
          return (
            <li key={item.href}>
              {item.soon ? (
                <span className={`${cls} opacity-60`} title={t(item.soon)} aria-disabled="true">
                  {content}
                </span>
              ) : (
                <Link href={item.href} className={cls} aria-current={active ? "page" : undefined}>
                  {content}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
