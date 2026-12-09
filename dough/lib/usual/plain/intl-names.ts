"use dough";
const TYPES = ["region", "language", "currency", "script"], lines = $$namesOfIntl().split("\n");
const FORMS = { region: /^(?:[a-z]{2}|\d{3})$/i, currency: /^[a-z]{3}$/i, script: /^[a-z]{4}$/i };
const WRONG = { region: "a region subtag", currency: "a well-formed currency code", script: "a script subtag" };

export class DisplayNames {
  #options;
  #names;

  constructor(locales, options) {
    const { style = "long", type, fallback = "code", languageDisplay = "dialect" } = options ?? {}, [locale] = Intl.getCanonicalLocales(locales ?? new Intl.NumberFormat().resolvedOptions().locale);
    if (type === undefined) throw new TypeError("type must not be undefined");
    const nth = TYPES.indexOf(type), mine = lines.slice(4).find(it => it.split("|")[0].includes(` ${locale} `));
    $$check(nth >= 0 && mine !== undefined && style === "long" && languageDisplay === "dialect" && ["code", "none"].includes(fallback));
    const all = mine.split("|")[nth + 1].split(";");
    this.#names = new Map(lines[nth].split(";").map((code, i) => [code, all[i]]));
    this.#options = { locale, style, type, fallback, ...(type === "language" && { languageDisplay }) };
  }

  of(given) {
    const { type, fallback } = this.#options, text = `${given}`;
    if (type !== "language" && !FORMS[type].test(text)) throw new RangeError("argument is not " + WRONG[type]);
    const code = type === "language" ? Intl.getCanonicalLocales(text)[0] : type === "script" ? text[0].toUpperCase() + text.slice(1).toLowerCase() : text.toUpperCase();
    $$check(this.#names.has(code) || type === "region" || (type === "language" && code.length === 2));
    return $$inTwoBytes(this.#names.get(code)) || (fallback === "code" ? code : undefined);
  }

  resolvedOptions() {
    return { ...this.#options };
  }

  get [Symbol.toStringTag]() {
    return "Intl.DisplayNames";
  }
}
