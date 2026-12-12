import type { Metadata, Viewport } from "next";
import { Inter, Rajdhani, Share_Tech_Mono } from "next/font/google";
import { cookies } from "next/headers";
import { Toaster } from "sonner";

import { getAuthContext } from "@/application/auth-context";
import { ConfirmProvider } from "@/components/ui/confirm";
import { RESUME_SCRIPT } from "@/lib/active-thread";
import { I18nProvider } from "@/lib/i18n/client";
import { getLocale } from "@/lib/i18n/server";
import { isTheme, SYSTEM_THEME_SCRIPT, THEME_COOKIE } from "@/lib/theme";
import { cn } from "@/lib/utils";

import "./globals.css";

// ADR-144: Rajdhani for headings, Inter for reading, Share Tech Mono for labels and figures.
const sans = Inter({ variable: "--font-body", subsets: ["latin"] });
const display = Rajdhani({
  variable: "--font-heading",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});
const mono = Share_Tech_Mono({ variable: "--font-code", subsets: ["latin"], weight: "400" });

export const metadata: Metadata = {
  title: { default: "ELISE", template: "%s · ELISE" },
  description: "One intelligence. Everything under control.",
};

export const viewport: Viewport = {
  // Mobile-first (ADR-066): the page draws under the notch and home indicator, and pads itself
  // with env(safe-area-inset-*); the keyboard resizes the layout so fixed bars stay above it.
  // Pinch zoom stays available (no maximumScale).
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  // The browser chrome matches --bg in each theme.
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#05080a" },
    { media: "(prefers-color-scheme: light)", color: "#f3f6f7" },
  ],
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const [locale, cookieStore, auth] = await Promise.all([
    getLocale(),
    cookies(),
    getAuthContext().catch(() => null),
  ]);
  // Signed in: the profile is the source of truth (ELISE can change it from chat).
  // Signed out: the cookie keeps the last choice on this device.
  const stored = cookieStore.get(THEME_COOKIE)?.value;
  const theme = auth?.profile.theme ?? (isTheme(stored) ? stored : "system");
  const accent = auth?.profile.accent ?? "cyan";

  return (
    <html
      lang={locale}
      data-theme={theme}
      data-accent={accent}
      className={cn(
        sans.variable,
        display.variable,
        mono.variable,
        "h-full",
        theme === "dark" && "dark",
      )}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: SYSTEM_THEME_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: RESUME_SCRIPT }} />
      </head>
      <body className="min-h-full">
        <I18nProvider locale={locale} dateOrder={auth?.profile.dateOrder}>
          <ConfirmProvider>{children}</ConfirmProvider>
        </I18nProvider>
        {/* On phones: below the header and the notch, never over the top bar. */}
        <Toaster
          position="top-center"
          theme="system"
          richColors
          closeButton
          mobileOffset={{ top: "calc(env(safe-area-inset-top) + 64px)", left: 16, right: 16 }}
        />
      </body>
    </html>
  );
}
