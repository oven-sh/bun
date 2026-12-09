"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, isText, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, USIZE_MAX, orderOf } from "../../../../rust/core.ts";
import { saturatingAddU64 } from "../../../../rust/integers.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { Vec, pinned, roomy } from "../../../../rust/vec.ts";
import { bitOf, ch, int, letters, u64 } from "dough";
import { SlicedString, versionTypeParseUtf8 } from "../../../ahead.ts";
import { handleOom } from "../../../bun-core/global.ts";
import {
  containsChar,
  immutableCountChar,
  immutableLastIndexOfChar,
  indexOf,
  indexOfCharUsize,
  orderUtf16,
  splitAny,
} from "../../../bun-core/string/immutable.ts";
import { localeCompare } from "../../../bun-core/string/immutable/icu-collation.ts";
import { type JsLines, jsLines, jsLinesNext, jsWhitespaceLen, jsWhitespaceLenBack } from "../../../bun-core/string/immutable/whitespace.ts";
import { applyPermutationInPlace, identity, mergeSortSliceBy } from "../../../collections/index-sort.ts";
import { OfBuf, OfBytes4 } from "../../../common/manuals.ts";
import { Kind } from "../parser.ts";
import {
  AS_IS,
  Context,
  type Document,
  type Member,
  type Over,
  OverKind,
  type Plugin,
  SORTED,
  sortBy,
  sortKeys,
} from "../sort-package-json.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Group } from "../../../semver/intersects.ts";
import { type List, type Query, parse } from "../../../semver/semver-query.ts";
import { type Comparator, Op } from "../../../semver/semver-range.ts";
import type { VersionType } from "../../../semver/version.ts";

const URL: Over = { kind: OverKind.Keys, first: ["type", "url"], second: [] };

const PERSON: Over = { kind: OverKind.Keys, first: ["name", "email", "url"], second: [] };

const BINARY: Over = { kind: OverKind.Keys, first: ["module_name", "module_path", "remote_path", "package_name", "host"], second: [] };

const WORKSPACES: Over = {
  kind: OverKind.Keys,
  first: ["packages", "catalog"],
  second: [
    ["packages", { kind: OverKind.UniqueSorted }],
    ["catalog", { kind: OverKind.Dependencies }],
  ],
};

const DEV_ENGINES: Over = {
  kind: OverKind.In,
  value: [["packageManager", { kind: OverKind.Keys, first: ["name", "version", "onFail"], second: [] }]],
};

const WIREIT_SCRIPT: Over = {
  kind: OverKind.Keys,
  first: ["command", "dependencies", "files", "output"],
  second: [
    ["dependencies", { kind: OverKind.Each, value: boxed<Over>({ kind: OverKind.Keys, first: ["script", "cascade"], second: [] }) }],
    ["env", { kind: OverKind.Values, value: boxed<Over>({ kind: OverKind.Keys, first: ["external", "default"], second: [] }) }],
    ["service", { kind: OverKind.Keys, first: ["readyWhen"], second: [["readyWhen", SORTED]] }],
  ],
};

/** From the `git-hooks-list` package, version 4.2.1. */
const GIT_HOOKS: Over = {
  kind: OverKind.Keys,
  first: [
    "applypatch-msg",
    "pre-applypatch",
    "post-applypatch",
    "pre-commit",
    "pre-merge-commit",
    "prepare-commit-msg",
    "commit-msg",
    "post-commit",
    "pre-rebase",
    "post-checkout",
    "post-merge",
    "pre-push",
    "pre-receive",
    "update",
    "proc-receive",
    "post-receive",
    "post-update",
    "reference-transaction",
    "push-to-checkout",
    "pre-auto-gc",
    "post-rewrite",
    "sendemail-validate",
    "fsmonitor-watchman",
    "p4-changelist",
    "p4-prepare-changelist",
    "p4-post-changelist",
    "p4-pre-submit",
    "post-index-change",
  ],
  second: [],
};

export const ESLINT_KEYS: Lasting<string[]> = [
  "files",
  "excludedFiles",
  "env",
  "parser",
  "parserOptions",
  "settings",
  "plugins",
  "extends",
  "rules",
  "overrides",
  "globals",
  "processor",
  "noInlineConfig",
  "reportUnusedDisableDirectives",
];

