// Cases that are picked at random, and the same on each run. SEED and ROUNDS make others.

let seed = +(process.env.SEED ?? 1);
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;

export const ROUNDS = +(process.env.ROUNDS ?? 150);
export const pick = list => list[Math.floor(random() * list.length)];
/** Each key is there with that probability, with one of its values. */
export const someOf = (table, probability) =>
  Object.fromEntries(
    Object.entries(table).flatMap(([key, list]) => (random() < probability ? [[key, pick(list)]] : [])),
  );

// prettier-ignore
export const LOCALES = [undefined, "en", "en-US", "en-GB", "EN-in", "de", "de-CH", "fr-FR", "ja", "zh-Hant-TW", "zh-CN", "ar-EG", "hi", "ru", "pl", "cy",
  "th", "fa", "sv-SE", "tr", "es-419", "pt-BR", "ko", "da", "iw", "xx", "de-XX", [], ["xx", "fr", "de"], ["en-AU"]];
export const WIDTHS = ["long", "short", "narrow"];
