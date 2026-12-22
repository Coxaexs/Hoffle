import type { LandingLang } from "./landing-copy";
import { LANDING_FUN_CSS } from "./landing-styles";
import { APP_URL, REPO, SITE, SiteShell } from "./site-chrome";

/**
 * hoffle.online/dnd (and /tr/dnd): what a D&D night on Hoffle looks like,
 * told with real screenshots from the user guide, in the main landing's look.
 */

export const DND_LANDING_PATH: Record<LandingLang, string> = {
  en: "/dnd",
  tr: "/tr/dnd",
};

export const DND_LANDING_META: Record<LandingLang, { title: string; description: string }> = {
  en: {
    title: "D&D in your voice call: battle map, sheets and dice | Hoffle",
    description:
      "Play D&D 5e in the voice call you're already in: a battle map with fog, character sheets, dice in chat, hidden GM rolls, a 3D table and the 2014 and 2024 SRD. Free and open source.",
  },
  tr: {
    title: "Sesli aramanda D&D: savaş haritası, karakter kağıdı ve zarlar | Hoffle",
    description:
      "D&D 5e'yi zaten içinde olduğun sesli aramada oyna: sisli savaş haritası, karakter kağıtları, sohbette zarlar, gizli GM zarları, 3B masa ve 2014 ile 2024 SRD. Ücretsiz ve açık kaynak.",
  },
};

type Moment = { id: string; image: string; alt: string; title: string; body: string };

const IMG = "/help-media/img/";

const COPY: Record<
  LandingLang,
  {
    title: string;
    body: string;
    open: string;
    selfHost: string;
    heroAlt: string;
    moments: Moment[];
    gmTitle: string;
    gm: string[];
    compareTitle: string;
    compareCaption: string;
    colOthers: string;
    rows: Array<[string, string, string]>;
    faqTitle: string;
    faqs: Array<{ q: string; a: string }>;
    closingTitle: string;
    closingBody: string;
    source: string;
  }