export const ESLINT_PROPERTIES: Lasting<[string, Over][]> = [
  ["env", SORTED],
  ["globals", SORTED],
  ["overrides", { kind: OverKind.Each, value: boxed<Over>({ kind: OverKind.EslintConfig }) }],
  ["parserOptions", SORTED],
  ["rules", { kind: OverKind.EslintRules }],
  ["settings", SORTED],
];

export const PRETTIER_OVERRIDES: Lasting<[string, Over][]> = [
  ["overrides", { kind: OverKind.Each, value: boxed<Over>({ kind: OverKind.Keys, first: [], second: [["options", SORTED]] }) }],
];

export const PNPM_KEYS: Lasting<string[]> = [
  "peerDependencyRules",
  "neverBuiltDependencies",
  "onlyBuiltDependencies",
  "onlyBuiltDependenciesFile",
  "allowedDeprecatedVersions",
  "allowNonAppliedPatches",
  "updateConfig",
  "auditConfig",
  "requiredScripts",
  "supportedArchitectures",
  "overrides",
  "patchedDependencies",
  "packageExtensions",
];

/** The known keys, in order. */
const FIELDS: Lasting<[string, Over][]> = [
  ["$schema", AS_IS],
  ["name", AS_IS],
  ["displayName", AS_IS],
  ["version", AS_IS],
  ["stableVersion", AS_IS],
  ["private", AS_IS],
  ["description", AS_IS],
  ["categories", { kind: OverKind.Unique }],
  ["keywords", { kind: OverKind.Unique }],
  ["homepage", AS_IS],
  ["bugs", { kind: OverKind.Keys, first: ["url", "email"], second: [] }],
  ["repository", URL],
  ["funding", URL],
  ["license", URL],
  ["qna", AS_IS],
  ["author", PERSON],
  ["maintainers", { kind: OverKind.Each, value: boxed<Over>(PERSON) }],
  ["contributors", { kind: OverKind.Each, value: boxed<Over>(PERSON) }],
  ["publisher", AS_IS],
  ["sideEffects", AS_IS],
  ["type", AS_IS],
  ["imports", AS_IS],
  ["exports", { kind: OverKind.Exports }],
  ["main", AS_IS],
  ["svelte", AS_IS],
  ["umd:main", AS_IS],
  ["jsdelivr", AS_IS],
  ["unpkg", AS_IS],
  ["module", AS_IS],
  ["source", AS_IS],
  ["jsnext:main", AS_IS],
  ["browser", AS_IS],
  ["react-native", AS_IS],
  ["types", AS_IS],
  ["typesVersions", AS_IS],
  ["typings", AS_IS],
  ["style", AS_IS],
  ["example", AS_IS],
  ["examplestyle", AS_IS],
  ["assets", AS_IS],
  ["bin", SORTED],
  ["man", AS_IS],
  ["directories", { kind: OverKind.Keys, first: ["lib", "bin", "man", "doc", "example", "test"], second: [] }],
  ["files", { kind: OverKind.Unique }],
  ["workspaces", WORKSPACES],
  ["binary", BINARY],
  ["scripts", { kind: OverKind.Scripts }],
  ["betterScripts", { kind: OverKind.Scripts }],
  ["wireit", { kind: OverKind.Values, value: boxed<Over>(WIREIT_SCRIPT) }],
  ["l10n", AS_IS],
  ["contributes", SORTED],
  ["activationEvents", { kind: OverKind.Unique }],
  ["husky", { kind: OverKind.In, value: [["hooks", GIT_HOOKS]] }],
  ["simple-git-hooks", GIT_HOOKS],
  ["pre-commit", AS_IS],
  ["commitlint", SORTED],
  ["lint-staged", AS_IS],
  ["nano-staged", AS_IS],
  ["config", SORTED],
  ["nodemonConfig", SORTED],
  ["browserify", SORTED],
  ["babel", SORTED],
  ["browserslist", AS_IS],
  ["xo", SORTED],
  ["prettier", { kind: OverKind.PrettierConfig }],
  ["eslintConfig", { kind: OverKind.EslintConfig }],
  ["eslintIgnore", AS_IS],
  ["npmpkgjsonlint", SORTED],
  ["npmPackageJsonLintConfig", SORTED],
  ["npmpackagejsonlint", SORTED],
  ["release", SORTED],
  ["remarkConfig", SORTED],
  ["stylelint", AS_IS],
  ["ava", SORTED],
  ["jest", SORTED],
  ["jest-junit", SORTED],
  ["jest-stare", SORTED],
  ["mocha", SORTED],
  ["nyc", SORTED],
  ["c8", SORTED],
  ["tap", SORTED],
  ["oclif", { kind: OverKind.Deep, value: [] }],
  ["resolutions", SORTED],
  ["overrides", { kind: OverKind.Dependencies }],
  ["dependencies", { kind: OverKind.Dependencies }],
  ["devDependencies", { kind: OverKind.Dependencies }],
  ["dependenciesMeta", { kind: OverKind.DependenciesMeta }],
  ["peerDependencies", { kind: OverKind.Dependencies }],
  ["peerDependenciesMeta", { kind: OverKind.Deep, value: [] }],
  ["optionalDependencies", { kind: OverKind.Dependencies }],
  ["bundledDependencies", { kind: OverKind.UniqueSorted }],
  ["bundleDependencies", { kind: OverKind.UniqueSorted }],
  ["extensionPack", { kind: OverKind.UniqueSorted }],
  ["extensionDependencies", { kind: OverKind.UniqueSorted }],
  ["flat", AS_IS],
  ["packageManager", AS_IS],
  ["engines", SORTED],
  ["engineStrict", SORTED],
  ["devEngines", DEV_ENGINES],
  ["volta", { kind: OverKind.Keys, first: ["node", "npm", "yarn"], second: [] }],
  ["languageName", AS_IS],
  ["os", AS_IS],
  ["cpu", AS_IS],
  ["preferGlobal", SORTED],
  ["publishConfig", SORTED],
  ["icon", AS_IS],
  ["badges", { kind: OverKind.Each, value: boxed<Over>({ kind: OverKind.Keys, first: ["description", "url", "href"], second: [] }) }],
  ["galleryBanner", SORTED],
  ["preview", AS_IS],
  ["markdown", AS_IS],
  ["pnpm", { kind: OverKind.PnpmConfig }],
];

