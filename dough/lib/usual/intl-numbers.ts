// What `Intl` says about numbers in the languages of tools/usual-intl.ts. It traps on all else.
import compactForms from "./intl-compact.txt" with { type: "text" };
import currencies from "./intl-currencies.txt" with { type: "text" };
import numbers from "./intl-numbers.txt" with { type: "text" };
import { $Asked, $chosen, $fieldsFor, $inDigits, $inOrder, $localeIn, $mustLackOption, $option } from "./intl-options.ts";
import spans from "./intl-spans.txt" with { type: "text" };
import units from "./intl-units.txt" with { type: "text" };

function lineOf(all: string, nth: int): string {
  let from = 0;
  for (let i = 0; i < nth; i++) from = all.indexOf("\n", from) + 1;
  return all.slice(from, all.indexOf("\n", from));
}

/** What follows the code in a list of them */
function afterCode(list: string, code: string): string | undefined {
  return list.split(";").find(it => it.startsWith(code))?.slice(3);
}

/** Of texts that begin with the first letter of their category, but for the last */
export function $forCategory(texts: string, category: string): string {
  const all = texts.split("~"), last = all.pop()!, letter = category === "other" ? "" : category[0];
  return all.find(it => it[0] === letter)?.slice(1) ?? last;
}

/** `0.digits` times ten to the power of `point`. The digits neither begin nor end with a zero. */
class Decimal implements Value {
  constructor(
    readonly digits: string,
    readonly point: int,
  ) {}

  static of(digits: string, point: int): Decimal {
    let end = digits.length;
    while (end > 0 && digits.charCodeAt(end - 1) === 48) end--;
    return new Decimal(digits.slice(0, end), end === 0 ? 0 : point);
  }

  static ofNumber(size: number): Decimal {
    const text = size.toExponential(), cut = text.indexOf("e");
    return Decimal.of(text.slice(0, cut).replace(".", ""), (parseInt(text.slice(cut + 1)) as int) + 1);
  }

  /** Of digits with a point or without */
  static ofText(text: string): Decimal {
    const cut = text.indexOf("."), whole = cut < 0 ? text : text.slice(0, cut), digits = whole + (cut < 0 ? "" : text.slice(cut + 1));
    let zeros = 0;
    while (zeros < digits.length && digits.charCodeAt(zeros) === 48) zeros++;
    return Decimal.of(digits.slice(zeros), whole.length - zeros);
  }

  /** To a multiple of `step` in the last of `places` behind the point. `step` divides 10000. */
  stepped(step: int, places: int, mode: string, isNegative: boolean): Decimal {
    const shifted = this.shifted(places), whole = shifted.whole().padStart(5, "0"), head = whole.slice(0, -4), last = parseInt(whole.slice(-4)) as int, over = last % step;
    const rest = shifted.fraction(1), twice = over * 2 + (rest.charCodeAt(0) >= 53 ? 1 : 0), isExact = rest === "0" || rest === "5";
    const like = over === 0 && rest === "0" ? "" : twice < step ? "1" : twice === step && isExact ? "5" : "9", below = last - over;
    check(mode !== "halfEven" || like !== "5" || (10000 / step) % 2 === 0);
    const now = like !== "" && new Decimal($str(Math.trunc(below / step) % 2) + like, 1).goesUp(1, mode, isNegative) ? below + step : below;
    const carried = now < 10000 ? head : Decimal.of("1" + head + "9", head.length + 1).cut(head.length + 1, "expand", false).whole();
    return Decimal.ofText((now < 10000 ? head : (carried[0] === "2" ? "1" : "0") + carried.slice(1)) + $str(10000 + (now % 10000)).slice(1)).shifted(0 - places);
  }

  shifted(by: int): Decimal {
    return new Decimal(this.digits, this.digits === "" ? 0 : this.point + by);
  }

  private goesUp(kept: int, mode: string, isNegative: boolean): boolean {
    const next = kept < 0 ? 0 : this.digits.charCodeAt(kept) - 48, isHalf = mode.startsWith("half"), way = isHalf ? mode.slice(4) : mode;
    if (isHalf && (next !== 5 || this.digits.length > kept + 1)) return next >= 5;
    if (way === "Even") return kept > 0 && (this.digits.charCodeAt(kept - 1) & 1) === 1;
    return way.endsWith("xpand") || (way.endsWith("eil") && !isNegative) || (way.endsWith("loor") && isNegative);
  }

