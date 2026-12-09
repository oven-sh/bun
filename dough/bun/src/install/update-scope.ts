"use on demand";
"use among threads";
import { Buf, orderOfBytes, stripPrefix } from "../../rust/buf.ts";
import { type Bytes, cut, isSame, isText, kept, startsWithText } from "../../rust/bytes.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { positionFrom } from "../../rust/lists.ts";
import { Records } from "../../rust/records.ts";
import { makeOnce } from "../../rust/threads.ts";
import { Vec, mappedList, only, pinned, roomy } from "../../rust/vec.ts";
import { ch, letters, subarray, u64 } from "dough";
import { escapeControlCharsFmt_RedactedBStr, forTerminal } from "../bun-core/fmt.ts";
import { resultUnwrapOrOom, startTime } from "../bun-core/global.ts";
import { Destination, errGeneric, printStartEndStdout, printTintedTo, printTo } from "../bun-core/output.ts";
import { containsChar, indexOfCharUsize } from "../bun-core/string/immutable.ts";
import { DynamicBitSet, Range } from "../collections/bit-set.ts";
import { sortVecUnstableBy } from "../collections/index-sort.ts";
import { HashMap, OfAutoHashContext22, autoHashContextCtxEql_U64 } from "../collections/zig-hash-map.ts";
import { Prepared } from "../glob/index.ts";
import { type Behavior, behaviorIsDev, behaviorIsOptional, behaviorIsProd } from "../install-types/resolver-hooks.ts";
import { invalid_package_id } from "./index.ts";
import { LoadResultKind, type Lockfile } from "./lockfile.ts";
import {
  multiArrayListItemsDependencies,
  multiArrayListItemsName,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
} from "./lockfile/package.ts";
import { Options, packagesFrom } from "./lockfile/reachable.ts";
import { UpdateTargetWorkspace, loadLockfileFromCwd, logMut } from "./package-manager.ts";
import type { UpdateGroups } from "./package-manager/command-line-arguments.ts";
import { loadedLockfileName } from "./package-manager/install-with-manager.ts";
import { LogLevel, doLoadLockfile, doRecursive, doUpdateDirectOnly } from "./package-manager/package-manager-options.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { RootSelection, errorUnmatched, selectLockfileWorkspaces } from "./package-manager/workspace-selection.ts";
import { TAG_Root, TAG_Workspace } from "./resolution.ts";
import { exit } from "../model/core.ts";
import { flush } from "../model/core/output.ts";
import { nanoTimestamp } from "../model/core/util/time.ts";
import { builderStringHash, stringSlice } from "../semver/index.ts";
import { formatted } from "../../rust/formatting.ts";

/** Which workspaces a `bun update` may re-resolve and rewrite; a non-workspace package's rows are in scope when one of those workspaces reaches it. */
export class UpdateScope implements Value {
  constructor(
    public targets: Lasting<UpdateTargetWorkspace[]> | null,
    readonly invoking: u64 | null,
    readonly wholeWorkspace: boolean,
    /** `--depth 0`: only the dependencies of the root and of workspaces are in scope. */
    readonly directOnly: boolean,
    /** Walked by `planNamed` before rows are invalidated; otherwise `reachable()` walks the lockfile it is given. */
    readonly planned: Pinned<DynamicBitSet> | null,
    public lazy: Pinned<DynamicBitSet> | null,
  ) {}

  static of(manager: PackageManager): UpdateScope {
    const updateTargetWorkspaces = manager.updateTargetWorkspaces;
    return UpdateScope.new(
      updateTargetWorkspaces !== null ? updateTargetWorkspaces : null,
      manager.workspaceNameHash,
      manager.options.filterPatterns.length === 0,
      doUpdateDirectOnly(manager.options.do_),
      manager.namedUpdateReachable,
    );
  }

  static new(
    targets: Lasting<UpdateTargetWorkspace[]> | null,
    invoking: u64 | null,
    noFilter: boolean,
    directOnly: boolean,
    planned: Pinned<DynamicBitSet> | null,
  ): UpdateScope {
    "use inline";
    return new UpdateScope(
      targets,
      invoking,
      /* wholeWorkspace */ targets !== null ? noFilter : invoking === null,
      directOnly,
      planned,
      /* lazy */ null,
    );
  }

