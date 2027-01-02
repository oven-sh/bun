// Intl.NumberFormat, as in JavaScriptCore's IntlNumberFormat.cpp. Undefined leaves a case to the engine, which also has the errors.

const { intlClass, isEnglish, stateWithDigits, NUMBERING_SYSTEMS, WIDTHS } = require("./intl");

const isLetter = c => (c >= "A" && c <= "Z") || (c >= "a" && c <= "z");

// Each table has the words of ICU's skeletons for the values of an option.
// prettier-ignore
const ROUNDINGS = {
  ceil: "ceiling", floor: "floor", expand: "up", trunc: "down",
  halfCeil: "half-ceiling", halfFloor: "half-floor", halfExpand: "half-up", halfTrunc: "half-down", halfEven: "half-even",
};
const CURRENCY_WIDTHS = { code: "iso-code", symbol: "short", narrowSymbol: "narrow", name: "full-name" };
const SIGNS = { auto: "auto", never: "never", always: "always", exceptZero: "except-zero", negative: "negative" };

const between = (least, most) => x => Number.isInteger(x) && x >= least && x <= most && !Object.is(x, -0);
/** Those that Intl.PluralRules has too. */
const DIGIT_OPTIONS = {
  notation: ["standard", "scientific", "engineering", "compact"],
  compactDisplay: ["short", "long"],
  minimumIntegerDigits: between(1, 21),
  minimumFractionDigits: between(0, 100),
  maximumFractionDigits: between(0, 100),
  minimumSignificantDigits: between(1, 21),
  maximumSignificantDigits: between(1, 21),
  roundingIncrement: [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000],
  roundingMode: Object.keys(ROUNDINGS),
  roundingPriority: ["auto", "morePrecision", "lessPrecision"],
  trailingZeroDisplay: ["auto", "stripIfInteger"],
};
const isUnit = (units = []) => units.length < 3 && units.every(unit => $data.intlUnits.includes(unit));
const OPTIONS = {
  ...DIGIT_OPTIONS,
  numberingSystem: NUMBERING_SYSTEMS,
  style: ["decimal", "percent", "currency", "unit"],
  // A pattern would change RegExp.$1 for the program.
  currency: x => typeof x === "string" && x.length === 3 && [...x].every(isLetter),
  currencyDisplay: Object.keys(CURRENCY_WIDTHS),
  currencySign: ["standard", "accounting"],
  unit: x => typeof x === "string" && isUnit(x.split("-per-")),
  unitDisplay: WIDTHS,
  useGrouping: [true, false, "min2", "auto", "always"],
  signDisplay: Object.keys(SIGNS),
};

function digitsOfCurrency(code) {
  if ("BIF BYR CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF".includes(code)) return 0;
  return code === "CLF" ? 4 : "BHD IQD JOD KWD LYD OMR TND".includes(code) ? 3 : 2;
}
/** SetNumberFormatDigitOptions. "counts" and "rounding" are parts of the resolved options. */
function resolveDigits(options, usualLeast, usualMost) {
  const { notation = "standard", compactDisplay = "short", minimumIntegerDigits = 1 } = options;
  const { roundingIncrement = 1, roundingMode = "halfExpand", trailingZeroDisplay = "auto" } = options;
  let { minimumFractionDigits: least, maximumFractionDigits: most, roundingPriority = "auto" } = options;
  let { minimumSignificantDigits: fewest, maximumSignificantDigits: exact } = options;
  if (notation === "compact" && roundingPriority === "auto" && (least ?? most ?? fewest ?? exact) === undefined)
    [least, most, exact, roundingPriority] = [0, 0, 2, "morePrecision"];
  const hasSignificant = roundingPriority !== "auto" || (fewest ?? exact) !== undefined;
  const hasFraction = roundingPriority !== "auto" || !hasSignificant;
  least ??= Math.min(usualLeast, most ?? usualLeast);
  most ??= Math.max(roundingIncrement === 1 ? usualMost : usualLeast, least);
  [fewest, exact] = [fewest ?? 1, exact ?? 21];
  if (least > most || fewest > exact || (roundingIncrement !== 1 && (hasSignificant || least !== most))) return;

  const fraction = `.${"0".repeat(least).padEnd(most, "#")}`;
  const significant = "@".repeat(fewest).padEnd(exact, "#");
  let precision = hasFraction ? fraction : significant;
  if (hasFraction && hasSignificant) precision += `/${significant}${roundingPriority === "morePrecision" ? "r" : "s"}`;
  if (roundingIncrement !== 1) {
    const step = `${roundingIncrement}`.padStart(most + 1, "0");
    precision = `precision-increment/${step.slice(0, step.length - most)}.${step.slice(step.length - most)}`;
  }
  if (trailingZeroDisplay !== "auto") precision += "/w";
  let skeleton = `rounding-mode-${ROUNDINGS[roundingMode]} integer-width/*${"0".repeat(minimumIntegerDigits)} ${precision}`;
  if (notation !== "standard") skeleton += notation === "compact" ? ` compact-${compactDisplay}` : ` ${notation}`;
  return {
    skeleton,
    notation: notation === "compact" ? { notation, compactDisplay } : { notation },
    counts: {
      minimumIntegerDigits,
      ...(hasFraction && { minimumFractionDigits: least, maximumFractionDigits: most }),
      ...(hasSignificant && { minimumSignificantDigits: fewest, maximumSignificantDigits: exact }),
    },
    rounding: { roundingIncrement, roundingMode, roundingPriority, trailingZeroDisplay },
  };
}
/** Its resolved options, and its part of the skeleton. */
function resolveStyle({ style = "decimal", ...options }) {
  if (style === "currency") {
    const { currencyDisplay = "symbol", currencySign = "standard" } = options;
    const currency = options.currency.toUpperCase();
    return [
      { style, currency, currencyDisplay, currencySign },
      `currency/${currency} unit-width-${CURRENCY_WIDTHS[currencyDisplay]}`,
    ];
  }
  if (style !== "unit") return [{ style }, style === "percent" ? "percent scale/100" : ""];
  const { unit, unitDisplay = "short" } = options;
  return [
    { style, unit, unitDisplay },
    `unit/${unit} unit-width-${unitDisplay === "long" ? "full-name" : unitDisplay}`,
  ];
}
function prepare(state) {
  const { locale, options } = state;
  if ((options.style === "currency" || options.style === "unit") && !options[options.style]) return;
  const [style, words] = resolveStyle(options);
  const cents =
    style.currency && (options.notation ?? "standard") === "standard" ? digitsOfCurrency(style.currency) : undefined;
  const digits = resolveDigits(options, cents ?? 0, cents ?? (style.style === "percent" ? 0 : 3));
  if (!digits) return;
  const { signDisplay = "auto", useGrouping: grouping = options.notation === "compact" ? "min2" : "auto" } = options;
  const useGrouping = grouping === true ? "always" : grouping;
  let sign = SIGNS[signDisplay];
  if (style.currencySign === "accounting" && sign !== "never")
    sign = sign === "auto" ? "accounting" : `accounting-${sign}`;
  return {
    ...state,
    id: state.system ? `${locale}-u-nu-${state.system}` : locale,
    skeleton: `${words} ${digits.skeleton} sign-${sign} group-${useGrouping === "always" ? "on-aligned" : useGrouping || "off"}`,
    // The usual ones need no ICU.
    form: isEnglish(locale) && !state.system ? $prelude.numberForm({ ...options }) : -1,
    resolved: { ...style, ...digits.counts, useGrouping, ...digits.notation, signDisplay, ...digits.rounding },
  };
}
/** For arguments that withRecent() cannot compare, such as an Intl.Locale. */
const prepared = new Map();
const prepareNumbers = require("./intl").withRecent((locales, given) => {
  const state = stateWithDigits(locales, given, OPTIONS);
  if (!state) return;
  const key = state.tag + $prelude.stringify(state.options);
  if (prepared.size > 64) prepared.clear();
  return prepared.get(key) ?? prepared.set(key, prepare(state)).get(key);
});

