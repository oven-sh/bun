"use on demand";
"use among threads";
import { type Bytes, bytesNear, isSame, kept } from "../../../rust/bytes.ts";
import { Ref, caught } from "../../../rust/core.ts";
import { formatted } from "../../../rust/formatting.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { letters, subarray, u64 } from "dough";
import { type ArrayIterator, type Expr, arrayIteratorNext } from "../../ast/expr.ts";
import type { Log, Source } from "../../ast/index.ts";
import { escapeControlCharsFmt_BStr } from "../../bun-core/fmt.ts";
import { ThrownStr } from "../../format/markdown/ast.ts";
import {
  BEHAVIOR_OPTIONAL,
  BEHAVIOR_PEER,
  BEHAVIOR_PROD,
  type Behavior,
  type Dependency,
  DependencyVersionTag,
  behaviorIsOptionalPeer,
  behaviorIsPeer,
} from "../../install-types/resolver-hooks.ts";
import { dependencyVersionTagInfer, isRemoteTarball, parseWithTag, trimLiteral } from "../dependency.ts";
import { ThrownOverrideSelectorSelectorError, parsePackageSegment } from "./override-selector.ts";
import { SlicedString, builderStringHash, stringSlice } from "../../semver/index.ts";
import type { Group } from "../../semver/intersects.ts";
import { parseIncludingPrerelease } from "../../semver/semver-query.ts";
import type { VersionType } from "../../semver/version.ts";

export class PackageExtensions implements Value {
  constructor(
    /** From package.json, on every install. Not saved. */
    readonly rules: Inline<Pinned<Records<Rule>>>,
    /** What the extensions changed in this lockfile's packages. Saved in the lockfile. */
    readonly applied: Inline<Pinned<Vec<Applied>>>,
  ) {}

  become(this: Pinned<PackageExtensions>, other: PackageExtensions): void {
    this.rules.become(other.rules);
    this.applied.become(other.applied);
  }

  moved(): PackageExtensions {
    return new PackageExtensions(this.rules.moved(), this.applied.moved());
  }

  static default(): PackageExtensions {
    "use inline";
    return new PackageExtensions(new Records<Rule>(), new Vec<Applied>());
  }

  isEmpty(this: Pinned<PackageExtensions>): boolean {
    "use inline";
    return this.rules.length === 0 && this.applied.length === 0;
  }

  /** Returns true if a rule adds a dependency that is written as `specifier`. */
  hasSpecifier(this: Pinned<PackageExtensions>, specifier: Bytes): boolean {
    const all = this.rules.all();
    let found: boolean = false;
    outer: for (const item of all) {
      for (const edge of item.edges.all()) {
        if (isSame(trimLiteral(edge.literal), specifier)) {
          found = true;
          break outer;
        }
      }
    }
    return found;
  }

  parse(this: Pinned<PackageExtensions>, log: Log, source: Pinned<Source>, rootPackageJson: Expr): void {
    this.rules.length = 0;
    const extensions = rootPackageJson.get(letters("packageExtensions"));
    if (extensions !== null) this.parseRules(log, source, extensions);
  }

  parseRules(this: Pinned<PackageExtensions>, log: Log, source: Pinned<Source>, rules: Expr): void {
    "use cold";
    if (!rules.isObject()) {
      log.addWarning(source, rules.loc, letters('"packageExtensions" expects an object'));
      return;
    }
    rules.forEachProperty((key, keyLoc, value) => {
      const rule = caught((): Pinned<Rule> => Rule.parse(key, value), ThrownStr);
      if (!(rule instanceof ThrownStr)) {
        this.rules.push(rule);
        return;
      }
      const problem = rule.error;
      log.addWarningFmt(
        source,
        keyLoc,
        `Ignored "${formatted(f => escapeControlCharsFmt_BStr(key, f))}" in "packageExtensions": ${problem}`,
      );
    });
  }