> = {
  en: {
    title: "The D&D table is in the voice call.",
    body: "My friends play D&D on Hoffle, so it grew the things we kept opening other tabs for: a battle map with fog, character sheets, dice that land in chat and the 5e rules to look things up. They're all in the call you're already in, and they're free.",
    open: "Open Hoffle",
    selfHost: "Run it yourself",
    heroAlt: "Players around a candlelit 3D table in a Hoffle voice call, with dice and a map on the table",
    moments: [
      {
        id: "map",
        image: "dnd-savas-haritasi.webp",
        alt: "The battle map: a dungeon under fog, initiative order on the right",
        title: "The battle map",
        body: "Draw rooms or import a map, cover it with fog and reveal it as the party walks in. Spell templates show what a fireball covers, the ruler measures in feet, and initiative runs down the side. Monsters you haven't revealed stay off the players' screens, and players see \"Bloodied\" instead of a monster's exact HP.",
      },
      {
        id: "sheet",
        image: "dnd-karakter-sayfasi.webp",
        alt: "A character sheet with hit points, armor class and ability scores",
        title: "Your character",
        body: "Sheets keep HP, spell slots and death saves. A short rest spends Hit Dice and a long rest refills the rest. Type /ic and your messages show your character's name and portrait.",
      },
      {
        id: "dice",
        image: "zar-sonuc.webp",
        alt: "Dice roll cards in a Hoffle chat channel, each with a Roll again button",
        title: "Rolling",
        body: "Rolls land in chat where everyone sees them. The GM applies damage straight from the roll card (full, half, double or heal), and a hit on a concentrating caster asks for the save. A /blindroll goes only to the GM, who can reveal it later.",
      },
      {
        id: "table",
        image: "oda-masa.webp",
        alt: "The 3D tabletop room with a map on a round table and a dice tray",
        title: "The 3D table",
        body: "Switch the voice call to the tabletop room and pull up a chair. The map lies on the table, dice are thrown with real physics, and pawns come out of the cabinet by the wall.",
      },
      {
        id: "rules",
        image: "dnd-compendium.webp",
        alt: "The compendium showing the Fireball spell",
        title: "The rules",
        body: "The 2014 and 2024 5e SRD is built in. /spell, /monster, /item and /feat bring the entry up in chat, and each server can add its own homebrew.",
      },
    ],
    gmTitle: "For the GM",
    gm: [
      "Pick one Game Master role in Server Settings. Whoever has it gets the map controls, the hidden rolls and the GM seat at the 3D table.",
      "After the fight, the party stash splits the gold down to the copper and keeps track of shared items and quests.",
    ],
    compareTitle: "Instead of Discord plus a paid VTT",
    compareCaption: "Running D&D on Discord with a paid virtual tabletop, next to Hoffle",
    colOthers: "Discord + a VTT",
    rows: [
      ["Cost", "Nitro for sharp screen share, plus a VTT subscription", "Free"],
      ["Looking up rules", "A bot or another website", "Built in: the 2014 and 2024 SRD"],
      ["Hidden rolls", "DMs or a private channel", "/blindroll, which only the GM sees"],
      ["Your campaign", "On their servers", "Open source; you can run it on your own computer"],
    ],
    faqTitle: "Questions",
    faqs: [
      {
        q: "2014 or 2024 rules?",
        a: "Both. Each server picks one in Server Settings → Integrations, and you can still look up entries from the other.",
      },
      {
        q: "Who gets the GM controls?",
        a: "The server owner, admins and channel managers, plus anyone with the role you pick as Game Master Role in Server Settings.",
      },
      {
        q: "Can we use our own homebrew?",
        a: "Yes. Each server can add its own spells, monsters and items for its campaign.",
      },
    ],
    closingTitle: "Bring your party.",
    closingBody: "Make a server, send the invite link, and the map and dice are there the first time you open a voice call.",
    source: "Source on GitHub",
  },
  tr: {
    title: "D&D masası sesli aramanın içinde.",
    body: "Arkadaşlarım D&D'yi Hoffle'da oynuyor, o yüzden Hoffle başka sekmelerde açtığımız her şeyi içine aldı: sisli savaş haritası, karakter kağıtları, sohbete düşen zarlar ve kurallara bakmak için 5e el kitabı. Hepsi zaten içinde olduğun aramada ve hepsi ücretsiz.",
    open: "Hoffle'ı aç",
    selfHost: "Kendin çalıştır",
    heroAlt: "Hoffle sesli aramasında, üzerinde zarlar ve harita olan mum ışıklı 3B masanın etrafındaki oyuncular",
    moments: [
      {
        id: "map",
        image: "dnd-savas-haritasi.webp",
        alt: "Savaş haritası: sis altında bir zindan, sağda inisiyatif sırası",
        title: "Savaş haritası",
        body: "Odaları çiz ya da hazır bir harita yükle, üstünü sisle kapat ve parti içeri girdikçe aç. Büyü şablonları bir ateş topunun nereyi kapladığını gösterir, cetvel fit cinsinden ölçer, inisiyatif yanda akar. Açmadığın canavarlar oyuncuların ekranında görünmez, oyuncular da canavarın tam canı yerine \"Yaralı\" görür.",
      },
      {
        id: "sheet",
        image: "dnd-karakter-sayfasi.webp",
        alt: "Can puanı, zırh sınıfı ve yetenek puanlarıyla bir karakter kağıdı",
        title: "Karakterin",
        body: "Kağıt canını, büyü yuvalarını ve ölüm kurtarmalarını tutar. Kısa dinlenme Can Zarı harcar, uzun dinlenme gerisini doldurur. /ic yazınca mesajların karakterinin adı ve portresiyle görünür.",
      },
      {
        id: "dice",
        image: "zar-sonuc.webp",
        alt: "Hoffle sohbet kanalında, her birinde Tekrar at düğmesi olan zar kartları",
        title: "Zar atmak",
        body: "Zarlar herkesin gördüğü sohbete düşer. GM hasarı doğrudan zar kartından uygular (tam, yarım, iki kat ya da iyileştirme), konsantre olan bir büyücü vurulunca kurtarma zarı istenir. /blindroll yalnızca GM'e gider, GM sonra masaya açabilir.",
      },
      {
        id: "table",
        image: "oda-masa.webp",
        alt: "Yuvarlak masada harita ve zar tepsisi olan 3B masa odası",
        title: "3B masa",
        body: "Sesli aramayı masa odasına çevir ve bir sandalye çek. Harita masada durur, zarlar gerçek fizikle atılır, piyonlar duvardaki dolaptan çıkar.",
      },
      {
        id: "rules",
        image: "dnd-compendium.webp",
        alt: "Ateş Topu büyüsünü gösteren el kitabı",
        title: "Kurallar",
        body: "2014 ve 2024 5e SRD içinde gelir. /spell, /monster, /item ve /feat kaydı sohbete getirir, her sunucu kendi homebrew'unu da ekleyebilir.",
      },
    ],
    gmTitle: "GM için",
    gm: [
      "Sunucu Ayarlarından tek bir Oyun Yöneticisi rolü seç. O role sahip olan harita kontrollerini, gizli zarları ve 3B masadaki GM koltuğunu alır.",
      "Savaştan sonra parti hazinesi altını bakırına kadar böler, ortak eşyaları ve görevleri takip eder.",
    ],
    compareTitle: "Discord artı ücretli bir VTT yerine",
    compareCaption: "D&D'yi Discord ve ücretli bir sanal masayla oynamak, Hoffle'ın yanında",
    colOthers: "Discord + bir VTT",
    rows: [
      ["Ücret", "Net ekran paylaşımı için Nitro, artı VTT aboneliği", "Ücretsiz"],
      ["Kurallara bakmak", "Bir bot ya da başka bir site", "İçinde: 2014 ve 2024 SRD"],
      ["Gizli zarlar", "Özel mesaj ya da gizli bir kanal", "Yalnızca GM'in gördüğü /blindroll"],
      ["Kampanyan", "Onların sunucularında", "Açık kaynak; kendi bilgisayarında çalıştırabilirsin"],
    ],
    faqTitle: "Sorular",
    faqs: [
      {
        q: "2014 mü, 2024 mü?",
        a: "İkisi de. Her sunucu Sunucu Ayarları → Entegrasyonlar'dan birini seçer, diğerinden de yine kayıt arayabilirsin.",
      },
      {
        q: "GM kontrollerini kim alır?",
        a: "Sunucu sahibi, yöneticiler ve kanal yetkilileri, bir de Sunucu Ayarlarında Oyun Yöneticisi Rolü olarak seçtiğin role sahip herkes.",
      },
      {
        q: "Kendi homebrew'umuzu kullanabilir miyiz?",
        a: "Evet. Her sunucu kendi kampanyası için büyü, canavar ve eşya ekleyebilir.",
      },
    ],
    closingTitle: "Partini getir.",
    closingBody: "Bir sunucu aç, davet linkini gönder; ilk sesli aramayı açtığında harita ve zarlar orada.",
    source: "GitHub'da kaynak kod",
  },
};

