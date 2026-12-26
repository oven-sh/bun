// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/util.js#L723-L764
const { SafeWeakMap } = require("internal/primordials");

const getGetter = (name: string) => Object.getOwnPropertyDescriptor(RegExp.prototype, name)!.get!;
const getSource = getGetter("source");
const flagGetters = [
  ["d", getGetter("hasIndices")],
  ["g", getGetter("global")],
  ["i", getGetter("ignoreCase")],
  ["m", getGetter("multiline")],
  ["s", getGetter("dotAll")],
  ["u", getGetter("unicode")],
  ["y", getGetter("sticky")],
] as const;

let RegExpFromAnotherRealm: RegExpConstructor | undefined;
function getRegExpFromAnotherRealm() {
  const options: {} = { contextName: "internal" };
  return (RegExpFromAnotherRealm ??= require("node:vm").runInNewContext(
    "RegExp",
    undefined,
    options,
  ) as RegExpConstructor);
}

const crossRealmRegexes = new SafeWeakMap();
function getCrossRealmRegex(regex: RegExp): RegExp {
  const cached = crossRealmRegexes.get(regex);
  if (cached) return cached;

  let flags = "";
  for (let i = 0; i < flagGetters.length; i++) {
    if (flagGetters[i][1].$call(regex)) flags += flagGetters[i][0];
  }
  const crossRealmRegex = new (getRegExpFromAnotherRealm())(getSource.$call(regex), flags);
  crossRealmRegexes.set(regex, crossRealmRegex);
  return crossRealmRegex;
}

function SideEffectFreeRegExpPrototypeExec(regex: RegExp, string: string) {
  return getCrossRealmRegex(regex).exec(string);
}

function SideEffectFreeRegExpPrototypeSymbolReplace(regex: RegExp, string: string, replacement) {
  return getCrossRealmRegex(regex)[Symbol.replace](string, replacement);
}

function SideEffectFreeRegExpPrototypeSymbolSplit(regex: RegExp, string: string, limit?: number) {
  return getCrossRealmRegex(regex)[Symbol.split](string, limit);
}

export default {
  SideEffectFreeRegExpPrototypeExec,
  SideEffectFreeRegExpPrototypeSymbolReplace,
  SideEffectFreeRegExpPrototypeSymbolSplit,
};