/** `defaultNpmScripts` */
const NPM_SCRIPTS: Lasting<Bytes[]> = [
  letters("install"),
  letters("pack"),
  letters("prepare"),
  letters("publish"),
  letters("restart"),
  letters("shrinkwrap"),
  letters("start"),
  letters("stop"),
  letters("test"),
  letters("uninstall"),
  letters("version"),
];

export function context(document: Document, plugin: Pinned<Plugin>): Context {
  "use inline";
  // How `Array.prototype.sort` compares strings.
  return new Context(
    document,
    FIELDS,
    plugin.first.all(),
    /* byName */ orderUtf16,
    /* sortsScripts */ false,
    sortsDependenciesLikeNpm(document, plugin),
    hasSequentialScript(document),
  );
}

/** `shouldSortDependenciesLikeNpm`: npm sorts names with `localeCompare`, Yarn and pnpm by code unit. */
function sortsDependenciesLikeNpm(document: Document, plugin: Pinned<Plugin>): boolean {
  const documentLetters = document.get(0, letters("packageManager"));
  const manager = documentLetters !== null ? document.string(documentLetters) : null;
  if (manager !== null) return startsWithText(cowDeref_U8s(manager), "npm@");
  const letters2 = document.get(0, letters("devEngines"));
  const engine = letters2 !== null ? document.get(letters2, letters("packageManager")) : null;
  const value = engine !== null ? document.get(engine, letters("name")) : null;
  if (value !== null && document.isTruthy(value)) {
    const cow = document.string(value);
    return cow !== null && isText(cowDeref_U8s(cow), "npm");
  }
  const documentValue = document.get(0, letters("pnpm"));
  const x = documentValue !== null && document.isTruthy(documentValue) ? documentValue : null;
  if (x !== null) return false;
  const letters3 = document.get(0, letters("engines"));
  const value2 = letters3 !== null ? document.get(letters3, letters("npm")) : null;
  const x2 = value2 !== null && document.isTruthy(value2) ? value2 : null;
  return x2 !== null || !plugin.hasYarnOrPnpmFiles;
}

/** `sortDependencies` */
export function sortDependencies(members: Lasting<Member[]>, context: Pinned<Context>): void {
  "use inline";
  if (context.sortsDependenciesLikeNpm) {
    sortBy(members, localeCompare);
    return;
  }
  sortKeys(members, [], context);
}

