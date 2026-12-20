// SPDX-License-Identifier: MIT
// How names are compared (chat-maps/website js/core/filters.js; tools/goblin-rs's
// themes.rs builds the name index's keys the same way). Apostrophes go without a
// space, so "McDonald's" reads as "mcdonalds". Accents go from Latin, Greek and
// Cyrillic letters ("Café" is "cafe"); in other scripts the marks are the letters'
// own, and stay: バス (bus) isn't ハス (lotus). Left decomposed (no NFC), and Korean's
// final consonants as the initial ones they are when the next syllable starts (a double
// one as two), so each step typed is the start of the whole: 서, 성, 서우, 서울 (website
// #580). In the middle of a syllable the keyboard shows a final consonant that the next
// vowel makes the next syllable's first.
const ACCENTED = /([\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])\p{M}+/gu;
const HANGUL_FINALS = ["ᄀ", "ᄁ", "ᄀᄉ", "ᄂ", "ᄂᄌ", "ᄂᄒ", "ᄃ", "ᄅ", "ᄅᄀ", "ᄅᄆ", "ᄅᄇ", "ᄅᄉ", "ᄅᄐ", "ᄅᄑ", "ᄅᄒ", "ᄆ", "ᄇ", "ᄇᄉ", "ᄉ", "ᄊ", "ᄋ", "ᄌ", "ᄎ", "ᄏ", "ᄐ", "ᄑ", "ᄒ"]; // U+11A8 to U+11C2
const finals = (s) => s.replace(/[\u11A8-\u11C2]/g, (c) => HANGUL_FINALS[c.charCodeAt(0) - 0x11a8]);
export const norm = (s) => ` ${finals(String(s).normalize("NFKD").replace(ACCENTED, "$1")).toLowerCase().replace(/['’`]/g, "").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim()} `;

/** The tags a place's names are in. */
export const NAME_KEYS = ["name", "alt_name", "loc_name", "short_name", "official_name"];
