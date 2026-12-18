// SPDX-License-Identifier: AGPL-3.0-only
// How names are compared (chat-maps/website js/core/filters.js; tools/goblin-rs's
// themes.rs builds the name index's keys the same way). Apostrophes go without a
// space, so "McDonald's" reads as "mcdonalds". Accents go from Latin, Greek and
// Cyrillic letters ("Café" is "cafe"); in other scripts the marks are the letters'
// own, and stay: バス (bus) isn't ハス (lotus).
const ACCENTED = /([\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])\p{M}+/gu;
export const norm = (s) => ` ${String(s).normalize("NFKD").replace(ACCENTED, "$1").normalize("NFC").toLowerCase().replace(/['’`]/g, "").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim()} `;

/** The tags a place's names are in. */
export const NAME_KEYS = ["name", "alt_name", "loc_name", "short_name", "official_name"];