/** `sortObjectByIdent`: `a@1` is the package `a`. */
export function sortByPackageName(members: Lasting<Member[]>): void {
  sortBy(members, (a, b) => orderUtf16(packageName(a), packageName(b)));
}

function packageName(ident: Bytes): Bytes {
  "use inline";
  const from = bitOf(startsWithText(ident, "@"));
  const at = indexOfCharUsize(cut(ident, from), ch("@"));
  if (at !== null) return cut(ident, 0, from + at);
  return ident;
}

/** A version, and the text that its prerelease tag points into. */
class Lowest implements Value {
  constructor(
    readonly text: Inline<Pinned<Buf>>,
    readonly version: VersionType<u64>,
  ) {}

  static parse(text: Pinned<Buf>): Pinned<Lowest> | null {
    "use inline";
    const parsed = pinned(versionTypeParseUtf8(text.bytes()));
    const version = parsed.version.min();
    return parsed.valid ? new Lowest(text.moved(), version) : null;
  }

  order(this: Pinned<Lowest>, other: Pinned<Lowest>): int {
    "use inline";
    return this.version.orderWithoutBuild(other.version, this.text.bytes(), other.text.bytes());
  }
}

/** `semver.minVersion(range)`. `null` where that throws or returns `null`. */
function minVersion(range: Bytes): Pinned<Lowest> | null {
  const iterator = splitAny(range, letters(" \t\n\r\u000b\f"));
  const all = pinned(new Vec<Bytes>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.length === 0) continue;
    all.push(next);
  }
  const raw = pinned(new Buf());
  let isFirst = true;
  for (const item of all.all()) {
    if (!isFirst) raw.push(ch(" "));
    isFirst = false;
    raw.add(item);
  }
  const group = handleOom<Pinned<Group>>(parse(raw.bytes(), SlicedString.init(raw.bytes(), raw.bytes())));
  if (group.hasSkipped()) return null;
  let zero: Pinned<Lowest> | null = null;
  for (const item of [letters("0.0.0"), letters("0.0.0-0")] as const) {
    const it = Lowest.parse(Buf.of(item));
    if (it === null) continue;
    if (group.satisfies(it.version, raw.bytes(), it.text.bytes())) {
      zero = it;
      break;
    }
  }
  if (zero !== null) return zero;
  let lowest: Pinned<Lowest> | null = null;
  let alternative: Pinned<List> | null = group.head;
  for (;;) {
    if (alternative === null) break;
    // A version that satisfies all comparators is at least the highest of their lower bounds.
    let highest: Pinned<Lowest> | null = null;
    let next: Pinned<Query> | null = alternative.head;
    for (;;) {
      if (next === null) break;
      const comparators: Lasting<Comparator[]> = [next.range.left, next.range.right];
      for (const comparator of comparators) {
        const op = comparator.op;
        if (!(op === Op.Eql || op === Op.Gte || op === Op.Gt)) continue;
        const isAbove = comparator.op === Op.Gt;
        const version = comparator.version;
        const prerelease = version.tag.pre.slice(raw.bytes());
        const patch = isAbove && prerelease.length === 0 ? saturatingAddU64(version.patch, 1n) : version.patch;
        const text = pinned(Buf.ofText(`${version.major}.${version.minor}.${patch}`));
        if (prerelease.length !== 0) {
          text.push(ch("-"));
          text.add(prerelease);
          text.add(isAbove ? letters(".0") : NOTHING);
        }
        const end = Lowest.parse(text);
        if (end === null) return null;
        if (highest === null || end.order(highest) > 0) highest = end;
      }
      next = next.next;
    }
    if (highest !== null) {
      if (lowest === null || lowest.order(highest) > 0) lowest = highest as Pinned<Lowest> | null;
    }
    alternative = alternative.next;
  }
  return lowest !== null && group.satisfies(lowest.version, raw.bytes(), lowest.text.bytes()) ? lowest : null;
}

/**
 * `sortObjectBySemver`, for `pnpm.overrides`: `a@1>b` comes before `a@2`. `members` are sorted by name.
 *
 * The package ignores everything after the first `>`, so to it `a@>=1` has no range, like `a`. When it compares two
 * such keys, it always reports the first argument as smaller. V8's sort always passes the later element first, so they
 * end up reversed.
 */
