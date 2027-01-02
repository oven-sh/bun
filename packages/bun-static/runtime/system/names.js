// Intl.DisplayNames for languages, regions and scripts, as in JavaScriptCore's IntlDisplayNames.cpp.
// Spelled: \bDisplayNames\b

const { canonicalLocale, intlClass, stateFor, PLAIN_TAG, WIDTHS } = require("./intl");

const CODES = { language: PLAIN_TAG, region: /^([A-Za-z]{2}|\d{3})$/, script: /^[A-Z][a-z]{3}$/ };
const OPTIONS = {
  type: Object.keys(CODES),
  style: WIDTHS,
  fallback: ["code", "none"],
  languageDisplay: ["dialect", "standard"],
};

function prepare(locales, given) {
  const state = stateFor(locales, given, OPTIONS);
  if (!state?.options.type) return;
  const { style = "long", type, fallback = "code", languageDisplay = "dialect" } = state.options;
  return { locale: state.locale, options: { style, type, fallback, ...(type === "language" && { languageDisplay }) } };
}
function of({ locale, options: { type, style, fallback, languageDisplay } }, given) {
  if (typeof given !== "string" || !CODES[type].test(given)) return;
  const code = type === "language" ? canonicalLocale(given) : type === "region" ? given.toUpperCase() : given;
  const name = $sys.intlNameOf(locale, type, style !== "long", languageDisplay === "dialect", code);
  return name !== "" ? name : fallback === "code" ? code : null;
}
const resolvedOptions = ({ locale, options }) => ({ locale, ...options });
$provideLazily("Intl.DisplayNames", () => intlClass("DisplayNames", prepare, { of, resolvedOptions }));