  /** Returns the dependencies `packageExtensions` adds to a package, as `(name hash, is peer)`. */
  dependenciesAddedTo(this: Pinned<PackageExtensions>, nameHash: u64, version: VersionType<u64>, buf: Bytes): Vec<[u64, boolean]> {
    const all = Wanted.of(this.rules.all(), nameHash, version, buf).all();
    const vec = pinned(new Vec<[u64, boolean]>());
    vec.reserve(all.length);
    for (const item of all) vec.push([item.edge.nameHash, behaviorIsPeer(item.behavior)]);
    return vec.moved();
  }

  record(this: Pinned<PackageExtensions>, applied: Applied): void {
    "use inline";
    if (!this.applied.all().some(other => other.equals(applied))) this.applied.push(applied);
  }

  /**
   * Reads the records from bun.lock. A record that isn't understood is skipped, so its
   * dependency counts as declared by the package.
   */
  parseApplied(this: Pinned<PackageExtensions>, section: Expr): void {
    "use cold";
    section.forEachProperty((label, given, lists) => {
      const all: Lasting<[Kind, string][]> = [KINDS[0], KINDS[1], KINDS[2]];
      for (const [kind, key] of all) {
        const listsBytesNear = lists.get(bytesNear(key));
        const names = listsBytesNear !== null ? listsBytesNear.asArray() : null;
        if (names === null) continue;
        let names2 = names;
        for (;;) {
          const ref = new Ref<ArrayIterator>(names2);
          const name2 = arrayIteratorNext(ref);
          names2 = ref.value;
          if (name2 === null) break;
          const name = name2.asUtf8StringLiteral();
          if (name !== null) this.record(new Applied(builderStringHash(label), builderStringHash(name), kind));
        }
      }
    });
  }

  /** For bun.lockb. Each record is `[package, name_hash, kind]`. */
  appliedWords(this: Pinned<PackageExtensions>): Vec<u64> {
    "use cold";
    const words = pinned(roomy<u64>(this.applied.length * 3));
    for (const applied of this.applied.all()) words.pushAll(applied.first, applied.second, u64(applied.third));
    return words.moved();
  }

  setAppliedWords(this: Pinned<PackageExtensions>, words: Lasting<u64[]>): void {
    "use cold";
    const count = Math.trunc(words.length / 3);
    for (let i = 0; i < count; i++) {
      const word = subarray(words, i * 3, (i + 1) * 3);
      let found: [Kind, string] | null = null;
      for (const item of [KINDS[0], KINDS[1], KINDS[2]] as const) {
        const kind = item[0];
        if (u64(kind) === word[2]) {
          found = item;
          break;
        }
      }
      if (found !== null) {
        const kind = found[0];
        this.record(new Applied(word[0], word[1], kind));
      }
    }
  }
}

/** `"<name>[@<range>]": { .. }` */
export class Rule implements Value {
  constructor(
    public nameHash: u64,
    /** Empty means every version. */
    public range: Bytes,
    /** At most one that is a peer and one that is not for a name. */
    readonly edges: Inline<Pinned<Records<Edge>>>,
  ) {}

  moved(): Rule {
    return new Rule(this.nameHash, this.range, this.edges.moved());
  }

  become(this: Pinned<Rule>, other: Rule): void {
    this.nameHash = other.nameHash;
    this.range = other.range;
    this.edges.become(other.edges);
  }