export function sortByVersion(members: Lasting<Member[]>): void {
  const selectors = pinned(roomy<Selector>(members.length));
  for (let index = 0; index < members.length; index++) {
    const member = members[index];
    const key = cowDeref_U8s(member.key);
    const end = indexOfCharUsize(key, ch(">")) ?? key.length;
    const at = immutableLastIndexOfChar(cut(key, 0, end), ch("@"));
    let name: Bytes;
    let range: Bytes;
    if (at === null || (at !== null && at === 0)) {
      name = key;
      range = NOTHING;
    } else {
      name = cut(key, 0, at);
      range = cut(key, at + 1, end);
    }
    const lowest2 = range.length !== 0 ? minVersion(range) : undefined;
    const lowest = lowest2 !== undefined ? lowest2 : null;
    const x = range.length === 0;
    const rank = x ? 0 : !x && lowest !== null ? 1 : 2;
    let previous: Member | null;
    if (index >= 1) {
      const at = index - 1;
      previous = at < members.length ? members[at] : null;
    } else {
      previous = null;
    }
    let firstIndex: usize;
    done: {
      if (previous !== null && selectors.length > 0) {
        const selector = selectors.room[selectors.length - 1];
        if (isSame(cowDeref_U8s(previous.key), cowDeref_U8s(member.key))) {
          firstIndex = selector.firstIndex;
          break done;
        }
      }
      firstIndex = index;
    }
    selectors.push(new Selector(name, rank, lowest, firstIndex));
  }
  const order = pinned(identity(members.length));
  mergeSortSliceBy<u32>(order.all(), (given, given2) => {
    if (!(given < selectors.length && given2 < selectors.length)) return 0;
    const a = selectors.room[given];
    const b = selectors.room[given2];
    const order2 = localeCompare(a.name, b.name);
    const order3 = order2 !== 0 ? order2 : orderOf(a.rank, b.rank);
    const x =
      order3 !== 0
        ? order3
        : a.lowest !== null && b.lowest !== null
          ? a.lowest.order(b.lowest)
          : a.rank === 0
            ? orderOf(b.firstIndex, a.firstIndex)
            : 0;
    return x;
  });
  applyPermutationInPlace(members, order.all());
}

/** `parseNameAndVersionRange`, with the lowest version of the range. */
class Selector implements Value {
  constructor(
    readonly name: Bytes,
    /** 0: no range. 1: a valid range. 2: an invalid one. */
    readonly rank: u8,
    readonly lowest: Pinned<Lowest> | null,
    /** The index of the first member that has this key. */
    readonly firstIndex: usize,
  ) {}
}

/**
 * `runSRegExp.test(line)`, for text without line breaks:
 * `/(?<=^|[\s&;<>|(])(?:run-s|npm-run-all2? .*(?:--sequential|--serial|-s))(?=$|[\s&;<>|)])/`
 */
