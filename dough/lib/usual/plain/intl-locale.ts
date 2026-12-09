"use dough";
const TAG = /^([a-z]{2,3}|[a-z]{5,8})(?:-([a-z]{4}))?(?:-([a-z]{2}|\d{3}))?((?:-(?:[a-z\d]{5,8}|\d[a-z\d]{3}))*)((?:-[a-wyz\d](?:-[a-z\d]{2,8})+)*)(-x(?:-[a-z\d]{1,8})+)?$/;
const KEYS = { calendar: "ca", collation: "co", firstDayOfWeek: "fw", hourCycle: "hc", caseFirst: "kf", numeric: "kn", numberingSystem: "nu" };
const line = name => $$knownOfIntl().split("\n").find(it => it.startsWith(name + " ")).slice(name.length + 1), pairs = name => new Map(line(name).split(";").map(it => it.split("=")));
const joined = (...parts) => parts.filter(it => it !== undefined).join("-");

function read(tag, otherwise) {
  const found = TAG.exec(tag.toLowerCase());
  if (found === null || /[^\x00-\x7f]/.test(tag)) throw new RangeError(otherwise);
  const [, language, script, region, variants, more, own] = found, keys = new Map();
  $$check(variants === "" && own === undefined && (more === "" || /^-u(?:-[a-z\d][a-z](?:-[a-z\d]{3,8})*)+$/.test(more)));
  for (const [, key, value] of more.slice(2).matchAll(/-([a-z\d][a-z])((?:-[a-z\d]{3,8})*)(?=-|$)/g)) if (!keys.has(key)) keys.set(key, value === "-true" ? "" : value.slice(1));
  $$check([...keys].every(([key, value]) => Object.values(KEYS).includes(key) && !line("aliased").split(";").includes(value)));
  const now = pairs("languages").get(language) ?? language, place = pairs("regions").get(region?.toUpperCase()) ?? region?.toUpperCase();
  $$check(now !== "" && place !== "");
  return { language: now, script: script && script[0].toUpperCase() + script.slice(1), region: place, keys };
}

const baseOf = it => joined(it.language, it.script, it.region);
const textOf = it => baseOf(it) + (it.keys.size === 0 ? "" : "-u" + [...it.keys].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, value]) => `-${key}${value && "-" + value}`).join(""));

function most(it) {
  if (it.script && it.region) return it;
  const likely = pairs("likely"), [language, script, region] = (likely.get(baseOf(it)) ?? likely.get(it.language) ?? $$lacking()).split("-");
  $$check([it.script, it.region].every(part => part === undefined || line("parts").split(";").includes(part)));
  return { language, script: it.script ?? script, region: it.region ?? region, keys: it.keys };
}

export class Locale {
  #it;

  constructor(tag, options = {}) {
    if (typeof tag !== "string" && (typeof tag !== "object" || tag === null)) throw new TypeError("First argument to Intl.Locale must be a string or an object");
    let it = read(`${tag}`, "invalid language tag");
    for (const [name, form] of [["language", /^(?:[a-z]{2,3}|[a-z]{5,8})$/i], ["script", /^[a-z]{4}$/i], ["region", /^(?:[a-z]{2}|\d{3})$/i]]) {
      if (options[name] === undefined) continue;
      if (!form.test(`${options[name]}`)) throw new RangeError(`${name} is not a well-formed ${name} value`);
      it = read(textOf({ ...it, [name]: `${options[name]}` }));
    }
    for (const [name, key] of Object.entries(KEYS)) {
      if (options[name] === undefined) continue;
      const among = { hc: ["h11", "h12", "h23", "h24"], kf: ["upper", "lower", "false"] }[key], value = key === "kn" ? `${!!options[name]}` : `${options[name]}`;
      $$check(among === undefined ? /^[a-z\d]{3,8}$/.test(value) : among.includes(value));
      it.keys.set(key, value === "true" ? "" : value);
    }
    this.#it = read(textOf(it));
  }

  maximize() {
    return new Locale(textOf(most(this.#it)));
  }

  minimize() {
    const all = most(this.#it), { language, script, region, keys } = all;
    return new Locale(textOf([{ language, keys }, { language, region, keys }, { language, script, keys }, all].find(it => baseOf(most(it)) === baseOf(all))));
  }

  toString() {
    return textOf(this.#it);
  }

  getHourCycles() {
    return [this.hourCycle ?? new Intl.DateTimeFormat(this.baseName, { hour: "numeric" }).resolvedOptions().hourCycle];
  }

  getTextInfo() {
    return { direction: line("leftwards").split(";").includes(most(this.#it).script) ? "rtl" : "ltr" };
  }

  getWeekInfo() {
    $$check(this.#it.keys.size === 0 || !["fw", "ca"].some(key => this.#it.keys.has(key)));
    const [firstDay, ...weekend] = [...(pairs("weeks").get(this.region ?? most(this.#it).region) ?? "167")].map(Number);
    return { firstDay, weekend };
  }

  get baseName() {
    return baseOf(this.#it);
  }

  get numeric() {
    return this.#it.keys.get("kn") === "";
  }

  get variants() {
    return undefined;
  }

  get [Symbol.toStringTag]() {
    return "Intl.Locale";
  }

  static {
    const offer = (name, get) => Object.defineProperty(this.prototype, name, { get, configurable: true });
    for (const [name, key] of Object.entries(KEYS)) {
      if (key === "kn") continue;
      offer(name, function () {
        return this.#it.keys.get(key);
      });
    }
    for (const name of ["language", "script", "region"]) {
      offer(name, function () {
        return this.#it[name];
      });
    }
    for (const name of ["getCalendars", "getCollations", "getNumberingSystems", "getTimeZones"]) Object.defineProperty(this.prototype, name, { value: () => $$lacking(), writable: true, configurable: true });
  }

  [Symbol.for("nodejs.util.inspect.custom")]() {
    $$lacking();
  }
}

export function getCanonicalLocales(locales) {
  const all = new Set();
  for (const it of typeof locales === "string" || locales instanceof Locale ? [locales] : Array.from(locales ?? [])) {
    if (typeof it !== "string" && (typeof it !== "object" || it === null)) throw new TypeError("locale value must be a string or object");
    all.add(textOf(read(`${it}`, `invalid language tag: ${it}`)));
  }
  return [...all];
}

export function supportedLocalesOf(locales) {
  return getCanonicalLocales(locales).filter(it => {
    const [language] = it.split("-");
    $$check(!line("partly").split(";").includes(language));
    return line("supported").split(";").includes(language);
  });
}

export function supportedValuesOf(key) {
  if (!["calendar", "collation", "currency", "numberingSystem", "timeZone", "unit"].includes(key)) throw new RangeError("Unknown key for Intl.supportedValuesOf");
  return line(key).split(";");
}