  /** To the first `kept` digits */
  cut(kept: int, mode: string, isNegative: boolean): Decimal {
    if (kept >= this.digits.length) return this;
    let head = this.digits.slice(0, Math.max(kept, 0));
    if (!this.goesUp(kept, mode, isNegative)) return Decimal.of(head, this.point);
    if (kept < 0) return new Decimal("1", this.point - kept + 1);
    while (head.endsWith("9")) head = head.slice(0, -1);
    return head === "" ? new Decimal("1", this.point + 1) : new Decimal(head.slice(0, -1) + $single(head.charCodeAt(head.length - 1) + 1), this.point);
  }

  whole(): string {
    return this.point <= 0 ? "0" : this.digits.slice(0, this.point).padEnd(this.point, "0");
  }

  fraction(least: int): string {
    return (this.point < 0 ? "0".repeat(0 - this.point) + this.digits : this.digits.slice(this.point)).padEnd(least, "0");
  }
}

const STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000];

const NOT_GIVEN = -Number.MAX_VALUE;

function within(name: string, x: number, least: int, most: int): int {
  if (!(x >= least && x <= most)) throw new RangeError(name + " is out of range");
  return Math.floor(x);
}

class Rounding {
  readonly wholes: int;
  /** -1 for what does not count */
  private least: int = -1;
  private most: int = -1;
  private fewest: int = -1;
  private significant: int = -1;
  readonly mode: string;
  readonly strips: boolean;
  private readonly step: int;
  private readonly priority: string;
  /** The last time */
  private hasCountedAll = false;

  constructor(options, least: int, usually: int, isCompact: boolean) {
    const given = (name): number => $option(options, name, NOT_GIVEN), a = given("minimumFractionDigits"), b = given("maximumFractionDigits");
    const c = given("minimumSignificantDigits"), d = given("maximumSignificantDigits");
    this.wholes = within("minimumIntegerDigits", $option(options, "minimumIntegerDigits", 1), 1, 21);
    this.mode = $chosen(options, "roundingMode", "ceil floor expand trunc halfCeil halfFloor halfExpand halfTrunc halfEven", "halfExpand");
    this.strips = $chosen(options, "trailingZeroDisplay", "auto stripIfInteger", "auto") === "stripIfInteger";
    this.step = within("roundingIncrement", $option(options, "roundingIncrement", 1), 1, 5000);
    if (!STEPS.includes(this.step)) throw new RangeError("roundingIncrement must be one of 1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000");
    this.priority = $chosen(options, "roundingPriority", "auto morePrecision lessPrecision", "auto");
    const most = this.step === 1 ? usually : least, needsBoth = this.priority !== "auto";
    if (c !== NOT_GIVEN || d !== NOT_GIVEN || needsBoth) {
      this.fewest = c === NOT_GIVEN ? 1 : within("minimumSignificantDigits", c, 1, 21);
      this.significant = d === NOT_GIVEN ? 21 : within("maximumSignificantDigits", d, this.fewest, 21);
    }
    if (this.significant > 0 && !needsBoth) {
      if (this.step !== 1) throw new TypeError("rounding type is not fraction-digits while roundingIncrement is specified");
    } else if (a !== NOT_GIVEN || b !== NOT_GIVEN) {
      const low = a === NOT_GIVEN ? -1 : within("minimumFractionDigits", a, 0, 100), high = b === NOT_GIVEN ? -1 : within("maximumFractionDigits", b, 0, 100);
      if (high >= 0 && low > high) throw new RangeError("Computed minimumFractionDigits is larger than maximumFractionDigits");
      this.least = low >= 0 ? low : Math.min(least, high);
      this.most = high >= 0 ? high : Math.max(most, low);
    } else if (!isCompact || needsBoth) {
      this.least = least;
      this.most = most;
    }
    if (this.step !== 1 && (needsBoth || this.most < 0)) throw new TypeError("rounding type is not fraction-digits while roundingIncrement is specified");
    if (this.step !== 1 && this.least !== this.most) throw new RangeError("maximum and minimum fraction-digits are not equal while roundingIncrement is specified");
  }