  static parse(key: Bytes, value: Expr): Rule {
    const selector = parsePackageSegment(key);
    if (!!(selector instanceof ThrownOverrideSelectorSelectorError)) throw new ThrownStr('expected "name" or "name@range"');
    if (selector.range.length !== 0) {
      const range = semverRange(selector.range);
      if (range === null || range.isEmpty()) throw new ThrownStr('expected a semver range after the "@"');
    }
    if (!value.isObject()) throw new ThrownStr("expected an object");
    const edges = pinned(new Records<Edge>());
    const all: Lasting<[Bytes, u8][]> = [GROUPS[0], GROUPS[1], GROUPS[2]];
    for (const [group, behavior] of all) {
      const rows = value.get(group);
      if (rows === null) continue;
      if (!rows.isObject()) throw new ThrownStr("expected a map of specifiers");
      rows.tryForEachProperty((name, given, literal) => {
        const literal2 = literal.asString();
        if (literal2 === null) throw new ThrownStr("expected a map of specifiers");
        // A path would be read against the extended package, not the project.
        if (name.length === 0 || !isSupportedSpecifier(literal2))
          throw new ThrownStr("expected a version, a tag, a git repository or a tarball URL for every dependency");
        const edge = pinned(Edge.new(name, literal2, behavior));
        const edges2 = edges.all();
        const found =
          edges2.find(item => item.nameHash === edge.nameHash && behaviorIsPeer(item.behavior) === behaviorIsPeer(behavior)) ?? null;
        if (found !== null) {
          // As in a manifest, `optionalDependencies` overrides `dependencies`.
          found.become(edge);
        } else {
          edges.push(edge);
        }
      });
    }
    const meta = value.get(letters("peerDependenciesMeta"));
    if (meta !== null) {
      meta.forEachProperty((name, given, peerMeta) => {
        const peerMetaLetters = peerMeta.get(letters("optional"));
        if ((peerMetaLetters !== null ? peerMetaLetters.asBool() : null) !== true) return;
        const nameHash = builderStringHash(name);
        const other = edges.all().find(item => item.nameHash === nameHash && behaviorIsPeer(item.behavior)) ?? null;
        if (other !== null) {
          other.behavior |= BEHAVIOR_OPTIONAL;
          return;
        }
        edges.push(Edge.new(name, letters("*"), BEHAVIOR_PEER | BEHAVIOR_OPTIONAL));
      });
    }
    return new Rule(builderStringHash(selector.name), kept(selector.range), edges.moved());
  }

  matches(this: Pinned<Rule>, version: VersionType<u64>, versionBuf: Bytes): boolean {
    return rangeMatches(this.range, version, versionBuf);
  }
}

class Edge implements Value {
  constructor(
    public name: Bytes,
    public nameHash: u64,
    public literal: Bytes,
    /** `PROD`, `OPTIONAL`, `PEER` or `PEER | OPTIONAL` */
    public behavior: Behavior,
  ) {}

  moved(): Edge {
    return new Edge(this.name, this.nameHash, this.literal, this.behavior);
  }

  become(this: Pinned<Edge>, other: Edge): void {
    this.name = other.name;
    this.nameHash = other.nameHash;
    this.literal = other.literal;
    this.behavior = other.behavior;
  }

  static new(name: Bytes, literal: Bytes, behavior: Behavior): Edge {
    "use inline";
    return new Edge(kept(name), builderStringHash(name), kept(literal), behavior);
  }
}

/**
 * The hash of `<name>@<version>` (like the keys of `patchedDependencies`), the dependency's name,
 * and what was done to it.
 */
export class Applied implements Value {
  constructor(
    readonly first: u64,
    readonly second: u64,
    readonly third: Kind,
  ) {}

  equals(applied: Applied): boolean {
    return this.first === applied.first && this.second === applied.second && this.third === applied.third;
  }
}

export const enum Kind {
  /** A row in `dependencies` or `optionalDependencies` that the package does not declare. */
  Dependency,
  /** A row in `peerDependencies` that the package does not declare. */
  Peer,
  /** A peer the package declares, made optional. */
  OptionalPeer,
}

/** The keys of an entry in bun.lock. */
export const KINDS: [[Kind, string], [Kind, string], [Kind, string]] = [
  [Kind.Dependency, "dependencies"],
  [Kind.Peer, "peerDependencies"],
  [Kind.OptionalPeer, "optionalPeers"],
];

const GROUPS: [[Bytes, Behavior], [Bytes, Behavior], [Bytes, Behavior]] = [
  [letters("dependencies"), BEHAVIOR_PROD],
  [letters("optionalDependencies"), BEHAVIOR_OPTIONAL],
  [letters("peerDependencies"), BEHAVIOR_PEER],
];

