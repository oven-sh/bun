// The protocol of patterns, step by step as specified. It is for those whose members are not all the original ones.

const followsProtocol = () => __mentions.ownPatterns;
const { exec: EXEC } = RegExp.prototype;
const FLAG_NAMES = "hasIndices global ignoreCase multiline dotAll unicode unicodeSets sticky".split(" ");
const PATTERN_MEMBERS = ["exec", "flags", "constructor", ...FLAG_NAMES];
PATTERN_MEMBERS.push(Symbol.match, Symbol.matchAll, Symbol.replace, Symbol.search, Symbol.split);
let [patternsChanged, speciesChanged] = [false, false];
const noteSpecies = o => {};
const noteCopy = (re, copy) => {};
function noteChange(o, key) {
  if (key === Symbol.species) ((speciesChanged = true), noteSpecies(o));
  if (
    followsProtocol() &&
    (o === RegExp.prototype ? PATTERN_MEMBERS.includes(key) : key === Symbol.species && o === RegExp)
  )
    ((patternsChanged = true), $c_dyn_distrust_patterns());
}
const isPattern = x => x instanceof RegExp && $hasOwn(x, "$$pattern");
const isPlainPattern = x =>
  !followsProtocol()
    ? isPattern(x)
    : $is(x, "object") &&
      !patternsChanged &&
      $prototypeOf(x) === RegExp.prototype &&
      typeof x.$$lastIndex === "number" &&
      ($c_dyn_is_bare(x) || !overridesMember(x));
function overridesMember(re) {
  "use shared";
  "use rare";
  for (const key of PATTERN_MEMBERS) if ($hasOwn(re, key)) return true;
  return false;
}
function isRegExp(x) {
  if (!followsProtocol() || !$is(x, "object")) return isPattern(x);
  const says = $any(x)[Symbol.match];
  return says === undefined ? $hasOwn(x, "$$pattern") : !!says;
}
const hasFixedIndex = re => !!($state(re) & READ_ONLY) || (followsProtocol() && !!re.$$isFixed);
const setLastIndex = (re, n) => (hasFixedIndex(re) ? throwReadOnly() : (re.$$lastIndex = n));
function storeLastIndex(o, value) {
  $hasOwn(o, "$$pattern") ? setLastIndex(o, value) : $define(o, "lastIndex", value);
}
function defineLastIndex(re, d) {
  "use shared";
  if (d.configurable) return "Attempting to change configurable attribute of unconfigurable property.";
  if (d.enumerable) return "Attempting to change enumerable attribute of unconfigurable property.";
  if (isAccessor(d)) return "Attempting to change access mechanism for an unconfigurable property.";
  if (!hasFixedIndex(re)) {
    if ($hasOwn(d, "value")) re.$$lastIndex = d.value;
    return (d.writable === false && (re.$$isFixed = true), "");
  }
  if (d.writable) return "Attempting to change writable attribute of unconfigurable property.";
  return $hasOwn(d, "value") && !Object.is(d.value, re.$$lastIndex)
    ? "Attempting to change value of a readonly property."
    : "";
}

const toLength = x => $min($max(toInteger(x), 0), Number.MAX_SAFE_INTEGER);
function executePattern(re, s) {
  "use shared";
  stopIfLate();
  const { exec } = re;
  const result = $call(typeof exec === "function" ? exec : EXEC, re, s);
  return result === null || $is(result, "object")
    ? result
    : throwTypeError("The result of RegExp exec must be null or an object");
}
const behindCharacter = (s, at, flags) =>
  at + 1 + +((flags.includes("u") || flags.includes("v")) && splitsPair(s, at + 1));