  /** Packages reachable from the in-scope workspaces; every package when `is_whole_workspace()`. */
  reachable(this: Pinned<UpdateScope>, lockfile: Lockfile): Pinned<DynamicBitSet> {
    "use inline";
    const planned = this.planned;
    if (planned !== null) return planned;
    return (this.lazy ??= this.walk(lockfile));
  }

  walk(this: Pinned<UpdateScope>, lockfile: Lockfile): DynamicBitSet {
    const pkgRes = multiArrayListItemsResolution(lockfile.packages);
    if (this.wholeWorkspace) {
      const all = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(pkgRes.length));
      all.setAll(true);
      return all.moved();
    }
    const nameHashes = multiArrayListItemsNameHash(lockfile.packages);
    const names = multiArrayListItemsName(lockfile.packages);
    const buf = lockfile.buffers.stringBytes.bytes();
    const end = pkgRes.length;
    const roots = pinned(new Vec<u32>());
    for (let item = 0; item < end; item++) {
      const tag = pkgRes[item].tag;
      if (!(
        (tag === TAG_Root || tag === TAG_Workspace) &&
        this.containsWorkspace(tag === TAG_Root, nameHashes[item], stringSlice(names[item], buf))
      ))
        continue;
      roots.push(item >>> 0);
    }
    // The root's `workspaces` listing is not a dependency edge; a `workspace:` dependency between members is.
    return packagesFrom(lockfile, lockfile.buffers.resolutions.all(), roots.all(), false, Options.all(0));
  }

  containsWorkspace(this: Pinned<UpdateScope>, isRoot: boolean, nameHash: u64, name: Bytes): boolean {
    const targets = this.targets;
    if (targets !== null) return targets.some(x => x.matches(isRoot, nameHash, name));
    const hash = this.invoking;
    if (hash === null) return isRoot;
    return !isRoot && hash === nameHash;
  }

  containsPackage(this: Pinned<UpdateScope>, lockfile: Lockfile, id: usize): boolean {
    const tag = multiArrayListItemsResolution(lockfile.packages)[id].tag;
    if (tag === TAG_Root || tag === TAG_Workspace)
      return this.containsWorkspace(
        tag === TAG_Root,
        multiArrayListItemsNameHash(lockfile.packages)[id],
        stringSlice(multiArrayListItemsName(lockfile.packages)[id], lockfile.buffers.stringBytes.bytes()),
      );
    // Packages appended after the walk (ids past its end) count as in scope.
    return !this.directOnly && (this.wholeWorkspace || this.reachable(lockfile).isSetAllowOutOfBound(id, true));
  }

  /** Rows owned by no package (orphans left by the differ) are in scope. */
  containsDependency(this: Pinned<UpdateScope>, lockfile: Lockfile, depId: u32): boolean {
    const all = multiArrayListItemsDependencies(lockfile.packages);
    const owner = positionFrom(0, all.length, i => all[i].contains(depId));
    if (owner !== null) return this.containsPackage(lockfile, owner);
    return true;
  }

  /** One bit per dependency row; rows covered by no package's slice (orphans left by the differ) stay unset. */
  walkableRows(this: Pinned<UpdateScope>, lockfile: Lockfile): DynamicBitSet {
    const walk = resultUnwrapOrOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(lockfile.buffers.dependencies.length));
    const all = multiArrayListItemsDependencies(lockfile.packages);
    for (let id = 0; id < all.length; id++) {
      const slice = all[id];
      if (slice.len === 0) continue;
      if (this.containsPackage(lockfile, id)) walk.setRangeValue(new Range(slice.off, slice.end()), true);
    }
    return walk.moved();
  }
}

/** Runs before rows are invalidated: by the differ on the loaded lockfile, like `TransitiveUpdate.plan`, and by `reresolveRowsOutsideOverrides` on the cleaned one. */
export function planNamed(manager: PackageManager): void {
  "use inline";
  const scope = pinned(UpdateScope.of(manager));
  if (scope.wholeWorkspace) return;
  const reachable = pinned(scope.walk(manager.lockfile));
  manager.namedUpdateReachable = reachable;
}

