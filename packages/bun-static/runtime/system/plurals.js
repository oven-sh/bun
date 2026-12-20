// Intl.PluralRules, as in JavaScriptCore's IntlPluralRules.cpp.
// Spelled: \bPluralRules\b

const { intlClass, stateFor } = require("./intl");
const { DIGIT_OPTIONS, resolveDigits } = require("./numerals");

const CATEGORIES = ["zero", "one", "two", "few", "many", "other"];
const OPTIONS = { ...DIGIT_OPTIONS, type: ["cardinal", "ordinal"] };

function prepare(locales, given) {
  const state = stateFor(locales, given, OPTIONS);
  const digits = state && resolveDigits(state.options, 0, 3);
  return digits && { ...state, digits, isOrdinal: state.options.type === "ordinal" };
}
function select({ locale, isOrdinal, digits }, x) {
  if (typeof x !== "number" && x != null && !(typeof x === "string" && /^\d{1,15}$/.test(x))) return;
  return Number.isFinite(+x) ? $sys.intlPluralOf(locale, isOrdinal, digits.skeleton, +x) : "other";
}
function resolvedOptions({ locale, isOrdinal, digits }) {
  const found = $sys.intlPlurals(locale, isOrdinal);
  if (!found) return;
  const [type, pluralCategories] = [
    isOrdinal ? "ordinal" : "cardinal",
    CATEGORIES.filter(name => found.includes(name)),
  ];
  return { locale, type, ...digits.notation, ...digits.counts, pluralCategories, ...digits.rounding };
}
$provideLazily("Intl.PluralRules", () => intlClass("PluralRules", prepare, { select, resolvedOptions }));