  private countsAll(x: Decimal): boolean {
    if (this.priority === "auto") return this.significant > 0;
    const keepsMore = this.significant - (x.digits === "" ? 1 : x.point) >= this.most;
    return this.priority === "morePrecision" ? keepsMore : !keepsMore;
  }

  of(x: Decimal, isNegative: boolean): Decimal {
    if ($mentions("roundingIncrement") && this.step !== 1) return x.stepped(this.step, this.most, this.mode, isNegative);
    const rounded = x.cut(this.countsAll(x) ? this.significant : this.most >= 0 ? x.point + this.most : Math.max(x.point, 2), this.mode, isNegative);
    this.hasCountedAll = this.countsAll(x);
    check(rounded.digits === "" || this.hasCountedAll === this.countsAll(rounded));
    return rounded;
  }

  digits(): unknown[] {
    const isShort = this.significant < 0 && this.most < 0, orNot = (n: int, otherwise: int): number | undefined => (isShort ? otherwise : n < 0 ? undefined : n);
    const all: unknown[] = ["minimumIntegerDigits", this.wholes, "minimumFractionDigits", orNot(this.least, 0), "maximumFractionDigits", orNot(this.most, 0)];
    return [...all, "minimumSignificantDigits", orNot(this.fewest, 1), "maximumSignificantDigits", orNot(this.significant, 2)];
  }

  ways(): unknown[] {
    const priority = this.significant < 0 && this.most < 0 ? "morePrecision" : this.priority;
    return ["roundingIncrement", this.step, "roundingMode", this.mode, "roundingPriority", priority, "trailingZeroDisplay", this.strips ? "stripIfInteger" : "auto"];
  }

  fractionOf(rounded: Decimal): string {
    if (this.strips && rounded.digits.length <= rounded.point) return "";
    return rounded.fraction(this.hasCountedAll ? Math.max(this.fewest - (rounded.digits === "" ? 1 : rounded.point), 0) : Math.max(this.least, 0));
  }
}

function slavic(i: number, isOne: boolean): string {
  return isOne ? "one" : i % 10 >= 2 && i % 10 <= 4 && (i % 100 < 12 || i % 100 > 14) ? "few" : "many";
}

/** Of the last 18 digits, as far as it matters */
function countIn(whole: string): number {
  return $toNumber(whole.length > 15 && $toNumber(whole.slice(-18, -15)) > 0 ? "1" + whole.slice(-15) : whole.slice(-15));
}

function cardinal(locale: string, whole: string, fraction: string): string {
  const language = locale.slice(0, 2), i = countIn(whole), isWhole = fraction === "", isRound = $toNumber("0" + fraction) === 0;
  if ("ja ko zh id".includes(language)) return "other";
  if (language === "ru" || language === "uk") return isWhole ? slavic(i, i % 10 === 1 && i % 100 !== 11) : "other";
  if (language === "pl") return isWhole ? slavic(i, i === 1) : "other";
  if (language === "cs") return !isWhole ? "many" : i === 1 ? "one" : i >= 2 && i <= 4 ? "few" : "other";
  const isOne =
    language === "fr" || (language === "pt" && locale !== "pt-PT") ? i < 2
    : language === "hi" ? i === 0 || (i === 1 && isRound)
    : language === "da" ? (isRound ? i === 1 : i < 2)
    : i === 1 && ("es tr nb no".includes(language) ? isRound : isWhole);
  return isOne ? "one" : "es fr it pt".includes(language) && i !== 0 && i % 1000000 === 0 && isWhole ? "many" : "other";
}

function ordinal(locale: string, whole: string, fraction: string): string {
  const language = locale.slice(0, 2), n = countIn(whole), ten = n % 10, isTeen = n % 100 > 10 && n % 100 < 20;
  if ($toNumber("0" + fraction) !== 0) return "other";
  if (language === "en") return isTeen || ten === 0 || ten > 3 ? "other" : ten === 1 ? "one" : ten === 2 ? "two" : "few";
  if (language === "sv") return !isTeen && (ten === 1 || ten === 2) ? "one" : "other";
  if (language === "fr") return n === 1 ? "one" : "other";
  if (language === "it") return n === 8 || n === 11 || n === 80 || n === 800 ? "many" : "other";
  if (language === "uk") return ten === 3 && !isTeen ? "few" : "other";
  if (language === "hi") return n === 1 ? "one" : n === 2 || n === 3 ? "two" : n === 4 ? "few" : n === 6 ? "many" : "other";
  return "other";
}