/** Returns the text of the match. */
function stepOverEmpty(re, result, s, flags) {
  "use shared";
  const text = `${result[0]}`;
  if (!text) re.lastIndex = behindCharacter(s, toLength(re.lastIndex), flags);
  return text;
}
function speciesOfClass(constructor, otherwise) {
  "use shared";
  "use visible";
  if (constructor === undefined) return otherwise;
  if (!$is(constructor, "object")) throwTypeError("|this|.constructor is not an Object or undefined");
  const C = constructor[Symbol.species] ?? otherwise;
  return $c_dyn_is_constructor(C) ? C : throwTypeError("|this|.constructor[Symbol.species] is not a constructor");
}
/** For a MatchSteps, which begins to follow the protocol if that changes. */
function stepByProtocol(steps) {
  "use shared";
  "use rare";
  if (steps.$$from === BEHIND_ALL_MATCHES) return false;
  if (!steps.$$matcher) {
    steps.$$flags = steps.$$searched.flags;
    (steps.$$matcher = $any(regExpLiteral(steps.$$searched))).lastIndex = steps.$$from;
  }
  const [s, flags] = [textOnly(steps.$$subject), textOnly(steps.$$flags)];
  const result = executePattern(steps.$$matcher, s);
  if (result && flags.includes("g")) stepOverEmpty(steps.$$matcher, result, s, flags);
  else steps.$$from = BEHIND_ALL_MATCHES;
  return !!(steps.$$result = result);
}
const stepsByProtocol = steps => followsProtocol() && (patternsChanged || !!steps.$$matcher);
const BY_PROTOCOL = {
  match(re, s) {
    "use shared";
    const [flags, out] = [`${re.flags}`, []];
    if (!flags.includes("g")) return executePattern(re, s);
    re.lastIndex = 0;
    for (let result; (result = executePattern(re, s));) $push(out, stepOverEmpty(re, result, s, flags));
    return out.length ? out : null;
  },
  matchAll(re, s) {
    "use shared";
    const [C, flags] = [speciesOfClass(re.constructor, RegExp), `${re.flags}`];
    const [matcher, steps] = [new C(re, flags), new MatchSteps(undefined, s, 0)];
    if (C === RegExp) noteCopy(re, matcher);
    matcher.lastIndex = toLength(re.lastIndex);
    return ((steps.$$matcher = matcher), (steps.$$flags = flags), steps);
  },
  replace(re, s, replacement) {
    "use shared";
    const how = typeof replacement === "function" ? replacement : `${replacement}`;
    const [flags, results] = [`${re.flags}`, []];
    if (flags.includes("g")) re.lastIndex = 0;
    for (let result; (result = executePattern(re, s)) && ($push(results, result), flags.includes("g"));)
      stepOverEmpty(re, result, s, flags);
    let [out, from] = ["", 0];
    for (const result of results) {
      const [count, text, at] = [toLength(result.length), `${result[0]}`, clamp(result.index, s.length)];
      const match = [text];
      for (let n = 1, part; n < count; n++) $push(match, (part = result[n]) === undefined ? part : `${part}`);
      const { groups } = result;
      if (typeof how === "string") $define(match, "groups", groups === undefined ? groups : toObject(groups));
      else ($push(match, at), $push(match, s), groups !== undefined && $push(match, groups));
      const piece = typeof how === "string" ? substitute(how, match, at, s) : `${how(...match)}`;
      if (at >= from) [out, from] = [out + s.slice(from, at) + piece, at + text.length];
    }
    return out + s.slice(from);
  },
  search(re, s) {
    "use shared";
    const before = re.lastIndex;
    if (!Object.is(before, 0)) re.lastIndex = 0;
    const result = executePattern(re, s);
    if (!Object.is(re.lastIndex, before)) re.lastIndex = before;
    return result ? result.index : -1;
  },
  split(re, s, limit) {
    "use shared";
    const [C, flags, out] = [speciesOfClass(re.constructor, RegExp), `${re.flags}`, []];
    const splitter = new C(re, flags.includes("y") ? flags : `${flags}y`);
    if (C === RegExp) noteCopy(re, splitter);
    const most = limit === undefined ? Infinity : limit >>> 0;
    if (!most || (!s && executePattern(splitter, s))) return out;
    let from = 0;
    for (let at = 0; at < s.length;) {
      const result = ((splitter.lastIndex = at), executePattern(splitter, s));
      const end = result ? clamp(splitter.lastIndex, s.length) : from;
      if (end === from) at = behindCharacter(s, at, flags);
      else {
        if (($push(out, s.slice(from, at)), out.length === most)) return out;
        for (let n = 1, count = toLength(result.length); n < count; n++)
          if (($push(out, result[n]), out.length === most)) return out;
        at = from = end;
      }
    }
    return ($push(out, s.slice(from)), out);
  },
};
const plainText = x => `${x}`;
/** Converting an object may change the pattern. */
const isInert = x => !$is(x, "object") || typeof x === "function";
for (const name of ["match", "matchAll", "replace", "replaceAll", "search", "split"]) {
  const short = name === "replaceAll" ? "replace" : name;
  const [plain, key, byProtocol] = [__implementation(String.prototype[name]), Symbol[short], BY_PROTOCOL[short]];
  const [needsGlobal, makesPattern] = [name.endsWith("All"), /match|search/.test(name)];
  const [notObject, notGlobal] = [
    `RegExp.prototype.@@${name} requires that |this| be an Object`,
    `String.prototype.${name} argument must not be a non-global regular expression`,
  ];
  if (!followsProtocol()) continue;
  if (name === short)
    __native(RegExp.prototype[key], function (text, other) {
      const s = $is(this, "object") ? `${text}` : throwTypeError(notObject);
      return !needsGlobal && isPlainPattern(this) && isInert(other)
        ? $call(plain, s, this, other)
        : byProtocol($any(this), s, $any(other));
    });
  const slowly = function (text, target, other) {
    "use shared";
    "use rare";
    if (needsGlobal && isRegExp(target) && !textOf(target.flags).includes("g")) throwTypeError(notGlobal);
    const method = $is(target, "object") ? target[key] : undefined;
    if (method != null) return makesPattern ? $call(method, target, text) : $call(method, target, text, other);
    const s = `${text}`;
    if (!makesPattern) return $call(plain, s, target instanceof RegExp ? `${target}` : target, other);
    return $any(new RegExp(target === undefined ? "" : `${target}`, needsGlobal ? "g" : ""))[key](s);
  };
  __native(
    String.prototype[name],
    function (target, other) {
      const isUsual = $is(target, "object")
        ? typeof this === "string" && isPlainPattern(target) && isInert(other)
        : !makesPattern || !patternsChanged;
      return isUsual ? $call(plain, this, target, other) : slowly($any(this), $any(target), $any(other));
    },
    "%coercible",
  );
}
if (followsProtocol())
  __native(RegExp.prototype.test, function (input) {
    const s = $is(this, "object")
      ? `${input}`
      : throwTypeError("RegExp.prototype.test requires that |this| be an Object");
    return isPlainPattern(this) ? advance(this, s) : !!executePattern($any(this), s);
  });
