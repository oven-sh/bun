"use dough";
const UNITS = "year month week day hour minute second millisecond microsecond nanosecond".split(" "), HOUR = 4, SECOND = 6, WORDS = ["long", "short", "narrow"];
const isNumeric = style => style === "numeric" || style === "2-digit";

function chosen(options, name, among, otherwise, complaint) {
  const value = options[name] === undefined ? otherwise : `${options[name]}`;
  if (value !== undefined && !among.includes(value)) throw new RangeError(complaint);
  return value;
}

function countsIn(duration) {
  $$check(typeof duration !== "string");
  if (typeof duration !== "object" || duration === null) throw new TypeError("Intl.DurationFormat.prototype.format argument needs to be an object or a string");
  const given = new Map(UNITS.map(unit => unit + "s").sort().map(name => [name, duration[name]]));
  if ([...given.values()].every(it => it === undefined)) throw new TypeError("Object must contain at least one Temporal.Duration property");
  const counts = UNITS.map(unit => (given.get(unit + "s") === undefined ? 0 : +given.get(unit + "s")));
  if (!counts.every(Number.isInteger)) throw new RangeError("Temporal.Duration properties must be integers");
  const time = BigInt(counts[3]) * 86400000000000n + BigInt(counts[HOUR]) * 3600000000000n + BigInt(counts[5]) * 60000000000n + nanosecondsFrom(counts, SECOND), most = 2n ** 53n * 1000000000n;
  const isMixed = counts.some(it => it < 0) && counts.some(it => it > 0);
  if (isMixed || counts.slice(0, 3).some(it => Math.abs(it) >= 2 ** 32) || time >= most || time <= -most) throw new RangeError("Temporal.Duration properties must be finite and of consistent sign");
  return counts;
}

function nanosecondsFrom(counts, first) {
  return counts.slice(first).reduce((sum, count, i) => sum + BigInt(count) * 1000n ** BigInt(UNITS.length - 1 - first - i), 0n);
}

export class DurationFormat {
  #locale;
  #digits;
  #style;
  #styles = [];
  #displays = [];
  #fraction;

  constructor(locales, options = {}) {
    if (typeof options !== "object" || options === null) throw new TypeError("options argument is not an object or undefined");
    chosen(options, "localeMatcher", ["lookup", "best fit"], undefined, 'localeMatcher must be either "lookup" or "best fit"');
    ({ locale: this.#locale, numberingSystem: this.#digits } = new Intl.NumberFormat(locales, { numberingSystem: options.numberingSystem }).resolvedOptions());
    this.#style = chosen(options, "style", [...WORDS, "digital"], "short", 'style must be either "long", "short", "narrow", or "digital"');
    for (const [i, unit] of UNITS.entries()) {
      const before = this.#styles.at(-1), isBelow = i > SECOND, follows = isNumeric(before), isDigital = this.#style === "digital";
      const among = i < HOUR ? WORDS : isBelow ? [...WORDS, "numeric"] : [...WORDS, "numeric", "2-digit"], end = i < HOUR ? ', or "narrow"' : isBelow ? ', "narrow", or "numeric"' : ', "narrow" or "numeric", or "2-digit"';
      const given = chosen(options, unit + "s", among, undefined, 'style must be either "long", "short"' + end), style = given ?? (follows || (isDigital && i >= HOUR) ? "numeric" : isDigital ? "short" : this.#style);
      const isShown = given !== undefined || (!isBelow && (isDigital ? i >= HOUR : follows));
      this.#displays.push(chosen(options, unit + "sDisplay", ["auto", "always"], isShown ? "always" : "auto", 'display name must be either "auto" or "always"'));
      if (follows && !isNumeric(style)) throw new RangeError("style option is inconsistent");
      this.#styles.push(follows && !isBelow ? "2-digit" : style);
    }
    const fraction = options.fractionalDigits === undefined ? undefined : +options.fractionalDigits;
    if (fraction !== undefined && !(fraction >= 0 && fraction <= 9)) throw new RangeError("fractionalDigits is out of range");
    this.#fraction = fraction === undefined ? undefined : Math.floor(fraction);
  }

  /** What is put together, each in its parts */
  #pieces(duration) {
    const counts = countsIn(duration), pieces = [], between = { type: "literal", value: /^(da|fi|id)\b/.test(this.#locale) ? "." : ":" };
    let sign = counts.some(it => it < 0) ? "-" : "";
    const takesRest = i => i >= SECOND && i + 1 < UNITS.length && this.#styles[i + 1] === "numeric";
    const isWanted = i => this.#displays[i] === "always" || counts.slice(i, takesRest(i) ? UNITS.length : i + 1).some(it => it !== 0);
    const parts = (i, options) => {
      const places = takesRest(i) ? (UNITS.length - 1 - i) * 3 : 0, all = `${places === 0 ? BigInt(counts[i]) : nanosecondsFrom(counts, i)}`.replace("-", "").padStart(places + 1, "0");
      const more = places === 0 ? {} : { minimumFractionDigits: this.#fraction ?? 0, maximumFractionDigits: this.#fraction ?? 9, roundingMode: "trunc" };
      const text = sign + (places === 0 ? all : all.slice(0, -places) + "." + all.slice(-places));
      sign = "";
      return new Intl.NumberFormat(this.#locale, { numberingSystem: this.#digits, ...options, ...more }).formatToParts(text).map(it => ({ ...it, unit: UNITS[i] }));
    };
    for (let i = 0; i < UNITS.length; i++) {
      if (i <= SECOND && isNumeric(this.#styles[i])) {
        const clock = [HOUR, HOUR + 1, SECOND].filter(at => at >= i && (isWanted(at) || (at === HOUR + 1 && i === HOUR && isWanted(HOUR) && isWanted(SECOND))));
        if (clock.length > 0) pieces.push(clock.flatMap((at, nth) => [...(nth > 0 ? [{ ...between }] : []), ...parts(at, { useGrouping: false, minimumIntegerDigits: this.#styles[at] === "2-digit" ? 2 : 1 })]));
        break;
      }
      if (isWanted(i)) pieces.push(parts(i, { style: "unit", unit: UNITS[i], unitDisplay: this.#styles[i] }));
      if (takesRest(i)) break;
    }
    return pieces;
  }

  format(duration) {
    return this.formatToParts(duration).map(it => it.value).join("");
  }

  formatToParts(duration) {
    const pieces = this.#pieces(duration), list = new Intl.ListFormat(this.#locale, { type: "unit", style: this.#style === "digital" ? "short" : this.#style });
    return list.formatToParts(pieces.map(parts => parts.map(it => it.value).join(""))).flatMap(it => (it.type === "element" ? pieces.shift() : [it]));
  }

  resolvedOptions() {
    const all = { locale: this.#locale, numberingSystem: this.#digits, style: this.#style };
    for (const [i, unit] of UNITS.entries()) Object.assign(all, { [unit + "s"]: this.#styles[i], [unit + "sDisplay"]: this.#displays[i] });
    return this.#fraction === undefined ? all : { ...all, fractionalDigits: this.#fraction };
  }
}
Object.defineProperty(DurationFormat.prototype, Symbol.toStringTag, { value: "Intl.DurationFormat", configurable: true });