/** Which package.json entries --dev / --prod / --no-optional cover; peer entries are covered only when no selector is given. */
export function selects(groups: UpdateGroups, behavior: Behavior): boolean {
  if (groups.noOptional && behaviorIsOptional(behavior)) return false;
  if (!groups.dev && !groups.prod) return true;
  return (groups.dev && behaviorIsDev(behavior)) || (groups.prod && (behaviorIsProd(behavior) || behaviorIsOptional(behavior)));
}

function isPattern(arg: Bytes): boolean {
  "use inline";
  return startsWithText(arg, "!") || containsChar(arg, ch("*"));
}

class Pattern implements Value {
  constructor(
    public raw: Bytes,
    public negated: boolean,
    public glob: Prepared<Bytes>,
    public hit: boolean,
  ) {}

  moved(): Pattern {
    return new Pattern(this.raw, this.negated, this.glob, this.hit);
  }

  become(this: Pinned<Pattern>, other: Pattern): void {
    this.raw = other.raw;
    this.negated = other.negated;
    this.glob = other.glob;
    this.hit = other.hit;
  }

  static parse(raw: Bytes): Pattern {
    let negated: boolean = false;
    let glob = raw;
    for (;;) {
      const rest = stripPrefix(glob, "!");
      if (rest === null) break;
      negated = !negated;
      glob = rest;
    }
    return new Pattern(raw, negated, Prepared.new(glob), /* hit */ false);
  }
}

function stripNegations(arg: Bytes): Bytes {
  "use inline";
  let rest = arg;
  for (;;) {
    const r = stripPrefix(rest, "!");
    if (r === null) break;
    rest = r;
  }
  return rest;
}

function hasVersionSuffix(arg: Bytes): boolean {
  const rest = stripNegations(arg);
  return rest.length > 1 && containsChar(cut(rest, 1), ch("@"));
}

function nameOfPlainArg(arg: Bytes): Bytes {
  "use inline";
  const i = indexOfCharUsize(cut(arg, Math.min(1, arg.length)), ch("@"));
  if (i !== null) return cut(arg, 0, i + 1);
  return arg;
}

function matches(glob: Prepared<Bytes>, name: Bytes): boolean {
  if (isText(glob.getPattern(), "*")) return true;
  if (containsChar(glob.getPattern(), ch("*"))) return glob.match(name).matches;
  return isSame(glob.getPattern(), name);
}

function describeSelectors(groups: UpdateGroups, directOnly: boolean): Buf {
  const out = pinned(new Buf());
  const all: Lasting<[boolean, Bytes][]> = [
    [groups.dev, letters("--dev")],
    [groups.prod, letters("--prod")],
    [groups.noOptional, letters("--no-optional")],
    [directOnly, letters("--depth 0")],
  ];
  for (const [on, flag] of all) {
    if (on) {
      if (out.length !== 0) out.push(ch(" "));
      out.add(flag);
    }
  }
  return out.moved();
}

function describePatterns(patterns: Lasting<Pattern[]>): Buf {
  "use inline";
  const out = pinned(new Buf());
  for (const pattern of patterns) {
    if (out.length !== 0) out.push(ch(" "));
    out.push(ch('"'));
    out.add(pattern.raw);
    out.push(ch('"'));
  }
  return out.moved();
}

function exitOnLockfileLoadFailure(manager: PackageManager, bytes: Bytes): string {
  const silent = manager.options.logLevel === LogLevel.Silent;
  if (!doLoadLockfile(manager.options.do_)) missing(silent, bytes);
  const loadResult = loadLockfileFromCwd(manager, true);
  const lockfileName = loadedLockfileName(loadResult);
  switch (loadResult.kind) {
    case LoadResultKind.Ok:
      return lockfileName;
    case LoadResultKind.NotFound:
      missing(silent, bytes);
    case LoadResultKind.Err: {
      const cause = loadResult.value;
      if (!silent) cause.report(logMut(manager));
      exit(1);
    }
  }
}

