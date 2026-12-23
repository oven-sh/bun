// Decides which texts to compile, and remembers the recent ones.

/** The keys are those of SPELLINGS in src/snapshot.ts. No program mentions another one. */
const unlessMentioned = table =>
  Object.entries(table).flatMap(([what, words]) =>
    !__inParts && __mentions[what] ? [] : words.map(word => ({ what, word })),
  );
/** What the built-ins only do for a program that spells it, or never. */
const SWITCHED_OFF = unlessMentioned({
  lastMatch: [
    "RegExp.$",
    "RegExp.lastMatch",
    "RegExp.input",
    "RegExp[",
    "} = RegExp",
    ".lastParen",
    ".leftContext",
    ".rightContext",
  ],
  ownPatterns: ["Symbol.match", "Symbol.replace", "Symbol.search", "Symbol.split", ".exec =", ".exec="],
  spreadable: ["isConcatSpreadable"],
  indices: [".indices"],
  rawJSON: ["rawJSON"],
  transfer: [".transfer(", ".transfer.", ".transferToFixedLength"],
  groups: ["console.group"],
  hooksTraces: ["prepareStackTrace"],
  listsHidden: ["getOwnPropertyNames"],
  emitterOptions: ["captureRejections", "errorMonitor", "defaultMaxListeners"],
  timeZone: ["env.TZ", "setTimeZone"],
  context: ["async_hooks"],
  inspectsEngine: ["bun:jsc"],
});
/** The same, in a text that also spells `RegExp`, and may have given it another name. */
const BESIDE_REGEXP = unlessMentioned({
  lastMatch: [...Array.from("123456789", n => ".$" + n), ".lastMatch", "}=RegExp"],
  indices: ["indices"],
});
/** Weaker signs of the same, and of what only the engine does. A template may well have them in its prose. */
const DOUBTFUL = unlessMentioned({
  lastMatch: [".$1", ".lastMatch"],
  ownPatterns: ['"exec"', "'exec'"],
  indices: ["indices"],
  transfer: ["transfer", "byob"],
  groups: ["groupEnd"],
  listsHidden: ["ownKeys", "getOwnPropertyDescriptors"],
  timeZone: ["TZ"],
  matchesPrivately: ["deepMatch"],
  parsesArguments: ["parseArgs"],
  bigViews: ["BigInt64", "BigUint64"],
  weak: ["WeakRef", "FinalizationRegistry"],
  stackKey: ['"stack"', "'stack'"],
  errorPlace: __inParts ? [] : [".line", ".column"],
  uncaught: ["uncaughtException"],
  unhandled: ["unhandledRejection"],
  onlyInEngine: ["Atomics", "Float16", "Intl.", "ocaleCompare", ".compile(", ".caller", "sourceURL="],
});
const hasAny = (text, words) => words.some(word => text.includes(word));
const hasSign = (text, signs) => signs.some(({ what, word }) => !(__inParts && MENTIONED[what]) && text.includes(word));

/**
 * A template or a validator works on the program's objects, which the engine is slow to reach. A text with classes or coroutines
 * may be a script of its own instead. Then it should be with the other scripts, which the engine has if they declare a variable.
 * And its many objects would each need a shape, since only names that the program spells get shared ones.
 */
const isBetterInEngine = text =>
  (hasClass && hasLoop && hasUnknownMembers) ||
  ((hasClass || hasCoroutine) && (sharesGlobals || hasSign(text, DOUBTFUL)));

/** All of a text is compiled at once, which takes up to 80 bytes for each character. */
const MAX_TEXT = 2 ** 21;

/** The compiler's state is that of one text, and a getter that it runs into might evaluate another. */
let isCompiling = false;
const mayCompile = text =>
  $c_dyn_may_evaluate() &&
  text.length <= MAX_TEXT &&
  !hasSign(text, SWITCHED_OFF) &&
  !(text.includes("RegExp") && hasSign(text, BESIDE_REGEXP));
/** Null if it is left to the engine. */
function compileText(text, isStrict, isDirect, opening, undeclared) {
  if (isCompiling || !mayCompile(text)) return null;
  try {
    isCompiling = true;
    if (__inParts) FOR_RUNTIME[FILE_OF_FRAMES] ??= fileOfFrames();
    const tree = parseScript(text, isStrict, isDirect, opening, undeclared);
    return isBetterInEngine(text) ? null : compileFunction(tree);
  } catch (error) {
    if (error !== null && !(error instanceof RangeError)) throw error;
    return null;
  } finally {
    isCompiling = false;
    unit = sharedSource = undefined;
    keys.clear();
    forgetText();
  }
}

const recentTexts = new Map();
const isRecent = text => recentTexts.has(text);
/** It is compiled if it comes again. */
const noteText = text => (makeRoomFor(text), void recentTexts.set(text, [-1, null, undefined]));
function makeRoomFor(text) {
  if ((recentLength += text.length + 500) > 200000) (recentTexts.clear(), (recentLength = 0));
}
let recentLength = 0;
/** `opening` is where the body starts, if the text is that of `Function`. */
function unitOfText(text, isStrict, isDirect, opening, undeclared) {
  const how = 4 * opening + 2 * +isDirect + +isStrict;
  const known = recentTexts.get(text);
  if (known?.[0] === how && !undeclared) return known[1];
  makeRoomFor(text);
  const made = compileText(text, isStrict, isDirect, opening, undeclared);
  recentTexts.set(text, [made && hasOwnObjects ? -1 : how, made, undeclared]);
  return made;
}
/** The names that the text of a sloppy direct `eval` may look for. It is compiled now, for that call. */
function undeclaredIn(text, scan) {
  const known = recentTexts.get(text)?.[2];
  if (known) return known;
  const names = [];
  return unitOfText(text, false, true, 0, names) ? names : (recentTexts.get(text)[2] = [...new Set(scan(text))]);
}
const runUnit = (made, self, around) => $c_dyn_evaluate(FOR_RUNTIME, listOnly(made), self, around);
