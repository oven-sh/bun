import { checkpoint, log } from "../system/common.js";
import { LOCALES, pick, ROUNDS, someOf, WIDTHS } from "./cases.js";

const DIGITS = {
  notation: ["standard", "scientific", "engineering", "compact"],
  compactDisplay: ["short", "long"],
  minimumIntegerDigits: [1, 2, 7],
  minimumFractionDigits: [0, 1, 3],
  maximumFractionDigits: [3, 4, 100],
  minimumSignificantDigits: [1, 2],
  maximumSignificantDigits: [2, 5, 21],
  roundingMode: ["ceil", "floor", "expand", "trunc", "halfCeil", "halfFloor", "halfExpand", "halfTrunc", "halfEven"],
  roundingPriority: ["auto", "morePrecision", "lessPrecision"],
  trailingZeroDisplay: ["auto", "stripIfInteger"],
  localeMatcher: ["lookup", "best fit"],
  unknown: [{}],
};
const FORMS = {
  style: ["decimal", "percent", "currency", "unit"],
  currencyDisplay: ["code", "symbol", "narrowSymbol", "name"],
  currencySign: ["standard", "accounting"],
  unitDisplay: WIDTHS,
  useGrouping: [true, false, "min2", "auto", "always"],
  signDisplay: ["auto", "never", "always", "exceptZero", "negative"],
  numberingSystem: ["latn", undefined],
};
const MEASURES = {
  currency: ["USD", "eur", "JPY", "KWD", "CLF", "CHF", "INR", "ISK", "ZZZ"],
  unit: ["byte", "megabyte", "percent", "kilometer-per-hour", "fluid-ounce", "celsius", "megabit-per-second"],
};
const STEPS = { roundingIncrement: [5, 25, 5000], maximumFractionDigits: [0, 2, 6] };
const NUMBERS = [
  0,
  -0,
  1,
  -1,
  2,
  3,
  11,
  21,
  0.5,
  1.005,
  -2.5,
  1234.5678,
  999999.9995,
  1e6,
  -1e21,
  5e-7,
  NaN,
  -Infinity,
];
const OTHERS = [12345678901234567890123n, -5n, 0n, "1234567.891234567891234", "-0", "-0.001", null, undefined, true];

function digits(n) {
  if (n % 8 > 1) return someOf(DIGITS, 0.2);
  const step = someOf(STEPS, 1);
  return n % 8
    ? { maximumFractionDigits: pick([0, 1]) }
    : { ...step, minimumFractionDigits: step.maximumFractionDigits };
}
for (let n = 0; n < ROUNDS; n++) {
  const [locale, options] = [pick(LOCALES), { ...digits(n), ...someOf(FORMS, 0.6), ...someOf(MEASURES, 1) }];
  const format = new Intl.NumberFormat(locale, options);
  const rules = new Intl.PluralRules(locale, { ...digits(n), type: pick(["cardinal", "ordinal", undefined]) });
  if (n === 20) checkpoint();
  const values = [pick(NUMBERS), pick(NUMBERS), pick(OTHERS)];
  log(locale, options, values.map(format.format), values[0].toLocaleString(locale, options));
  log(values.map(String), ...values.map(x => format.formatToParts(x)), 1234567n.toLocaleString(locale, options));
  log(format.resolvedOptions(), Intl.NumberFormat.supportedLocalesOf(locale));
  log(rules.resolvedOptions(), [...NUMBERS, "2", undefined].map(x => rules.select(x)).join());
}

class Money extends Intl.NumberFormat {}
log(new Money("de").format(1e4), new Money() instanceof Money, Intl.NumberFormat("fr").format(1e4));
for (const C of [Intl.NumberFormat, Intl.PluralRules])
  log(C.name, C.length, String(new C()), Object.getOwnPropertyNames(C.prototype).sort());