function ofRange(locale: string, a: string, b: string): string {
  return $fieldsFor(spans, locale)[2].split(";").find(it => it.startsWith(a + "-" + b + "="))!.split("=")[1];
}

function formsOf(unit: string, width: int, locale: string): string {
  const known = lineOf(units, 0).split(";"), all = $fieldsFor(units, locale);
  if (known.includes(unit)) return all[width].split(";")[known.indexOf(unit)];
  const [above, below] = unit.split("-per-");
  check(above !== "percent");
  const forms = all[width].split(";")[known.indexOf(above)].split("~"), around = all[width + 3].split(";")[known.indexOf(below)].split("#");
  return forms.map((it, i) => (i + 1 < forms.length ? it[0] + around.join(it.slice(1)) : around.join(it))).join("~");
}

function mustBeUnit(unit: string): void {
  const parts = unit.split("-per-"), known = lineOf(units, 0).split(";");
  if (parts.length > 2 || !parts.every(it => known.includes(it))) throw new RangeError("unit is not a well-formed unit identifier");
}

export class $$PluralRules {
  private readonly locale: string;
  private readonly isOrdinal: boolean;
  private readonly rounding: Rounding;

  constructor(locale?, options?) {
    this.locale = $localeIn(locale);
    $fieldsFor(numbers, this.locale);
    $mustLackOption(options, "notation");
    this.isOrdinal = $chosen(options, "type", "cardinal ordinal", "cardinal", "") === "ordinal";
    this.rounding = new Rounding(options, 0, 3, false);
  }

  select(x: number): string {
    return $inTwoBytes(this.category(x));
  }

  private category(x: number): string {
    if (x - x !== 0) return "other";
    const rounded = this.rounding.of(Decimal.ofNumber(Math.abs(x)), x < 0), fraction = this.rounding.fractionOf(rounded);
    return this.isOrdinal ? ordinal(this.locale, rounded.whole(), fraction) : cardinal(this.locale, rounded.whole(), fraction);
  }

  selectRange(from: number, to: number): string {
    if (from !== from || to !== to) throw new RangeError("Passed numbers are out of range");
    check(!this.isOrdinal);
    return ofRange(this.locale, this.select(from), this.select(to));
  }

  resolvedOptions(): $Shared<$Record<unknown>> {
    const all: $Shared<string[]> = $fieldsFor(spans, this.locale)[this.isOrdinal ? 4 : 3].split(";");
    return $inOrder("locale", this.locale, "type", this.isOrdinal ? "ordinal" : "cardinal", "notation", "standard", ...this.rounding.digits(), "pluralCategories", all, ...this.rounding.ways());
  }
}

export type $FormatPart = $Placed<{ type: string; value: string }>;
export type $RangePart = $Placed<{ type: string; value: string; source: string }>;
type Put = (type: string, value: string) => void;

function isSign(c: u16): boolean {
  return c === 36 || (c >= 0xa2 && c <= 0xa5) || (c >= 0x20a0 && c <= 0x20c0) || c === 0xe3f || c === 0x17db || c === 0x58f || c === 0x60b || c === 0x9f3 || (c >= 0xffe0 && c <= 0xffe6);
}

const NUMBERS = ["integer", "group", "decimal", "fraction", "infinity"];

function isLongDecimal(text: string): boolean {
  let points = 0;
  for (let i = text.startsWith("-") ? 1 : 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 46) points++;
    else if (c < 48 || c > 57) return false;
  }
  return points < 2 && text.length > 15 && text.length < 300;
}

function isBlank(c: string): boolean {
  return " \xa0 ‎‏".includes(c);
}

const enum Field {
  Marks,
  Signs,
  Groups,
  NaN,
  Exponent,
  Plain,
  Percent = 7,
  Money = 9,
  Symbols = 17,
  Narrow,
}