__native(RegExp.prototype.toString, function () {
  return `/${objectOnly(this).source}/${this.flags}`;
});
__native(RegExp.prototype.__lookupGetter__("flags"), function () {
  if (isPlainPattern(this)) return this.$$pattern.flags;
  if (!$is(this, "object")) throwTypeError("The RegExp.prototype.flags getter can only be called on an object");
  let flags = "";
  for (let n = 0; n < 8; n++) if ($any(this)[FLAG_NAMES[n]]) flags += "dgimsuvy".charAt(n);
  return flags;
});
/** `re` is the new object, unless this is a call. */
function patternByProtocol(re, given, flags) {
  "use shared";
  "use rare";
  const [seemsPattern, isNew] = [isRegExp(given), $is(re, "object")];
  if (!isNew && seemsPattern && flags === undefined && given.constructor === RegExp) return given;
  let source = given;
  if ($hasOwn(given, "$$pattern"))
    [source, flags] = [given.$$pattern.source, flags === undefined ? given.$$pattern.flags : flags];
  else if (seemsPattern) [source, flags] = [given.source, flags === undefined ? given.flags : flags];
  const pattern = patternOfText(source, flags);
  return isNew ? ((re.$$pattern = pattern), startPattern(re), re) : regExpLiteral(pattern);
}
implement(RegExp.prototype, {
  compile(source, flags) {
    if ($prototypeOf(this) !== RegExp.prototype)
      throwTypeError("|this| RegExp object's legacy features are not enabled");
    if (isPattern(source) && flags !== undefined)
      throwTypeError("Cannot supply flags when constructing one RegExp from another.");
    this.$$pattern = isPattern(source) ? source.$$pattern : patternOfText(source, flags);
    const before = this.$$lastIndex;
    (startPattern(this), (this.$$lastIndex = before));
    if (exposesObjects && exposedIds.has(this))
      engine("recompiled", exposedIds.get(this), this.$$pattern.source, this.$$pattern.flags);
    return (setLastIndex(this, 0), this);
  },
});