function runsInSequence(line: Bytes): boolean {
  let from: usize = 0;
  const next = (): usize | null => {
    const x = from;
    if (from > line.length) return null;
    const index = indexOf(cut(line, from), letters("run-s"));
    if (index === null) return null;
    const at = x + index;
    from = at + 1;
    return at;
  };
  let found: boolean = false;
  for (let at = next(); at !== null; at = next()) {
    const before = cut(line, 0, at);
    if (!(
      before.length === 0 ||
      (before.length > 0 &&
        (before[before.length - 1] === 38 ||
          before[before.length - 1] === 59 ||
          before[before.length - 1] === 60 ||
          before[before.length - 1] === 62 ||
          before[before.length - 1] === 124 ||
          before[before.length - 1] === 40)) ||
      jsWhitespaceLenBack(before) > 0
    ))
      continue;
    const at2 = at + 5;
    const after = cut(line, at2);
    if (
      after.length === 0 ||
      (after.length > 0 &&
        (after[0] === 38 || after[0] === 59 || after[0] === 60 || after[0] === 62 || after[0] === 124 || after[0] === 41)) ||
      jsWhitespaceLen(after) > 0
    ) {
      found = true;
      break;
    }
  }
  if (found) return true;
  // The first match has the most text after it.
  let from2: usize = 0;
  const next2 = (): usize | null => {
    const x = from2;
    if (from2 > line.length) return null;
    const index = indexOf(cut(line, from2), letters("npm-run-all"));
    if (index === null) return null;
    const at = x + index;
    from2 = at + 1;
    return at;
  };
  let arguments_: usize | null = null;
  for (let at = next2(); at !== null; at = next2()) {
    const before = cut(line, 0, at);
    if (!(
      before.length === 0 ||
      (before.length > 0 &&
        (before[before.length - 1] === 38 ||
          before[before.length - 1] === 59 ||
          before[before.length - 1] === 60 ||
          before[before.length - 1] === 62 ||
          before[before.length - 1] === 124 ||
          before[before.length - 1] === 40)) ||
      jsWhitespaceLenBack(before) > 0
    ))
      continue;
    const rest = cut(line, at + 11);
    const rest2 = stripPrefix(rest, "2") ?? rest;
    if (startsWithText(rest2, " ")) {
      arguments_ = line.length - rest2.length + 1;
      break;
    }
  }
  if (arguments_ === null) return false;
  const all: Lasting<Bytes[]> = [letters("--sequential"), letters("--serial"), letters("-s")];
  let holds: boolean = false;
  for (const item of all) {
    let from2: usize = arguments_;
    const next = (): usize | null => {
      // The offsets of `word` in `line`, starting at `from`.
      const x = from2;
      if (from2 > line.length) return null;
      const index = indexOf(cut(line, from2), item);
      if (index === null) return null;
      const at = x + index;
      from2 = at + 1;
      return at;
    };
    let holds2: boolean = false;
    for (let item2 = next(); item2 !== null; item2 = next()) {
      const at = item2 + item.length;
      const after = cut(line, at);
      if (
        after.length === 0 ||
        (after.length > 0 &&
          (after[0] === 38 || after[0] === 59 || after[0] === 60 || after[0] === 62 || after[0] === 124 || after[0] === 41)) ||
        jsWhitespaceLen(after) > 0
      ) {
        holds2 = true;
        break;
      }
    }
    if (holds2) {
      holds = true;
      break;
    }
  }
  return holds;
}