function dndJsonLd(lang: LandingLang, c: (typeof COPY)[LandingLang]) {
  const url = `${SITE}${DND_LANDING_PATH[lang]}`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        name: "Hoffle",
        url,
        applicationCategory: "GameApplication",
        operatingSystem: "Web, Windows, macOS, Linux",
        isAccessibleForFree: true,
        license: "https://www.gnu.org/licenses/agpl-3.0.html",
        sameAs: [REPO],
      },
      {
        "@type": "FAQPage",
        mainEntity: c.faqs.map((f) => ({
          "@type": "Question",
          name: f.q,
          acceptedAnswer: { "@type": "Answer", text: f.a },
        })),
      },
    ],
  };
}

const DND_CSS = `
.dnd-moment { display: grid; gap: 28px; align-items: center; }
@media (min-width: 900px) {
  .dnd-moment { grid-template-columns: 7fr 5fr; gap: 56px; }
  .dnd-moment:nth-child(even) .fx-polaroid { order: 2; }
}
.dnd-moment + .dnd-moment { margin-top: 72px; }
.dnd-moment .fx-polaroid:hover { scale: 1; }
.dnd-compare { width: 100%; border-collapse: collapse; text-align: left; font-size: 15px; }
.dnd-compare th, .dnd-compare td { padding: 14px 16px 14px 0; vertical-align: top; border-bottom: 1px solid var(--line); }
.dnd-compare thead th { font-size: 13px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }
.dnd-compare tbody th { font-weight: 800; }
.dnd-compare td:last-child { font-weight: 700; }
`;