export class $$NumberFormat {
  private readonly locale: string;
  private readonly style: string;
  private readonly notation: string;
  private readonly signs: string;
  private readonly fields: string[];
  private readonly rounding: Rounding;
  private symbol = "";
  /** Where the pattern for what is not negative is */
  private pattern: int = 0;
  private aroundIt = "#";
  private byPower: string[] = [];
  /** How many digits there have to be before the first group, 0 for no groups */
  private groupsFrom: int = 0;
  private bound: ((x: unknown) => string) | null = null;
  private told: unknown[] = [];
  readonly tag: string;
  readonly digits: string;
  /** While an end of a range is written: what is around it is left out, and its category is noted. */
  private isBare = false;
  private category = "other";

  constructor(locale?, options?) {
    const asked = new $Asked(locale);
    this.locale = asked.base;
    this.digits = asked.digits(options);
    this.tag = asked.tag;
    this.fields = $fieldsFor(numbers, this.locale);
    const style = $chosen(options, "style", "decimal percent currency unit", "decimal"), isMoney = style === "currency", code: string | null = $option(options, "currency", null);
    if (code !== null && !(code.length === 3 && [0, 1, 2].every(i => ((code.charCodeAt(i) | 32) ^ 96) - 1 >>> 0 < 26))) throw new RangeError("currency is not a well-formed currency code");
    if (isMoney && code === null) throw new TypeError("currency must be a string");
    const currency = asciiUpper(code ?? "")!, isAccounting = $chosen(options, "currencySign", "standard accounting", "standard") === "accounting";
    const notation = $chosen(options, "notation", "standard scientific engineering compact", "standard"), isCompact = notation === "compact";
    const cents = isMoney && notation === "standard" ? (parseInt(afterCode(lineOf(numbers, 0), currency) ?? "2") as int) : 0;
    this.rounding = new Rounding(options, cents, isMoney && notation === "standard" ? cents : style === "percent" ? 0 : 3, isCompact);
    this.style = style;
    this.notation = notation;
    this.signs = $chosen(options, "signDisplay", "auto never always exceptZero negative", "auto");
    const display = $chosen(options, "currencyDisplay", "code symbol narrowSymbol name", "symbol"), isNamed = $mentions("currencyDisplay") && isMoney && display === "name";
    if (isNamed) {
      const nth = lineOf(currencies, 0).split(";").indexOf(currency);
      check(nth >= 0 && (notation === "standard" || isCompact));
      this.aroundIt = $fieldsFor(currencies, this.locale)[nth];
    } else if (isMoney) {
      this.symbol = this.symbolFor(currency, display);
    }
    this.pattern = !isMoney || isNamed ? (style === "percent" ? Field.Percent : Field.Plain) : Field.Money + (isAccounting ? 2 : 0) + (this.needsRoom(this.fields[Field.Money]) ? 4 : 0);
    if ($mentions("unit") && $option(options, "unit", null) !== null) mustBeUnit($option(options, "unit", ""));
    else if (style === "unit") throw new TypeError("unit must be a string");
    if ($mentions("unit") && style === "unit") {
      this.aroundIt = formsOf($option(options, "unit", ""), ["short", "long", "narrow"].indexOf($chosen(options, "unitDisplay", "short narrow long", "short")), this.locale);
      check(!isCompact || $option(options, "unit", "") !== "percent");
    }
    if ($mentions("notation") && isCompact) {
      check(style !== "percent");
      this.byPower = $fieldsFor(compactForms, this.locale)[isMoney && !isNamed ? 2 : $chosen(options, "compactDisplay", "short long", "short") === "long" ? 1 : 0].split(";");
    }
    const groups: unknown = $option(options, "useGrouping", "true"), wanted = groups === "true" || groups === "false" ? (isCompact ? "min2" : "auto") : groups;
    check(typeof wanted === "boolean" || (typeof wanted === "string" && wanted !== ""));
    if (typeof wanted === "string" && !["auto", "min2", "always"].includes(wanted)) throw new RangeError('useGrouping must be either true, false, "min2", "auto", or "always"');
    if ($mentions("resolvedOptions")) {
      const isUnit = style === "unit", unit: string = $option(options, "unit", ""), first: unknown[] = ["style", style, "currency", isMoney ? currency : undefined, "currencyDisplay", isMoney ? display : undefined];
      this.told = [...first, "currencySign", !isMoney ? undefined : isAccounting ? "accounting" : "standard", "unit", isUnit ? unit : undefined];
      this.told.push("unitDisplay", isUnit ? $chosen(options, "unitDisplay", "short narrow long", "short") : undefined, ...this.rounding.digits(), "useGrouping", wanted === true ? "always" : wanted, "notation", notation);
      this.told.push("compactDisplay", isCompact ? $chosen(options, "compactDisplay", "short long", "short") : undefined, "signDisplay", this.signs, ...this.rounding.ways());
    }
    this.groupsFrom = wanted === false ? 0 : wanted === "auto" ? this.fields[Field.Groups].charCodeAt(0) - 48 : wanted === "min2" ? 2 : 1;
  }

