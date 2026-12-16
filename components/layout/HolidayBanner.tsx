"use client";

import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n/client";

// The Christmas notice at the very top of every page: orders are taken over
// the holidays, production starts in the new year.
//
// It sits above the sticky header and scrolls away with the page, so on a
// phone it never covers the screen — one or two short lines, then the site.
// It can be closed (remembered in this browser), and it takes itself down
// once the break is over (SHOW_UNTIL).

/** The end of the break — the banner is gone after this, Bratislava time. */
const SHOW_UNTIL = Date.parse("2027-01-04T23:59:59+01:00");
const DISMISS_KEY = "rozsvietto.holiday-banner.2026";

export default function HolidayBanner() {
  const t = useT();
  const [hidden, setHidden] = useState(() => Date.now() > SHOW_UNTIL);

  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage exists only after mount
      if (localStorage.getItem(DISMISS_KEY) === "1") setHidden(true);
    } catch {
      // Storage blocked — the banner simply shows.
    }
  }, []);

  if (hidden) return null;

  function close() {
    setHidden(true);
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Not remembered — it closes for this page view.
    }
  }

  return (
    <div
      role="region"
      aria-label={t("Vianočné oznámenie")}
      className="holiday-banner relative overflow-hidden text-white"
      style={{ background: "linear-gradient(100deg, #7a0f17 0%, #a3121f 45%, #0f5132 100%)" }}
    >
      {/* Snow — a few flakes drifting down; still for anyone who asked for less motion. */}
      <div className="holiday-snow pointer-events-none absolute inset-0" aria-hidden="true">
        {Array.from({ length: 14 }, (_, i) => (
          <span
            key={i}
            style={{
              left: `${(i * 7.3 + 3) % 100}%`,
              animationDelay: `${(i * 0.73) % 6}s`,
              animationDuration: `${6 + (i % 5)}s`,
              fontSize: `${8 + (i % 3) * 3}px`,
            }}
          >
            ❄
          </span>
        ))}
      </div>

      <div className="relative mx-auto flex max-w-7xl items-center gap-3 px-4 py-2 sm:px-6 sm:py-2.5">
        <span className="shrink-0 text-lg leading-none sm:text-xl" aria-hidden="true">🎄</span>
        <p className="min-w-0 flex-1 text-center text-[12px] leading-4 sm:text-[14px] sm:leading-5">
          {/* Phones get the short version, so it stays one or two lines. */}
          <span className="sm:hidden">
            <strong className="font-extrabold" style={{ color: "#FFD36B" }}>{t("21. 12. – 4. 1.")}</strong>{" "}
            {t("objednávky prijímame, výroba začne v novom roku. Ďakujeme za pochopenie!")}
          </span>
          <span className="hidden sm:inline">
            {t("Od")}{" "}
            <strong className="font-extrabold" style={{ color: "#FFD36B" }}>{t("21. 12. 2026 do 4. 1. 2027")}</strong>{" "}
            {t("objednávky prijímame, ich výroba sa však začne až v novom roku. Ďakujeme za pochopenie a prajeme krásne sviatky!")}
          </span>
        </p>
        <span className="hidden shrink-0 text-xl leading-none sm:inline" aria-hidden="true">🎁</span>
        <button
          type="button"
          onClick={close}
          aria-label={t("Zavrieť oznámenie")}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition hover:bg-white/15"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>
    </div>
  );
}