/** Matches prereleases too, like yarn. An empty range matches every version. */
function rangeMatches(range: Bytes, version: VersionType<u64>, versionBuf: Bytes): boolean {
  return range.length === 0 || semverRange(range)?.satisfiesIncludingPrerelease(version, range, versionBuf) === true;
}

/** Returns true if an extension with the key `key` applies to `name` at `version`. */
export function keyMatches(key: Bytes, name: Bytes, version: VersionType<u64>, versionBuf: Bytes): boolean {
  const selector = parsePackageSegment(key);
  if (selector instanceof ThrownOverrideSelectorSelectorError) return false;
  return isSame(selector.name, name) && rangeMatches(selector.range, version, versionBuf);
}

/** Why an install would ignore this rule, if it would. */
export function ruleProblem(key: Bytes, value: Expr): string | null {
  "use inline";
  try {
    pinned(Rule.parse(key, value));
    return null;
  } catch (e) {
    if (!(e instanceof ThrownStr)) throw e;
    return e.error;
  }
}

function semverRange(range: Bytes): Pinned<Group> | null {
  return parseIncludingPrerelease(range, SlicedString.init(range, range));
}

function isSupportedSpecifier(literal: Bytes): boolean {
  const trimmed = trimLiteral(literal);
  const tag = dependencyVersionTagInfer(trimmed);
  switch (tag) {
    case DependencyVersionTag.Npm:
    case DependencyVersionTag.DistTag:
    case DependencyVersionTag.Git:
    case DependencyVersionTag.Github:
      break;
    case DependencyVersionTag.Tarball:
      if (isRemoteTarball(trimmed)) break;
      return false;
    default:
      return false;
  }
  return parseWithTag([0n], null, trimmed, tag, SlicedString.init(literal, trimmed), null, null) !== null;
}

/** What the extensions want for one name in one package. */
export class Wanted implements Value {
  constructor(
    public edge: Pinned<Edge>,
    public behavior: Behavior,
    /** The package has a row for it. */
    public found: boolean,
  ) {}

  moved(): Wanted {
    return new Wanted(this.edge, this.behavior, this.found);
  }

  become(this: Pinned<Wanted>, other: Wanted): void {
    this.edge = other.edge;
    this.behavior = other.behavior;
    this.found = other.found;
  }

  static of(rules: Lasting<Rule[]>, nameHash: u64, version: VersionType<u64>, buf: Bytes): Records<Wanted> {
    const wanted = pinned(new Records<Wanted>());
    for (const rule of rules) {
      if (rule.nameHash !== nameHash || !rule.matches(version, buf)) continue;
      for (const edge of rule.edges.all()) {
        const first = wanted.all().find(item => item.isFor(edge.nameHash, edge.behavior)) ?? null;
        if (first !== null) {
          // Like in Yarn, the first extension for a name wins, but any of them can make a
          // peer optional.
          if (behaviorIsOptionalPeer(edge.behavior)) first.behavior |= BEHAVIOR_OPTIONAL;
        } else {
          wanted.push(new Wanted(edge, edge.behavior, false));
        }
      }
    }
    return wanted.moved();
  }

  isFor(this: Pinned<Wanted>, nameHash: u64, behavior: Behavior): boolean {
    "use inline";
    return this.edge.nameHash === nameHash && behaviorIsPeer(this.behavior) === behaviorIsPeer(behavior);
  }

  /**
   * bun.lock lists an unresolved required peer as optional, so that difference doesn't mean the
   * extension changed.
   */
  isRow(this: Pinned<Wanted>, row: Pinned<Dependency>, buf: Bytes): boolean {
    "use inline";
    const optional = (row.behavior & BEHAVIOR_OPTIONAL) !== 0;
    return (
      isSame(stringSlice(row.version.literal, buf), this.edge.literal) &&
      (optional === ((this.behavior & BEHAVIOR_OPTIONAL) !== 0) || (optional && behaviorIsPeer(this.behavior)))
    );
  }
}