  get format(): (x: unknown) => string {
    return (this.bound ??= x => this.$text(x));
  }

  static $call(locale?, options?): $$NumberFormat {
    return new $$NumberFormat(locale, options);
  }

  private symbolFor(currency: string, display: string): string {
    if (display === "narrowSymbol") return afterCode(this.fields[Field.Narrow], currency) ?? afterCode(lineOf(numbers, 1), currency) ?? currency;
    return display === "code" ? currency : (afterCode(this.fields[Field.Symbols], currency) ?? currency);
  }

  /** The letters of the currency would touch the digits. */
  private needsRoom(pattern: string): boolean {
    return pattern.includes("¤#") ? !isSign(this.symbol.charCodeAt(this.symbol.length - 1)) : pattern.includes("#¤") && !isSign(this.symbol.charCodeAt(0));
  }

  private putDigits(x: Decimal, to: Put): void {
    const put: Put = (type, value) => to(type, $inDigits(value, this.digits));
    const isMoney = this.symbol !== "", marks = this.fields[Field.Marks].slice(isMoney ? 2 : 0), size = this.fields[Field.Groups].charCodeAt(!isMoney ? 1 : (this.pattern - Field.Money) % 4 === 0 ? 2 : 3) - 48;
    const whole = x.whole().padStart(this.rounding.wholes, "0"), fraction = this.rounding.fractionOf(x), head = whole.length - 3;
    if (this.groupsFrom > 0 && head >= this.groupsFrom) {
      for (let at = 0, next = head % size || size; at < head; at = next, next += size) put("integer", whole.slice(at, next)), put("group", marks[1]);
      put("integer", whole.slice(head));
    } else {
      put("integer", whole);
    }
    if (fraction !== "") put("decimal", marks[0]), put("fraction", fraction);
  }

  /** `kind` is that of the words in it. */
  private fill(pattern: string, kind: string, sign: string, inner: () => void, put: Put): void {
    const isNamed = kind === "unit" || kind === "currency";
    for (let i = 0; i < pattern.length; i++) {
      const c = pattern[i];
      if (c === "#") inner();
      else if (c === "¤" && !isNamed) put("currency", this.symbol);
      else if (c === "-" && kind === "literal") put(sign === "-" ? "minusSign" : "plusSign", sign === "-" ? this.fields[Field.Signs].slice(0, -1) : this.fields[Field.Signs].slice(-1));
      else if (c === "%" && kind === "literal") put("percentSign", c);
      else {
        let end = i + 1, words = 0;
        while (end < pattern.length && pattern[end] !== "#" && (isNamed || pattern[end] !== "¤") && (kind !== "literal" || !"-%".includes(pattern[end]))) end++;
        while (i + words < end && isBlank(pattern[i + words])) words++;
        let last = end;
        while (last > i + words && isBlank(pattern[last - 1])) last--;
        if (kind === "literal") put(kind, pattern.slice(i, end));
        else for (const [type, from, to] of [["literal", i, i + words], [kind, i + words, last], ["literal", last, end]] as [string, int, int][]) if (to > from) put(type, pattern.slice(from, to));
        i = end - 1;
      }
    }
  }

  private signFor(isNegative: boolean, isZero: boolean): string {
    const { signs } = this;
    if (signs === "never" || (isZero && (signs === "exceptZero" || signs === "negative"))) return "";
    return isNegative ? "-" : signs === "always" || signs === "exceptZero" ? "+" : "";
  }

  private signed(sign: string, inner: () => void, put: Put, at: int = this.pattern): void {
    const isBracketed = sign === "+" && !this.fields[at + 1].includes("-");
    this.fill(isBracketed ? "-" + this.fields[at] : this.fields[sign === "" ? at : at + 1], "literal", sign, inner, put);
  }