function missing(silent: boolean, bytes: Bytes): never {
  if (!silent) {
    flush();
    errGeneric("no bun.lock to match {} against", [asUtf8(bytes)]);
    printTintedTo(Destination.Stderr, c => `    ${c.cyan}bun install${c.r}\n`);
    flush();
  }
  exit(1);
}

/** Turns patterns and group selectors into the concrete names the named path expects. */
export function expandPositionals(manager: PackageManager, originalCwd: Bytes, groups: UpdateGroups): void {
  const positionals = manager.options.positionals;
  const args: Lasting<Bytes[]> = 1 <= positionals.length ? subarray(positionals, 1) : [];
  // `--depth 0` selects every group, of the root and workspace rows only.
  const directOnly = doUpdateDirectOnly(manager.options.do_);
  const selecting = !groups.isDefault() || directOnly;
  if (!selecting && !args.some(x => isPattern(x))) return;
  const patterns = pinned(new Records<Pattern>());
  const passthrough = pinned(new Vec<Bytes>());
  for (const arg of args) {
    if (selecting) {
      if (hasVersionSuffix(arg)) {
        errGeneric("a version cannot be combined with --dev, --prod, --no-optional or --depth 0: {}", [
          formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal(arg), f)),
        ]);
        exit(1);
      }
      patterns.push(Pattern.parse(arg));
    } else if (isPattern(arg)) {
      if (hasVersionSuffix(arg)) {
        errGeneric("a version cannot be combined with a pattern: {}", [
          formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(arg), f)),
        ]);
        exit(1);
      }
      patterns.push(Pattern.parse(arg));
    } else {
      passthrough.push(arg);
    }
  }
  const lockfileName = exitOnLockfileLoadFailure(
    manager,
    (patterns.length === 0 ? pinned(describeSelectors(groups, directOnly)) : pinned(describePatterns(patterns.all()))).bytes(),
  );
  let selection: Pinned<Vec<UpdateTargetWorkspace>> | null;
  if (doRecursive(manager.options.do_) || manager.options.filterPatterns.length !== 0) {
    const lockfile = manager.lockfile;
    const filterPatterns = manager.options.filterPatterns;
    const nameHashes = multiArrayListItemsNameHash(lockfile.packages);
    const names = multiArrayListItemsName(lockfile.packages);
    const resolutions = multiArrayListItemsResolution(lockfile.packages);
    const buf = lockfile.buffers.stringBytes.bytes();
    const selected = selectLockfileWorkspaces(lockfile, filterPatterns, originalCwd, RootSelection.Implicit);
    const silent = manager.options.logLevel === LogLevel.Silent;
    if (selected.ids.length === 0 && filterPatterns.length !== 0) {
      if (silent) exit(1);
      errorUnmatched(filterPatterns);
    }
    const all = selected.ids.all();
    const list = mappedList<u32, UpdateTargetWorkspace>(
      all,
      item => new UpdateTargetWorkspace(resolutions[item].tag === TAG_Root, nameHashes[item], kept(stringSlice(names[item], buf))),
    );
    selection = list;
  } else {
    selection = null;
  }
  const scope = pinned(
    UpdateScope.new(
      selection !== null ? selection.all() : null,
      manager.workspaceNameHash,
      manager.options.filterPatterns.length === 0,
      directOnly,
      null,
    ),
  );
  const names = pinned(new Vec<Bytes>());
  let checked: usize = 0;
  const lockfile = manager.lockfile;
  const walk = pinned(scope.walkableRows(lockfile));
  const pkgRes = multiArrayListItemsResolution(lockfile.packages);
  const pkgNames = multiArrayListItemsName(lockfile.packages);
  const pkgNameHashes = multiArrayListItemsNameHash(lockfile.packages);
  const deps = lockfile.buffers.dependencies.all();
  const resolutions = lockfile.buffers.resolutions.all();
  const buf = lockfile.buffers.stringBytes.bytes();
  const includeTransitive = !selecting;
  const decided = pinned(HashMap.new<u64, true, typeof OfAutoHashContext22>(OfAutoHashContext22));
  for (const arg of passthrough.all()) decided.insertTrue(builderStringHash(nameOfPlainArg(arg)), true, autoHashContextCtxEql_U64);
  const dependencies = multiArrayListItemsDependencies(lockfile.packages);
  for (let owner = 0; owner < dependencies.length; owner++) {
    const slice = dependencies[owner];
    if (slice.len === 0) continue;
    const tag = pkgRes[owner].tag;
    const ownerIsWs = tag === TAG_Root || tag === TAG_Workspace;
    if (!ownerIsWs && !includeTransitive) continue;
    const from = slice.off;
    const end = slice.end();
    for (let i = from; i < end; i++) {
      if (!walk.isSet(i)) continue;
      const target = resolutions[i];
      if (target === invalid_package_id) continue;
      const tag = pkgRes[target].tag;
      if (tag === TAG_Root || tag === TAG_Workspace) continue;
      checked++;
      const dep = deps[i];
      if (ownerIsWs && !selects(groups, dep.behavior)) continue;
      const real = stringSlice(pkgNames[target], buf);
      const alias = stringSlice(dep.name, buf);
      let positiveHit = patterns.all().every(x => x.negated);
      let excluded: boolean = false;
      for (const pattern of patterns.all()) {
        if (!matches(pattern.glob, real) && !(!isSame(alias, real) && matches(pattern.glob, alias))) continue;
        if (pattern.negated) {
          excluded = true;
        } else {
          pattern.hit = true;
          positiveHit = true;
        }
      }
      // The named path matches `npm:` aliases through the real name, so the real name reaches both spellings.
      if (positiveHit && !excluded && decided.insertTrue(pkgNameHashes[target], true, autoHashContextCtxEql_U64) === null)
        names.push(kept(real));
    }
  }
  let failed: boolean = false;
  for (const pattern of patterns.all()) {
    if (!(!pattern.negated && !pattern.hit)) continue;
    failed = true;
    if (!groups.isDefault()) errGeneric('no dependencies in the selected groups match "{}"', [asUtf8(pattern.raw)]);
    else if (directOnly) errGeneric('no direct dependencies match "{}"', [asUtf8(pattern.raw)]);
    else errGeneric('no packages in {} match "{}"', [lockfileName, asUtf8(pattern.raw)]);
  }
  if (failed) exit(1);
  if (names.length === 0 && passthrough.length === 0) {
    if (manager.options.shouldPrintCommandName()) {
      const p = checked === 1 ? "y" : "ies";
      const p2 = checked;
      printTintedTo(Destination.Stdout, c => `\nChecked ${c.green}${p2}${c.r} dependenc${p}, none `);
      if (selecting) {
        const p02 = describeSelectors(groups, directOnly).bytes();
        printTo(Destination.Stdout, `selected by ${asUtf8(p02)}`);
      }
      if (patterns.length !== 0) {
        const p02 = selecting ? " " : "";
        const p12 = describePatterns(patterns.all()).bytes();
        printTo(Destination.Stdout, `${p02}match ${asUtf8(p12)}`);
      }
      printTintedTo(Destination.Stdout, c => ` ${c.d}(no changes)${c.r} `);
      printStartEndStdout(startTime(), nanoTimestamp());
      printTo(Destination.Stdout, "\n");
      flush();
    }
    exit(0);
  }
  sortVecUnstableBy(names, (a, b) => orderOfBytes(a, b));
  makeOnce(EXPANDED_NAMES, 0, () => names);
  const expanded = EXPANDED_NAMES[0]!;
  makeOnce(EXPANDED_POSITIONALS, 0, () => {
    const out = pinned(roomy<Bytes>(1 + passthrough.length + expanded.length));
    out.push(positionals[0]);
    for (const item of passthrough.all()) out.push(item);
    for (const item of expanded.all()) out.push(item);
    return out;
  });
  const expandedPositionals = EXPANDED_POSITIONALS[0]!;
  manager.options.positionals = expandedPositionals.all();
}

const EXPANDED_NAMES: Lasting<(Pinned<Vec<Bytes>> | null)[]> = only<Pinned<Vec<Bytes>> | null>(null);

const EXPANDED_POSITIONALS: Lasting<(Pinned<Vec<Bytes>> | null)[]> = only<Pinned<Vec<Bytes>> | null>(null);
