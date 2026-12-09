// What has been learnt from ICU has to look like what ICU says itself
const numbers = [0, -0, 1, -1.5, 999.9995, 1234.5, 1e6, 12345678.9, 1e21, 0.00049, NaN, -Infinity, 10n ** 30n, "1e-400"];
for (const locale of ["en", "de", "ar-EG", "hi", "es", "fr-CH"]) {
  for (const options of [{}, { style: "percent" }, { style: "currency", currency: "EUR" }, { notation: "compact" }, { maximumSignificantDigits: 4, roundingPriority: "morePrecision" }]) {
    const it = new Intl.NumberFormat(locale, options);
    console.log(locale, [...numbers, ...numbers].map(n => (it.format(n) === it.formatToParts(n).map(part => part.value).join("") ? it.format(n) : "DIFFERS")).join(" "));
  }
}
for (const [locale, timeZone] of [["en-US", "America/New_York"], ["ja", "Asia/Tokyo"], ["ru", "Europe/Dublin"], ["fa", "Australia/Lord_Howe"], ["th", "+05:30"]]) {
  for (const options of [{}, { dateStyle: "full", timeStyle: "full" }, { weekday: "short", hour: "numeric", dayPeriod: "long", timeZoneName: "shortGeneric" }]) {
    const it = new Intl.DateTimeFormat(locale, { ...options, timeZone }), times = Array.from({ length: 30 }, (_, i) => 1.7e12 + i * i * 4.1e7);
    console.log(times.map(t => (it.format(t) === it.formatToParts(t).map(part => part.value).join("") ? it.format(t) : "DIFFERS")).join("|"), it.formatRange(times[1], times[9]));
  }
}
const words = "a A á ä aa å ch c h cz ll l z æ ø ß ss ı i İ I a1 a10 a2 a٣ a-b ab й и ё е เก กา 가 각 中 阿 á 😀".split(" ");
for (const locale of ["en", "sv", "da", "cs", "tr", "de-u-co-phonebk", "th", "zh", "fr-CA"]) {
  for (const options of [{}, { numeric: true }, { sensitivity: "base" }, { ignorePunctuation: true, caseFirst: "upper" }]) console.log(locale, words.toSorted(new Intl.Collator(locale, options).compare).join(" "));
}
for (const granularity of ["grapheme", "word", "sentence"]) console.log([...new Intl.Segmenter("en", { granularity }).segment("It's 3.5. 👨‍👩‍👧 สวัสดีครับ 日本語です。")].map(part => part.segment).join("|"));
console.log([0, 1, 2, 3, 5, 11, 100, 1.5].map(n => new Intl.PluralRules("ar").select(n) + new Intl.PluralRules("en", { type: "ordinal" }).select(n)).join());
console.log(new Intl.RelativeTimeFormat("de", { numeric: "auto" }).format(-2, "day"), new Intl.ListFormat("es").format(["a", "i"]), new Intl.DisplayNames("fr", { type: "language" }).of("de-CH"));
console.log(new Intl.DurationFormat("en", { style: "digital" }).format({ hours: 1, seconds: 2, milliseconds: 30 }), String(new Intl.Locale("sr-ME").maximize()), "iI".toLocaleUpperCase("tr"));
for (const zone of ["Asia/Calcutta", "Nowhere/At_All", "EST5EDT", "Pacific/Apia", ""]) {
  process.env.TZ = zone;
  if (zone !== "") console.log(String(new Date(1.72e12)), new Date(2011, 11, 30, 12).getTime(), new Date(-4e12).getTimezoneOffset(), new Date(0).toLocaleString("de"), Temporal.Now.timeZoneId());
}
for (const tag of ["en-Latn-US-u-ca-gregory-kn", "de", "en-Latn-US-u-ca-gregory-kn", "sr-ME", "de"]) {
  const it = new Intl.Locale(tag), calendars = it.getCalendars();
  calendars.push("mine");
  console.log(it.baseName, it.calendar, it.numeric, it.script, it.getCalendars(), String(it.maximize().minimize()), new Intl.Locale(it, { region: "AT" }).region, it.region, it.maximize() === it.maximize());
}
console.log(Intl.supportedValuesOf("unit").pop(), Intl.supportedValuesOf("unit").length, Array.from({ length: 12 }, (_, i) => (i * 1234.5678).toLocaleString()).join(" "));
console.log([{ hour: "numeric" }, { hour: "numeric", dayPeriod: "short" }, { hour: "numeric" }].map(options => new Intl.DateTimeFormat("en", options).resolvedOptions().dayPeriod));