  private shiftFor(point: int): int {
    if (this.notation === "compact") return point < 4 ? 0 : (parseInt(this.byPower[Math.min(point, 20) - 4][0], 36) as int);
    return this.notation === "scientific" ? point - 1 : Math.floor((point - 1) / 3) * 3;
  }

  private short(size: Decimal, isNegative: boolean, put: Put): void {
    let point = size.digits === "" ? 1 : size.point, shift = this.shiftFor(point), x = this.rounding.of(size.shifted(0 - shift), isNegative);
    if (x.point + shift > point) (shift = this.shiftFor(++point)), (x = this.rounding.of(size.shifted(0 - shift), isNegative));
    const sign = this.signFor(isNegative, x.digits === ""), digits = (): void => this.putDigits(x, put);
    if (this.notation !== "compact") {
      const power = (): void => {
        digits();
        put("exponentSeparator", this.fields[Field.Exponent]);
        if (shift < 0) put("exponentMinusSign", this.fields[Field.Signs].slice(0, -1));
        put("exponentInteger", $inDigits($str(Math.abs(shift)), this.digits));
      };
      check(this.style !== "unit");
      return this.signed(sign, power, put);
    }
    if (this.aroundIt === "#") return this.compact(x, point, shift, sign, put);
    this.around(cardinal(this.locale, x.shifted(shift).whole(), shift === 0 ? this.rounding.fractionOf(x) : ""), () => this.compact(x, point, shift, sign, put), put);
  }

  private compact(x: Decimal, point: int, shift: int, sign: string, put: Put): void {
    const digits = (): void => this.putDigits(x, put);
    if (shift === 0) return this.signed(sign, digits, put);
    const forms = this.byPower[Math.min(point, 20) - 4].slice(1), isOne = forms.startsWith("1") && x.digits === "1" && x.point === 1;
    const form = $forCategory(forms, isOne ? "1" : cardinal(this.locale, x.whole(), this.rounding.fractionOf(x)));
    const spaced = this.symbol !== "" && this.needsRoom(form) ? form.replace("¤#", "¤\xa0#") : form;
    this.signed(sign, () => this.fill(spaced, "compact", "", digits, put), put, Field.Plain);
  }

  private finite(size: Decimal, isNegative: boolean, put: Put): void {
    if (this.notation !== "standard") return this.short(size, isNegative, put);
    const x = this.rounding.of(size, isNegative), all = (): void => this.signed(this.signFor(isNegative, x.digits === ""), () => this.putDigits(x, put), put);
    if (this.aroundIt === "#") return all();
    this.around(cardinal(this.locale, x.whole(), this.rounding.fractionOf(x)), all, put);
  }

  private around(category: string, all: () => void, put: Put): void {
    this.category = category;
    if (this.isBare) all();
    else this.fill($forCategory(this.aroundIt, category), this.style, "", all, put);
  }

  $write(given: unknown, put: Put): void {
    const more = this.style === "percent" ? 2 : 0;
    if (typeof given === "bigint") {
      const text = $textOf(given), digits = text.replace("-", "");
      return this.finite(Decimal.of(digits, digits.length + more), text !== digits, put);
    }
    if (typeof given === "string" && isLongDecimal(given)) return this.finite(Decimal.ofText(given.replace("-", "")).shifted(more), given.startsWith("-"), put);
    const x = $numberOf(given), isNegative = x < 0 || Object.is(x, -0);
    if (x - x === 0) return this.finite(Decimal.ofNumber(Math.abs(x)).shifted(more), isNegative, put);
    const word = (): void => (x !== x ? put("nan", this.fields[Field.NaN]) : put("infinity", "∞")), at = this.pattern >= Field.Money + 4 ? this.pattern - 4 : this.pattern;
    const all = (): void => this.signed(this.signFor(isNegative, x !== x), word, put, at);
    if (this.aroundIt !== "#") this.around("other", all, put);
    else all();
  }

  private bare(x: unknown): $FormatPart[] {
    this.isBare = true;
    const all = this.formatToParts(x);
    this.isBare = false;
    return all;
  }