export function DndLandingPage({ lang = "en" }: { lang?: LandingLang }) {
  const other: LandingLang = lang === "en" ? "tr" : "en";
  const c = COPY[lang];

  return (
    <SiteShell lang={lang} alternate={{ href: DND_LANDING_PATH[other], lang: other }} className="lp-fun">
      <style>{LANDING_FUN_CSS}</style>
      <style>{DND_CSS}</style>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(dndJsonLd(lang, c)) }} />

      <main lang={lang}>
        <section className="fx-waffle px-4 pb-16 pt-12 sm:px-6 sm:pt-16">
          <div className="mx-auto grid max-w-6xl items-center gap-12 lg:grid-cols-[1fr_1fr]">
            <div>
              <h1 className="fx-display fx-h1">{c.title}</h1>
              <p className="mt-7 max-w-[56ch] text-lg leading-relaxed text-(--ink-2)">{c.body}</p>
              <div className="mt-8 flex flex-wrap gap-4">
                <a href={APP_URL} className="fx-key">{c.open} →</a>
                <a href="/docs/self-hosting" className="fx-key fx-key-ghost">{c.selfHost}</a>
              </div>
            </div>
            <figure className="fx-polaroid">
              <img
                src={`${IMG}oda-masa.webp`}
                alt={c.heroAlt}
                width={1280}
                height={800}
                decoding="async"
                className="block aspect-[16/10] w-full object-cover"
              />
            </figure>
          </div>
        </section>

        <section className="border-y-2 border-(--edge) bg-(--paper-2) px-4 py-20 sm:px-6 sm:py-24">
          <div className="mx-auto max-w-6xl">
            {c.moments
              .filter((m) => m.id !== "table")
              .map((m) => (
                <div key={m.id} className="dnd-moment">
                  <figure className="fx-polaroid">
                    <img
                      src={`${IMG}${m.image}`}
                      alt={m.alt}
                      width={1280}
                      height={800}
                      loading="lazy"
                      decoding="async"
                      className="block aspect-[16/10] w-full object-cover object-left-top"
                    />
                  </figure>
                  <div>
                    <h2 className="fx-display fx-h3">{m.title}</h2>
                    <p className="mt-4 max-w-[52ch] text-[17px] leading-relaxed text-(--ink-2)">{m.body}</p>
                  </div>
                </div>
              ))}
          </div>
        </section>

        <section className="px-4 py-20 sm:px-6 sm:py-24">
          <div className="mx-auto grid max-w-6xl gap-16 lg:grid-cols-2">
            <div>
              <h2 className="fx-display fx-h3">{c.moments.find((m) => m.id === "table")!.title}</h2>
              <p className="mt-4 max-w-[52ch] text-[17px] leading-relaxed text-(--ink-2)">
                {c.moments.find((m) => m.id === "table")!.body}
              </p>
              <h2 className="fx-display fx-h3 mt-14">{c.gmTitle}</h2>
              {c.gm.map((line) => (
                <p key={line} className="mt-4 max-w-[52ch] text-[17px] leading-relaxed text-(--ink-2)">{line}</p>
              ))}
            </div>
            <div>
              <h2 className="fx-display fx-h3">{c.compareTitle}</h2>
              <div className="mt-6 overflow-x-auto">
                <table className="dnd-compare">
                  <caption className="sr-only">{c.compareCaption}</caption>
                  <thead>
                    <tr>
                      <th scope="col"><span className="sr-only">{c.compareCaption}</span></th>
                      <th scope="col">{c.colOthers}</th>
                      <th scope="col">Hoffle</th>
                    </tr>
                  </thead>
                  <tbody>
                    {c.rows.map(([label, others, hoffle]) => (
                      <tr key={label}>
                        <th scope="row">{label}</th>
                        <td className="text-(--ink-2)">{others}</td>
                        <td>{hoffle}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>

        <section className="border-t-2 border-(--edge) bg-(--paper-2) px-4 py-20 sm:px-6 sm:py-24">
          <div className="mx-auto grid max-w-6xl gap-10 lg:grid-cols-[1fr_2fr]">
            <h2 className="fx-display fx-h2">{c.faqTitle}</h2>
            <div className="fx-faq">
              {c.faqs.map((faq, i) => (
                <details key={faq.q} open={i === 0}>
                  <summary>{faq.q}</summary>
                  <p className="max-w-[62ch] pb-5 leading-relaxed text-(--ink-2)">{faq.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="border-t-2 border-(--edge) px-4 py-20 sm:px-6">
          <div className="mx-auto flex max-w-6xl flex-col gap-6 md:flex-row md:items-end md:justify-between">
            <div>
              <h2 className="fx-display fx-h2">{c.closingTitle}</h2>
              <p className="mt-4 max-w-xl text-lg leading-relaxed text-(--ink-2)">{c.closingBody}</p>
            </div>
            <div className="flex flex-wrap gap-4">
              <a href={APP_URL} className="fx-key">{c.open} →</a>
              <a href={REPO} className="fx-key fx-key-ghost">{c.source}</a>
            </div>
          </div>
        </section>
      </main>
    </SiteShell>
  );
}
