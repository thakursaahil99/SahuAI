import type { Metadata, Viewport } from "next";
import { PRODUCT_NAME, TAGLINE } from "@sahu/shared";
import "./globals.css";
import "./themes.css";
import { CommandPalette } from "@/components/command/command-palette";
import { I18nProvider } from "@/components/i18n/i18n-provider";
import { HTML_LANG } from "@/lib/i18n/messages";
import { getRequestLang } from "@/lib/i18n/server";
import { OfflineBanner } from "@/components/pwa/offline-banner";
import { PwaRegister } from "@/components/pwa/pwa-register";
import { Aurora } from "@/components/theme/aurora";
import { MotionReady } from "@/components/theme/motion-ready";
import { ThemeProvider } from "@/components/theme/theme-provider";
import { THEME_BOOT_SCRIPT } from "@/lib/theme";

export const metadata: Metadata = {
  // Pages set full titles themselves ("Chat · Sahu AI"), so no template here.
  title: PRODUCT_NAME,
  description: TAGLINE,
  applicationName: PRODUCT_NAME,
  appleWebApp: { capable: true, title: PRODUCT_NAME, statusBarStyle: "black-translucent" },
  icons: { apple: "/icons/apple-touch-icon.png" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  // Updated at runtime by the theme script / ThemeProvider.
  themeColor: "#0B0C16",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // Keeps the composer above the on-screen keyboard on Android Chrome.
  interactiveWidget: "resizes-content",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const lang = await getRequestLang();
  return (
    // data-theme is set before first paint by THEME_BOOT_SCRIPT; React must not fight it.
    <html lang={HTML_LANG[lang]} data-theme="dark" suppressHydrationWarning>
      <head>
        {/* Self-hosted Inter (OFL, public/fonts). Preloaded so text renders in it right away instead of re-painting late. */}
        <link rel="preload" href="/fonts/inter-latin-wght-normal.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body>
        <I18nProvider initialLang={lang}>
          <ThemeProvider>
            <Aurora />
            <OfflineBanner />
            {children}
            <CommandPalette />
          </ThemeProvider>
        </I18nProvider>
        <PwaRegister />
        <MotionReady />
      </body>
    </html>
  );
}
