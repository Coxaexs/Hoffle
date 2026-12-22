import type { PublicDiscoverServer } from "@/lib/discover";
import { LANDING_FUN_CSS } from "./landing-styles";
import type { LandingLang } from "./landing-copy";
import { DiscoverClient } from "./discover-client";
import { SiteShell } from "./site-chrome";

export const DISCOVER_PATH: Record<LandingLang, string> = {
  en: "/discover",
  tr: "/tr/discover",
};

export const DISCOVER_META: Record<LandingLang, { title: string; description: string }> = {
  en: {
    title: "Public servers on Hoffle",
    description:
      "Browse open communities, D&D campaigns, gaming hangouts, study groups, and dev teams on Hoffle.",
  },
  tr: {
    title: "Hoffle'daki açık sunucular",
    description:
      "Hoffle üzerindeki herkese açık toplulukları, D&D kampanyalarını, oyun gruplarını, çalışma odalarını ve geliştirici ekiplerini keşfet.",
  },
};

const HERO_COPY: Record<LandingLang, { title: string; lead: string }> = {
  en: {
    title: "Public servers on Hoffle",
    lead: "Servers whose owners chose to list them here. Join with one click, or read along in your browser first.",
  },
  tr: {
    title: "Hoffle'daki açık sunucular",
    lead: "Sahipleri burada listelenmeyi seçen sunucular. Tek tıkla katıl ya da önce tarayıcında oku.",
  },
};

export function DiscoverPage({
  lang = "en",
  initialServers = [],
  fetchOnMount = true,
}: {
  lang?: LandingLang;
  initialServers?: PublicDiscoverServer[];
  fetchOnMount?: boolean;
}) {
  const other: LandingLang = lang === "en" ? "tr" : "en";
  const hero = HERO_COPY[lang];

  return (
    <SiteShell lang={lang} alternate={{ href: DISCOVER_PATH[other], lang: other }} className="lp-fun">
      <style>{LANDING_FUN_CSS}</style>
      <main lang={lang} className="px-4 py-12 sm:px-6 sm:py-16">
        <div className="mx-auto max-w-6xl">
          <div className="mb-10 max-w-2xl">
            <h1 className="fx-display fx-h2">
              {hero.title}
            </h1>
            <p className="mt-4 text-base leading-relaxed text-(--ink-2) sm:text-lg">
              {hero.lead}
            </p>
          </div>

          <DiscoverClient
            lang={lang}
            initialServers={initialServers}
            fetchOnMount={fetchOnMount}
          />
        </div>
      </main>
    </SiteShell>
  );
}
