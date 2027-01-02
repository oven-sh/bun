import { checkpoint, log } from "../system/common.js";
import { LOCALES, pick, ROUNDS, someOf, WIDTHS } from "./cases.js";

const ORDERS = {
  usage: ["sort", "search"],
  sensitivity: ["variant", "base", "accent", "case"],
  caseFirst: ["false", "lower", "upper"],
  numeric: [true, false],
  ignorePunctuation: [true, false],
};
const WORDS = "a,A,ä,a\u0308,ae,z,å,aa,a10,a2,a-b,a b,ab,I,ı,i,ñ,nz,ß,ss,あ,ア,中,文,\ud800,😀,".split(",");
const CODES = {
  language: ["en", "en-GB", "de-CH", "zh-Hant", "pt-br", "iw", "qqq", "fr-XY"],
  region: ["US", "gb", "419", "XY", "HK"],
  script: ["Latn", "Hans", "Qaaa"],
};
const NAMES = { style: WIDTHS, fallback: ["code", "none"], languageDisplay: ["dialect", "standard"] };

for (let n = 0; n < ROUNDS; n++) {
  const [locale, options, type] = [pick(LOCALES), someOf(ORDERS, 0.4), pick(Object.keys(CODES))];
  const collator = new Intl.Collator(locale, options);
  const names = new Intl.DisplayNames(locale, { type, ...someOf(NAMES, 0.5) });
  if (n === 20) checkpoint();
  const word = pick(WORDS);
  log(locale, options, WORDS.toSorted(collator.compare), collator instanceof Intl.Collator);
  log(word, WORDS.map(other => word.localeCompare(other, locale, options)).join());
  log(names.resolvedOptions(), ...CODES[type].map(code => names.of(code)));
  log(new Intl.ListFormat(locale).resolvedOptions(), new Intl.RelativeTimeFormat(locale).resolvedOptions());
}
for (const tag of ["en", "en-us", "zh-TW", "sr-Cyrl-RS", "es-419", "fil", "qqq"]) {
  const locale = new Intl.Locale(tag);
  const { language, script, region, baseName, calendar, hourCycle, numeric } = locale;
  log(language, script, region, baseName, calendar, hourCycle, numeric, `${locale.maximize()} ${locale.minimize()}`);
  log(new Intl.NumberFormat(locale).format(1234.5), (1234.5).toLocaleString([locale]));
}

for (const tag of ["en-us-u-kf-upper", "da-u-kf-lower", "de-u-kn", "en-u-kf-upper-kn-false", "sv-u-kn-true"])
  for (const options of [undefined, { numeric: true, caseFirst: "false" }])
    log(["a10", "a2", "A2", "b", "B", "ä"].sort((a, b) => a.localeCompare(b, tag, options)));