/** `hasSequentialScript`: some script runs others in source order, like `run-s build:*`. */
function hasSequentialScript(document: Document): boolean {
  const dependencies = document.get(0, letters("devDependencies"));
  if (
    !(dependencies !== null && document.get(dependencies, letters("npm-run-all")) !== null) &&
    !(dependencies !== null && document.get(dependencies, letters("npm-run-all2")) !== null)
  )
    return false;
  const all: Lasting<Bytes[]> = [letters("scripts"), letters("betterScripts")];
  let found: boolean = false;
  for (const item of all) {
    const scripts = document.get(0, item);
    if (scripts === null) continue;
    const names = bitOf(document.kind(scripts) === Kind.Object);
    const end = scripts < document.nodes.length ? document.nodes[scripts].next : 0;
    let at: u32 = (scripts + 1) >>> 0;
    const next = (): u32 | null => {
      const child = at;
      const at2 = at;
      if (!(at2 < document.nodes.length && at < end)) return null;
      at = document.nodes[at2].next;
      return child;
    };
    const step = 1 + names;
    let holds: boolean = false;
    let count = 0;
    let count2 = 0;
    for (let command = next(); command !== null; command = next()) {
      if (!(count2++ >= names)) continue;
      if (!(count++ % step === 0)) continue;
      const it = document.string(command);
      if (it !== null) {
        if (containsChar(cowDeref_U8s(it), ch("*"))) {
          const ref: Gc<Ref<JsLines>> = new Ref<JsLines>(jsLines(cowDeref_U8s(it)));
          let holds2: boolean = false;
          for (let refNext = jsLinesNext(ref); refNext !== null; refNext = jsLinesNext(ref)) {
            if (runsInSequence(refNext)) {
              holds2 = true;
              break;
            }
          }
          if (holds2) {
            holds = true;
            break;
          }
        }
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/** The order of `sortScriptNames`: `a:b` is in the group `a`, which comes before `a-b`. */
function compareScriptNames(a: Bytes, b: Bytes): int {
  // Where the group's name ends, and where the rest starts after the colon.
  let name: Bytes = a;
  let name2: Bytes = b;
  for (;;) {
    const at = indexOfCharUsize(name, ch(":"));
    const x: [usize, usize | null] = at === null || (at !== null && at === 0) ? [name.length, null] : [at, at + 1];
    const at2 = indexOfCharUsize(name2, ch(":"));
    const x2: [usize, usize | null] = at2 === null || (at2 !== null && at2 === 0) ? [name2.length, null] : [at2, at2 + 1];
    const [endOfA, restOfA] = x;
    const [endOfB, restOfB] = x2;
    const order = orderUtf16(cut(name, 0, endOfA), cut(name2, 0, endOfB));
    if (order === 0 && restOfA !== null && restOfB !== null) {
      name = cut(name, restOfA);
      name2 = cut(name2, restOfB);
    } else {
      if (order === 0) {
        const x = restOfA !== null;
        const x2 = restOfB !== null;
        return bitOf(x) - bitOf(x2);
      }
      return order;
    }
  }
}

/** `sortScripts`: sorts by name, with `prea` and `posta` around `a`. For `keepsOrder`, see `hasSequentialScript`. */
export function sortScripts(scripts: Lasting<Member[]>, keepsOrder: boolean): void {
  const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  for (const script of scripts) set.insert(cowDeref_U8s(script.key));
  const prefixable = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  const names = pinned(new Vec<Bytes>());
  names.reserve(scripts.length);
  for (const script of scripts) {
    const f = (script: Member): Bytes => {
      const name = cowDeref_U8s(script.key);
      const omitted = stripPrefix(name, "pre") ?? stripPrefix(name, "post");
      const omitted2 = omitted ?? name;
      let some = NPM_SCRIPTS.some(other => isSame(other, omitted2));
      if (!some) {
        some = set.has(omitted2);
      }
      if (some) {
        prefixable.insert(omitted2);
        return omitted2;
      }
      return name;
    };
    names.push(f(script));
  }
  if (!keepsOrder) mergeSortSliceBy<Bytes>(names.all(), (a, b) => compareScriptNames(a, b));
  // Each script's rank: the first position that mentions it.
  const ranks = pinned(HashMap.default2<Pinned<Buf>, usize, typeof OfBuf>(OfBuf));
  for (const name of names.all()) {
    if (prefixable.has(name)) {
      const name2 = pinned(concat(letters("pre"), name));
      const rank = ranks.rows.keys.length;
      ranks.findOrInsert(name2, rank);
      const name3 = pinned(Buf.of(name));
      const ranksRank = ranks.rows.keys.length;
      ranks.findOrInsert(name3, ranksRank);
      const name4 = pinned(concat(letters("post"), name));
      const rank2 = ranks.rows.keys.length;
      ranks.findOrInsert(name4, rank2);
    } else {
      const name2 = pinned(Buf.of(name));
      const rank = ranks.rows.keys.length;
      ranks.findOrInsert(name2, rank);
    }
  }
  sortBy(scripts, (a, b) => {
    const ranksIsSame = ranks.lookUpBytes(a);
    const x = ranksIsSame !== undefined ? ranksIsSame : USIZE_MAX;
    const isSame2 = ranks.findBytes(b);
    return orderOf(x, isSame2 !== null ? ranks.rows.values.room[isSame2] : USIZE_MAX);
  });
}

/** One level of `sortExports`: paths first, then conditions, with `default` last. */
export function sortExports(members: Lasting<Member[]>): void {
  sortBy(members, (a, b) => {
    return orderOf(
      a.length >= 1 && a[0] === ch(".") ? 0 : isText(a, "default") ? 2 : 1,
      b.length >= 1 && b[0] === ch(".") ? 0 : isText(b, "default") ? 2 : 1,
    );
  });
}

/** Rules without a plugin first, then `a/b`, then `a/b/c`. */
export function sortEslintRules(members: Lasting<Member[]>): void {
  sortBy(members, (a, b) => {
    const order = orderOf(immutableCountChar(a, ch("/")), immutableCountChar(b, ch("/")));
    return order !== 0 ? order : localeCompare(a, b);
  });
}

/** By name, with `overrides` last. */
export function sortPrettierConfig(members: Lasting<Member[]>): void {
  "use inline";
  sortBy(members, (a, b) => {
    const text = isText(a, "overrides");
    const isText2 = isText(b, "overrides");
    const order = bitOf(text) - bitOf(isText2);
    return order !== 0 ? order : orderUtf16(a, b);
  });
}

// From src/format/json/sort_package_json/npm.rs:
// The plugin runs the npm package [`sort-package-json`](https://github.com/keithamus/sort-package-json) (MIT license, Keith
// Cirkel) on the text before Prettier formats it. This is a port of version 3.7.1 of that package, which is what version 3.0.2
// of the plugin installs.