  private writeRange(from: unknown, to: unknown, put: (type: string, value: string, source: string) => void): void {
    if (from === undefined || to === undefined) throw new TypeError("start or end is undefined");
    if (from !== from || to !== to) throw new RangeError("Passed numbers are out of range");
    const a = this.bare(from), first = this.category, b = this.bare(to), last = this.category, marks = $fieldsFor(spans, this.locale), shared: Put = (type, value) => put(type, value, "shared");
    const textOf = (parts: $FormatPart[]): string => parts.map(it => it.value).join(""), isNumber = (it: $FormatPart): boolean => NUMBERS.includes(it.type);
    const around = (category: string, all: () => void): void => (this.aroundIt === "#" ? all() : this.around(category, all, shared));
    check(this.notation !== "scientific" && this.notation !== "engineering" && (this.pattern < Field.Money || (this.pattern - Field.Money) % 4 === 0));
    if (textOf(a) === textOf(b)) {
      check(this.style !== "percent" && !textOf(a).startsWith(marks[1]) && marks[1] !== "");
      return around(first, () => {
        shared("approximatelySign", marks[1]);
        for (const it of a) shared(it.type, it.value);
      });
    }
    const start = a.findIndex(isNumber), end = a.findLastIndex(isNumber) + 1, before = textOf(a.slice(0, start)), after = textOf(a.slice(end));
    const isAlike = before === textOf(b.slice(0, b.findIndex(isNumber))) && after === textOf(b.slice(b.findLastIndex(isNumber) + 1)), isShared = isAlike && [...before, ...after].length > 1;
    const room = !isShared && before + after !== "" ? " " : "", between = (isBlank(marks[0][0]) ? "" : room) + marks[0] + (isBlank(marks[0].at(-1)!) ? "" : room);
    around(this.aroundIt === "#" ? "" : ofRange(this.locale, first, last), () => {
      if (isShared) for (const it of a.slice(0, start)) shared(it.type, it.value);
      for (const it of a) if (!isShared || isNumber(it)) put(it.type, it.value, "startRange");
      shared("literal", between);
      for (const it of b) if (!isShared || isNumber(it)) put(it.type, it.value, "endRange");
      if (isShared) for (const it of a.slice(end)) shared(it.type, it.value);
    });
  }

  formatRange(from?: unknown, to?: unknown): string {
    const out = new TextBuilder();
    this.writeRange(from, to, (type, value) => out.add(value));
    return $inTwoBytes(out.finish());
  }

  formatRangeToParts(from?: unknown, to?: unknown): $RangePart[] {
    const all: $RangePart[] = [];
    this.writeRange(from, to, (type, value, source) => void all.push({ type, value, source }));
    return all;
  }

  resolvedOptions(): $Shared<$Record<unknown>> {
    return $inOrder("locale", this.tag, "numberingSystem", this.digits.split(" ")[0], ...this.told);
  }

  $text(x: unknown): string {
    const out = new TextBuilder();
    this.$write(x, (type, value) => out.add(value));
    return $inTwoBytes(out.finish());
  }

  /** Of what is not negative */
  $categoryOf(x: number): string {
    const rounded = this.rounding.of(Decimal.ofNumber(x), false);
    return cardinal(this.locale, rounded.whole(), this.rounding.fractionOf(rounded));
  }

  formatToParts(x: unknown): $FormatPart[] {
    const all: $FormatPart[] = [];
    this.$write(x, (type, value) => void all.push({ type, value }));
    return all;
  }
}

export abstract class JSBigInt$locale {
  toLocaleString(locale?, options?): string {
    return new $$NumberFormat(locale, options).format(this);
  }
}

function inLocale(list, locale, options): string {
  const all: string[] = [];
  for (const item of list) all.push($asMade(item, (it): string => (it == null ? "" : typeof it === "boolean" ? $str(it) : $kindOf(it) === $Kind.Record || !("toLocaleString" in it) ? $textOf(it) : typeof it === "string" ? it : it.toLocaleString(locale, options))));
  return all.join();
}

export abstract class Array$locale<T> {
  toLocaleString(locale?, options?): string {
    return inLocale(this, locale, options);
  }
}

export abstract class TypedArray$locale<T, A> {
  toLocaleString(locale?, options?): string {
    return inLocale(this, locale, options);
  }
}

export abstract class Number$locale {
  toLocaleString(locale?, options?): string {
    return new $$NumberFormat(locale, options).$text(this);
  }
}