/** The digits of what ICU is to take exactly, or "" for what it takes as a number. */
function exactDigits(x) {
  if (typeof x === "number" || typeof x === "boolean" || x == null) return "";
  if (typeof x === "bigint" || (typeof x === "string" && /^-?(0|[1-9]\d{0,40})(\.\d{1,40})?$/.test(x))) return `${x}`;
}
function format({ id, skeleton, form }, x) {
  const text = form >= 0 && $prelude.numberInForm(x, form);
  if (text) return text;
  const digits = exactDigits(x);
  if (digits !== undefined) return $sys.intlFormatNumber(id, skeleton, Number(x), digits);
}
/** By UNumberFormatFields. */
// prettier-ignore
const PARTS = ["integer", "fraction", "decimal", "exponentSeparator", "exponentMinusSign", "exponentInteger", "group", "currency",
  "percentSign", "unknown", "plusSign", "unit", "compact", "approximatelySign"];
function formatToParts({ id, skeleton, options }, given) {
  const digits = exactDigits(given);
  if (digits === undefined) return;
  const x = Number(given);
  const [text, ...fields] = $sys.intlNumberFields(id, skeleton, x, digits) ?? [];
  if (text === undefined) return;
  const typeOf = type => {
    if (type === "integer" && !Number.isFinite(x) && !digits) return x === x ? "infinity" : "nan";
    if (type === "plusSign" && (x < 0 || Object.is(x, -0))) return "minusSign";
    return type === "percentSign" && options.style === "unit" ? "unit" : type;
  };
  // As flattenFields: a field may be inside another, as a group is inside the integer.
  const ranges = [];
  for (let n = 0; n < fields.length; n += 3) ranges.push({ field: fields[n], from: fields[n + 1], to: fields[n + 2] });
  ranges.sort((a, b) => a.from - b.from || b.to - a.to || a.field - b.field);
  const [parts, open] = [[], [{ field: -1, from: 0, to: text.length }]];
  let at = 0;
  const addUpTo = (to, { field }) =>
    at < to && parts.push({ type: field < 0 ? "literal" : typeOf(PARTS[field]), value: text.slice(at, (at = to)) });
  for (const range of ranges) {
    while (open.at(-1).to < range.from) addUpTo(open.at(-1).to, open.pop());
    addUpTo(range.from, open.at(-1));
    open.push(range);
  }
  while (open.length) addUpTo(open.at(-1).to, open.pop());
  return parts;
}
const resolvedOptions = ({ locale, tag, system, resolved }) => ({
  locale: tag,
  numberingSystem: system ?? require("./intl").numberingSystemOf(locale),
  ...resolved,
});
$provideLazily("Intl.NumberFormat", () =>
  intlClass("NumberFormat", prepareNumbers, { format, formatToParts, resolvedOptions }),
);

module.exports = {
  DIGIT_OPTIONS,
  resolveDigits,
  numberInLocale(x, locales, options) {
    const state = prepareNumbers(locales, options);
    return state && format(state, x);
  },
};
