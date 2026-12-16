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

  // Snowflakes: where they fall from, how big, and when.
  const flakes: Array<[number, number, number, number]> = [
    [4, 10, 0, 9], [13, 7, 3.5, 11], [24, 9, 1.2, 10], [37, 6, 5, 12], [49, 8, 2.3, 9.5],
    [61, 10, 6.1, 11.5], [72, 7, 0.8, 10.5], [83, 9, 4.2, 9], [94, 6, 2.9, 12.5],
  ];

  return (
    <div
      role="region"
      aria-label={t("Oznam o sviatkoch")}
      className="holiday-banner relative overflow-hidden bg-gradient-to-r from-[#0b3b2b] via-[#14532d] to-[#7f1d1d] text-white"
    >
      {/* Snow — still for anyone who asked for less motion (globals.css). */}
      <div aria-hidden="true" className="holiday-snow pointer-events-none absolute inset-0">
        {flakes.map(([left, size, delay, duration]) => (
          <span
            key={left}
            className="select-none text-white/70"
            style={{ left: `${left}%`, fontSize: `${size}px`, animationDelay: `${delay}s`, animationDuration: `${duration}s` }}
          >
            ❄
          </span>
        ))}
      </div>

      <div className="relative mx-auto flex max-w-6xl items-center gap-3 px-4 py-2 sm:px-6 sm:py-2.5">
        {/* A little tree: star, branches, trunk, baubles. */}
        <svg viewBox="0 0 32 36" className="h-7 w-7 shrink-0 sm:h-8 sm:w-8" aria-hidden="true">
          <path d="M16 2l2.1 4.3 4.7.7-3.4 3.3.8 4.7L16 12.8l-4.2 2.2.8-4.7L9.2 7l4.7-.7z" fill="#FFD166" />
          <path d="M16 9 7 21h4l-6 8h22l-6-8h4z" fill="#22c55e" />
          <path d="M16 9 7 21h4l-6 8h22l-6-8h4z" fill="url(#holiday-tree-shade)" opacity=".35" />
          <rect x="13.5" y="29" width="5" height="5" rx="1" fill="#92400e" />
          <circle cx="12" cy="24" r="1.4" fill="#ef4444" />
          <circle cx="20" cy="22" r="1.4" fill="#FFD166" />
          <circle cx="17" cy="26.5" r="1.4" fill="#60a5fa" />
          <circle cx="14.5" cy="18.5" r="1.2" fill="#fff" />
          <defs>
            <linearGradient id="holiday-tree-shade" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#fff" />
              <stop offset="1" stopColor="#000" />
            </linearGradient>
          </defs>
        </svg>
        <p className="min-w-0 flex-1 text-[12px] leading-snug sm:text-sm">
          <span className="font-extrabold text-[#FFD166]">{t("Od 21. 12. 2026 do 4. 1. 2027")}</span>{" "}
          {t("objednávky prijímame, ich výroba však začne až v novom roku.")}{" "}
          <span className="text-white/80">{t("Ďakujeme za pochopenie a prajeme krásne sviatky!")}</span>
        </p>
        <button
          type="button"
          onClick={close}
          aria-label={t("Zavrieť")}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white/80 transition hover:bg-white/15 hover:text-white"
        >
          <svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <line x1="1" y1="1" x2="13" y2="13" />
            <line x1="13" y1="1" x2="1" y2="13" />
          </svg>
        </button>
      </div>
    </div>
  );
}
