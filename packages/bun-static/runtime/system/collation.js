// The order of text in the locales and with the options that the prelude does not have, as in JavaScriptCore's IntlCollator.cpp.
// Spelled: \bCollator\b|\blocaleCompare\b

const { localeFor, matchOf, optionsFrom } = require("./intl");

// intlCompare goes by the places in these lists.
const OPTIONS = {
  usage: ["sort", "search"],
  sensitivity: ["variant", "base", "accent", "case"],
  caseFirst: ["false", "lower", "upper"],
  numeric: [false, true],
  ignorePunctuation: [undefined, false, true],
};

/** A tag can have two of the options. */
const WITH_OPTIONS = /^(.+)-u(?=-)(?:-kf-(upper|lower|false))?(-kn(?:-true|-false)?)?$/;

function prepare(locales, given) {
  const [, tag = locales, caseFirst, numeric] =
    (typeof locales === "string" && locales.includes("-u-k") && WITH_OPTIONS.exec(locales)) || [];
  const locale = localeFor(tag, true);
  const options = locale && optionsFrom(given, OPTIONS);
  // Those of a tag that ICU does not have do not count.
  if (!options || (tag !== locales && !matchOf(tag, true))) return;
  options.caseFirst ??= caseFirst;
  options.numeric ??= numeric && numeric !== "-kn-false";
  const placeOf = key => Math.max(OPTIONS[key].indexOf(options[key]), 0);
  const id = options.usage === "search" ? `${locale}-u-co-search` : locale;
  const places = `${placeOf("sensitivity")}${placeOf("caseFirst")}${placeOf("numeric")}${placeOf("ignorePunctuation")}`;
  return { locale, options, id, places };
}
let lastTag, lastState;
function stateOfTag(tag) {
  if (tag !== lastTag) [lastState, lastTag] = [prepare(tag), tag];
  return lastState;
}
function localeCompare(a, b, locales, given) {
  const state = typeof locales === "string" && given === undefined ? stateOfTag(locales) : prepare(locales, given);
  return state && $sys.intlCompare(state.id, state.places, a, b);
}
function newCollator(locales, given) {
  const { locale, options, id, places } = prepare(locales, given) ?? {};
  if (!id) return;
  const makeReal = () => $prelude.engine("new", Intl.Collator, typeof locales === "string" ? locales : locale, options);
  const compare = (a, b) => $sys.intlCompare(id, places, a, b) ?? makeReal().compare(a, b);
  const collator = $prelude.collatorWith((a, b) => compare(`${a}`, `${b}`));
  return $prelude.crossesAs(collator, makeReal);
}

module.exports = { localeCompare, newCollator };
