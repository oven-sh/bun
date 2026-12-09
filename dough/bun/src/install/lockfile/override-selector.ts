"use on demand";
"use among threads";
import { stripPrefix, trimAscii } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isText, startsWithText } from "../../../rust/bytes.ts";
import { with2 } from "../../../rust/lists.ts";
import { ch, letters } from "dough";
import { contains, containsChar, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { DependencyVersionTag } from "../../install-types/resolver-hooks.ts";
import { dependencySplitNameAndMaybeVersion, dependencyVersionTagInfer } from "../dependency.ts";

export class PackageSelector implements Value {
  constructor(
    readonly name: Bytes,
    /** Empty when the rule applies to every version of `name`. */
    readonly range: Bytes,
  ) {}
}

export class Selector implements Value {
  unused: u8 = 0;

  constructor(
    readonly parent: PackageSelector | null,
    readonly target: PackageSelector,
  ) {}
}

export const enum SelectorError {
  EmptyName,
  InvalidName,
  TooDeep,
  EmptyRange,
}

function isBareScope(name: Bytes): boolean {
  "use inline";
  return startsWithText(name, "@") && !containsChar(name, ch("/"));
}

export function parsePackageSegment(segment: Bytes): PackageSelector | ThrownOverrideSelectorSelectorError {
  if (segment.length === 0) return new ThrownOverrideSelectorSelectorError(SelectorError.EmptyName);
  const [name, range] = dependencySplitNameAndMaybeVersion(segment);
  if (name.length === 0) return new ThrownOverrideSelectorSelectorError(SelectorError.EmptyName);
  if (isBareScope(name)) return new ThrownOverrideSelectorSelectorError(SelectorError.InvalidName);
  const range2 = range ?? NOTHING;
  // `npm:^1` is the range `^1`. `npm:other` and `npm:other@^1` are aliases and keep the prefix.
  // Unlike `dependency::withoutNpmProtocol`, this also reads `npm:1` and `npm:x` as ranges,
  // because an override key only selects versions and never names a package to fetch.
  const rest = stripPrefix(range2, "npm:");
  const range3 = rest !== null && (rest.length === 0 || dependencyVersionTagInfer(rest) === DependencyVersionTag.Npm) ? rest : range2;
  if (range3.length === 0 && segment.length > name.length) return new ThrownOverrideSelectorSelectorError(SelectorError.EmptyRange);
  return new PackageSelector(name, range3);
}

export function parseSelector(key: Bytes): Pinned<Selector> | ThrownOverrideSelectorSelectorError {
  if (startsWithText(key, "//")) return new Selector(null, new PackageSelector(key, NOTHING));
  const delimiter = pnpmDelimiter(key);
  if (delimiter !== null) {
    const result = parsePnpm(key, delimiter);
    if (result instanceof ThrownOverrideSelectorSelectorError) return result;
    return result;
  }
  const result = parseYarnPath(key);
  if (result instanceof ThrownOverrideSelectorSelectorError) return result;
  return result;
}

/**
 * Finds pnpm's `parent>child` delimiter (`/[^ |@]>/`): the first `>` that doesn't come after a
 * space, `|`, `@`, or the `:` in Yarn's `name@npm:>=1`.
 */
function pnpmDelimiter(key: Bytes): usize | null {
  let from: usize = 1;
  while (from < key.length) {
    const index = indexOfCharUsize(cut(key, from), ch(">"));
    if (index === null) return null;
    const i = from + index;
    const item = key[i - 1];
    if (item === ch(" ") || item === ch("|") || item === ch("@") || item === ch(":")) from = i + 1;
    else return i;
  }
  return null;
}

function parsePnpm(key: Bytes, delimiter: usize): Pinned<Selector> | ThrownOverrideSelectorSelectorError {
  const parent = trimAscii(cut(key, 0, delimiter));
  const name = trimAscii(cut(key, delimiter + 1));
  if (name.length === 0) return new ThrownOverrideSelectorSelectorError(SelectorError.EmptyName);
  if (pnpmDelimiter(name) !== null) return new ThrownOverrideSelectorSelectorError(SelectorError.TooDeep);
  const parent2 = parsePackageSegment(parent);
  if (parent2 instanceof ThrownOverrideSelectorSelectorError) return parent2;
  const target = parsePackageSegment(name);
  if (target instanceof ThrownOverrideSelectorSelectorError) return target;
  return new Selector(parent2, target);
}

/** Next `/`-delimited token of `key` starting at `pos`, and the position after its delimiter. */
function nextToken(key: Bytes, pos: usize): [Bytes, usize | null] {
  "use inline";
  const i = indexOfCharUsize(cut(key, pos), ch("/"));
  if (i !== null) return [cut(key, pos, pos + i), pos + i + 1];
  return [cut(key, pos), null];
}

function parseYarnPath(key: Bytes): Pinned<Selector> | ThrownOverrideSelectorSelectorError {
  let segments: [Bytes, Bytes] = [NOTHING, NOTHING];
  let count: usize = 0;
  let cursor: usize | null = 0;
  for (;;) {
    const start = cursor;
    if (start === null) break;
    const keyNextToken = nextToken(key, start);
    const [token, next] = keyNextToken;
    cursor = next;
    if (token.length === 0) return new ThrownOverrideSelectorSelectorError(SelectorError.EmptyName);
    if (isText(token, "**")) {
      if (next === null) return new ThrownOverrideSelectorSelectorError(SelectorError.EmptyName);
      continue;
    }
    let end: usize = start + token.length;
    if (startsWithText(token, "@")) {
      if (next === null) return new ThrownOverrideSelectorSelectorError(SelectorError.InvalidName);
      const [name, after] = nextToken(key, next);
      cursor = after;
      if (name.length === 0) return new ThrownOverrideSelectorSelectorError(SelectorError.EmptyName);
      end = next + name.length;
    }
    // In `name@npm:@scope/other@^1` the `/` is part of the alias target, not a path separator.
    if (contains(cut(key, start, end), letters("@npm:@"))) {
      const restStart = cursor;
      if (restStart !== null) {
        const [rest, after] = nextToken(key, restStart);
        cursor = after;
        end = restStart + rest.length;
      }
    }
    if (count === 2) return new ThrownOverrideSelectorSelectorError(SelectorError.TooDeep);
    segments = with2(segments, count, cut(key, start, end));
    count++;
  }
  if (count === 0) return new ThrownOverrideSelectorSelectorError(SelectorError.EmptyName);
  if (count === 1) {
    const parent = parsePackageSegment(segments[0]);
    if (parent instanceof ThrownOverrideSelectorSelectorError) return parent;
    return new Selector(null, parent);
  }
  const parent = parsePackageSegment(segments[0]);
  if (parent instanceof ThrownOverrideSelectorSelectorError) return parent;
  const target = parsePackageSegment(segments[1]);
  if (target instanceof ThrownOverrideSelectorSelectorError) return target;
  return new Selector(parent, target);
}

export class ThrownOverrideSelectorSelectorError implements Value {
  constructor(readonly error: SelectorError) {}
}
