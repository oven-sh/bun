"use on demand";
import { Buf, concat, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, endsWith, isAsciiDigit, isSame, isText, kept, startsWith } from "../../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../../rust/core.ts";
import { Formatter, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { type Aim, ToPlace, aim, aimed } from "../../../rust/pointers.ts";
import { Vec, filled, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, int, letters, subarray, u64 } from "dough";
import { PathSep, escapeControlCharsFmt_BStr, escapeControlCharsFmt_RedactedBStr, forTerminal } from "../../bun-core/fmt.ts";
import { package_json_version_with_sha } from "../../bun-core/global.ts";
import { Destination, printTintedTo, printTo } from "../../bun-core/output.ts";
import { containsChar, hasPrefix, indexOf, indexOfAny, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { sortSliceBy } from "../../collections/index-sort.ts";
import {
  type AutoHashContext,
  HashMap,
  OfAutoHashContext21,
  type ValuesMut,
  autoHashContextCtxEql_U32,
  autoHashContextCtxHash_U32,
  mapEntryOrDefault,
} from "../../collections/zig-hash-map.ts";
import { ownEql2, ownHash3 } from "../../common/traits.ts";
import { NodeLinker } from "../../install-types/node-linker.ts";
import { BEHAVIOR_DEV, BEHAVIOR_OPTIONAL, BEHAVIOR_PEER } from "../../install-types/resolver-hooks.ts";
import { dependencySplitNameAndMaybeVersion } from "../../install/dependency.ts";
import { ThrownInstallErrorError } from "../../install/error.ts";
import { servedPeers as installIsolatedInstallServedPeers } from "../../install/isolated-install.ts";
import { loadResultNodeLinker } from "../../install/lockfile.ts";
import {
  multiArrayListItemsDependencies,
  multiArrayListItemsName,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
  multiArrayListItemsResolutions,
} from "../../install/lockfile/package.ts";
import { servedPeers as lockfileTreeServedPeers } from "../../install/lockfile/tree.ts";
import { Subcommand, loadLockfileFromCwd, packageManagerRealInit } from "../../install/package-manager.ts";
import { CommandLineArguments } from "../../install/package-manager/command-line-arguments.ts";
import type { PackageManager } from "../../install/package-manager/process-dependency-list.ts";
import { TAG_Npm, TAG_Root, TAG_Workspace } from "../../install/resolution.ts";
import { exit } from "../../model/core.ts";
import { flush } from "../../model/core/output.ts";
import type { ContextData } from "../../options-types/context.ts";
import { packageManagerCommandHandleLoadLockfileErrorsFor } from "./package-manager-command.ts";
import { ThrownRuntimeErrorError, errorFromInstallErrorError } from "../error.ts";
import { SlicedString, stringSlice } from "../../semver/index.ts";
import type { Group } from "../../semver/intersects.ts";
import { parse } from "../../semver/semver-query.ts";
import type { VersionType } from "../../semver/version.ts";

const PREFIX_LAST: Bytes = bytesOf("  \xe2\x94\x94\xe2\x94\x80 ");

const PREFIX_MIDDLE: Bytes = bytesOf("  \xe2\x94\x9c\xe2\x94\x80 ");

const PREFIX_CONTINUE: Bytes = bytesOf("  \xe2\x94\x82  ");

const PREFIX_SPACE: Bytes = bytesOf("     ");

const UNNAMED_ROOT: Bytes = bytesOf("the root package");

class VersionInfo implements Value {
  constructor(
    readonly version: Bytes,
    readonly pkgId: u32,
  ) {}
}

class DependentInfo implements Value {
  constructor(
    public name: Bytes,
    readonly version: Bytes,
    /** The name that this dependent uses for the package, if it isn't the package's own name. */
    readonly alias: Bytes | null,
    readonly spec: Bytes,
    readonly depType: DependencyType,
    readonly pkgId: u32,
    readonly workspace: boolean,
  ) {}

  clone(this: Pinned<DependentInfo>): DependentInfo {
    const alias = this.alias;
    return new DependentInfo(
      kept(this.name),
      kept(this.version),
      alias !== null ? kept(alias) : null,
      kept(this.spec),
      this.depType,
      this.pkgId,
      this.workspace,
    );
  }
}

const enum DependencyType {
  Dev,
  Prod,
  Peer,
  Optional,
  OptionalPeer,
}

function getSpecifierSpecificity(spec: Bytes): u8 {
  if (spec.length === 0) return 9;
  if (spec[0] === ch("*")) return 1;
  if (indexOf(spec, letters(".x")) !== null) return 5;
  if (indexOfAny(spec, letters("<>=")) !== null) return 6;
  if (spec[0] === ch("~")) return 7;
  if (spec[0] === ch("^")) return 8;
  if (indexOf(spec, letters("workspace:")) !== null) return 9;
  if (isAsciiDigit(spec[0])) return 10;
  return 3;
}

function getDependencyTypePriority(depType: DependencyType): u8 {
  "use inline";
  switch (depType) {
    case DependencyType.Prod:
      return 4;
    case DependencyType.Peer:
      return 3;
    case DependencyType.OptionalPeer:
      return 2;
    case DependencyType.Optional:
      return 1;
    default:
      return 0;
  }
}

/** Most specific range first, then by dependency type, then by name. */
function cmpDependents(a: Pinned<DependentInfo>, b: Pinned<DependentInfo>): int {
  const order = orderOf(getSpecifierSpecificity(b.spec), getSpecifierSpecificity(a.spec));
  const x = order !== 0 ? order : orderOf(getDependencyTypePriority(b.depType), getDependencyTypePriority(a.depType));
  return x !== 0 ? x : orderOfBytes(a.name, b.name);
}

const enum NamePatternKind {
  Exact,
  Prefix,
  Suffix,
  Middle,
  Contains,
  Invalid,
}
type NamePattern =
  | { readonly kind: NamePatternKind.Exact; readonly value: Bytes }
  | { readonly kind: NamePatternKind.Prefix; readonly value: Bytes }
  | { readonly kind: NamePatternKind.Suffix; readonly value: Bytes }
  | { readonly kind: NamePatternKind.Middle; readonly first: Bytes; readonly second: Bytes }
  | { readonly kind: NamePatternKind.Contains; readonly value: Bytes }
  | { readonly kind: NamePatternKind.Invalid };

class GlobPattern implements Value {
  constructor(
    readonly name: NamePattern,
    public versionPattern: Bytes,
    public versionQuery: Pinned<Group> | null,
  ) {}

  moved(): GlobPattern {
    return new GlobPattern(this.name, this.versionPattern, this.versionQuery);
  }

  static init(pattern: Bytes): GlobPattern {
    const [namePattern, versionPattern] = dependencySplitNameAndMaybeVersion(pattern);
    const result = pinned(new GlobPattern(GlobPattern.initForName(namePattern), NOTHING, null));
    if (versionPattern !== null) {
      result.versionPattern = versionPattern;
      const sliced = SlicedString.init(versionPattern, versionPattern);
      // An empty group (`workspace:packages/a`, `beta`) satisfies every version.
      const versionPatternParse = pinned(parse(versionPattern, sliced));
      result.versionQuery = !versionPatternParse.isEmpty() ? versionPatternParse : null;
    }
    return result.moved();
  }

  static initForName(pattern: Bytes): NamePattern {
    const wildcardPos = indexOfCharUsize(pattern, ch("*"));
    if (wildcardPos === null) return { kind: NamePatternKind.Exact, value: pattern };
    if (pattern.length >= 3 && pattern[0] === ch("*") && pattern[pattern.length - 1] === ch("*")) {
      const substring = pattern.subarray(1, pattern.length - 1);
      if (substring.length !== 0 && !containsChar(substring, ch("*"))) return { kind: NamePatternKind.Contains, value: substring };
    }
    if (wildcardPos === pattern.length - 1) return { kind: NamePatternKind.Prefix, value: pattern.subarray(0, wildcardPos) };
    if (wildcardPos === 0) return { kind: NamePatternKind.Suffix, value: pattern.subarray(1) };
    if (containsChar(pattern.subarray(wildcardPos + 1), ch("*"))) return { kind: NamePatternKind.Invalid };
    return { kind: NamePatternKind.Middle, first: pattern.subarray(0, wildcardPos), second: pattern.subarray(wildcardPos + 1) };
  }

  matchesName(this: Pinned<GlobPattern>, name: Bytes): boolean {
    const name2 = this.name;
    switch (name2.kind) {
      case NamePatternKind.Exact: {
        const exact = name2.value;
        return isSame(name, exact);
      }
      case NamePatternKind.Prefix: {
        const prefix = name2.value;
        return startsWith(name, prefix);
      }
      case NamePatternKind.Suffix: {
        const suffix = name2.value;
        return endsWith(name, suffix);
      }
      case NamePatternKind.Middle: {
        const { first: prefix, second: suffix } = name2;
        return startsWith(name, prefix) && endsWith(name, suffix);
      }
      case NamePatternKind.Contains: {
        const substring = name2.value;
        return indexOf(name, substring) !== null;
      }
      case NamePatternKind.Invalid:
        return false;
    }
  }

  /** `version` slices into `stringBytes`. `resolution` is the printed resolution. */
  matchesVersion(this: Pinned<GlobPattern>, version: VersionType<u64> | null, stringBytes: Bytes, resolution: Bytes): boolean {
    if (this.versionPattern.length === 0 || isText(this.versionPattern, "latest") || isText(this.versionPattern, "*")) return true;
    const query = this.versionQuery;
    if (query !== null && version !== null) return query.satisfies(version, this.versionPattern, stringBytes);
    return startsWith(resolution, this.versionPattern);
  }
}

function whyCommandPrintUsage(): void {
  const p = package_json_version_with_sha;
  printTintedTo(Destination.Stdout, c => `${c.r}${c.b}bun why${c.r} ${c.d}v${p}${c.r}\n`);
  printTintedTo(
    Destination.Stdout,
    c =>
      `Explain why a package is installed\n\n${c.b}Arguments:${c.r}\n  ${c.blue}<package>${c.r}     ${c.d}The package name or alias to explain (supports glob patterns like '@org/*')${c.r}\n\n${c.b}Options:${c.r}\n  ${c.cyan}--top${c.r}         ${c.d}Show only the top dependency tree instead of nested ones${c.r}\n  ${c.cyan}--depth${c.r} ${c.blue}<NUM>${c.r} ${c.d}Maximum depth of the dependency tree to display${c.r}\n\n${c.b}Examples:${c.r}\n  ${c.d}$${c.r} ${c.b}${c.green}bun why${c.r} ${c.blue}react${c.r}\n  ${c.d}$${c.r} ${c.b}${c.green}bun why${c.r} ${c.blue}"@types/*"${c.r} ${c.cyan}--depth${c.r} ${c.blue}2${c.r}\n  ${c.d}$${c.r} ${c.b}${c.green}bun why${c.r} ${c.blue}"*-lodash"${c.r} ${c.cyan}--top${c.r}\n`,
  );
  flush();
}

export function whyCommandExec(ctx: ContextData): void {
  "use tool";
  const cli = CommandLineArguments.parse(Subcommand.Why);
  let e: ThrownInstallErrorError;
  if (cli instanceof ThrownInstallErrorError) {
    e = cli;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  let positionals: Lasting<Bytes[]>;
  if (cli.positionals.length >= 1 && isText(cli.positionals[0], "why")) {
    const rest: Lasting<Bytes[]> = subarray(cli.positionals, 1);
    positionals = rest;
  } else {
    positionals = cli.positionals;
  }
  const result = packageManagerRealInit(ctx, cli, Subcommand.Why);
  let e2: ThrownInstallErrorError;
  if (result instanceof ThrownInstallErrorError) {
    e2 = result;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e2.error));
  }
  const pm = result[0];
  if (positionals.length === 0) {
    whyCommandPrintUsage();
    exit(1);
  }
  const packagePattern = positionals[0];
  whyCommandExecWithManager(pm, packagePattern, cli.topOnly);
}

export function whyCommandExecFromPm(pm: PackageManager, positionals: Lasting<Bytes[]>): void {
  "use inline";
  if (positionals.length < 2) {
    whyCommandPrintUsage();
    exit(1);
  }
  whyCommandExecWithManager(pm, positionals[1], pm.options.topOnly);
}

function whyCommandExecWithManager(pm: PackageManager, packagePattern: Bytes, topOnly: boolean): void {
  const maxDepth = topOnly ? 1 : (pm.options.depth ?? 100);
  const logLevel = pm.options.logLevel;
  // Load into `pm.lockfile` itself, because a migration fetches the manifests of the packages
  // that it finds there.
  const loadLockfile = loadLockfileFromCwd(pm, true);
  packageManagerCommandHandleLoadLockfileErrorsFor(loadLockfile, logLevel, "");
  const linker = loadResultNodeLinker(loadLockfile, pm.lockfile, pm.options.nodeLinker);
  const lockfile = pm.lockfile;
  const stringBytes = lockfile.buffers.stringBytes.bytes();
  const packages = lockfile.packages;
  const dependenciesItems = lockfile.buffers.dependencies.all();
  const resolutionsItems = lockfile.buffers.resolutions.all();
  const pkgDepSlices = multiArrayListItemsDependencies(packages);
  const pkgResSlices = multiArrayListItemsResolutions(packages);
  const targetVersions = pinned(new Vec<VersionInfo>());
  const allDependents: Gc<Ref<Pinned<HashMap<u32, Pinned<Vec<Pinned<DependentInfo>>>, AutoHashContext, typeof OfAutoHashContext21>>>> =
    new Ref<Pinned<HashMap<u32, Pinned<Vec<Pinned<DependentInfo>>>, AutoHashContext, typeof OfAutoHashContext21>>>(
      HashMap.default2(OfAutoHashContext21),
    );
  // A peer dependency leads to the copy that each placement of its owner resolves, regardless
  // of which one the resolver bound it to.
  const peerTargets: Gc<Ref<Pinned<HashMap<u32, Pinned<Vec<u32>>, AutoHashContext, typeof OfAutoHashContext21>>>> = new Ref<
    Pinned<HashMap<u32, Pinned<Vec<u32>>, AutoHashContext, typeof OfAutoHashContext21>>
  >(HashMap.default2(OfAutoHashContext21));
  const servedPeers =
    linker === NodeLinker.Isolated ? pinned(installIsolatedInstallServedPeers(pm, lockfile)) : pinned(lockfileTreeServedPeers(lockfile));
  const all = servedPeers.all();
  for (const [depId, pkgId] of all) mapEntryOrDefault<u32>(peerTargets.value.entry(depId, autoHashContextCtxEql_U32)).push(pkgId);
  const glob = pinned(GlobPattern.init(packagePattern));
  const pkgNames = multiArrayListItemsName(packages);
  const pkgNameHashes = multiArrayListItemsNameHash(packages);
  const pkgResolution = multiArrayListItemsResolution(packages);
  const pkgMatchedByDepName = pinned(vecOf<boolean>(filled<boolean>(packages.len, false)));
  // The pattern also selects a package through the name of a dependency that leads to it, so an alias finds the package behind it.
  const end = packages.len;
  for (let pkgIdx = 0; pkgIdx < end; pkgIdx++) {
    const pkgName = stringSlice(pkgNames[pkgIdx], stringBytes);
    const dependentName = pkgName.length === 0 && pkgResolution[pkgIdx].tag === TAG_Root ? UNNAMED_ROOT : pkgName;
    const dependencies = pkgDepSlices[pkgIdx].get(dependenciesItems);
    const resolutions = pkgResSlices[pkgIdx].get<u32>(resolutionsItems);
    for (let depIdx = 0; depIdx < dependencies.length; depIdx++) {
      const dependency = dependencies[depIdx];
      const depId = (pkgDepSlices[pkgIdx].off + (depIdx >>> 0)) >>> 0;
      const served = peerTargets.value.get(depId, autoHashContextCtxHash_U32, autoHashContextCtxEql_U32);
      const targets = served !== null ? served.all() : subarray(resolutions, depIdx, depIdx + 1);
      const formatter = new Formatter();
      pkgResolution[pkgIdx].fmt(stringBytes, PathSep.Auto).fmt(formatter);
      const buffer = pinned(Buf.ofText(formatter.text));
      const depPkgVersion = buffer.bytes();
      const depName = stringSlice(dependency.name, stringBytes);
      const spec = stringSlice(dependency.version.literal, stringBytes);
      const depType =
        (dependency.behavior & BEHAVIOR_DEV) === BEHAVIOR_DEV
          ? DependencyType.Dev
          : (dependency.behavior & BEHAVIOR_OPTIONAL) === BEHAVIOR_OPTIONAL && (dependency.behavior & BEHAVIOR_PEER) !== 0
            ? DependencyType.OptionalPeer
            : (dependency.behavior & BEHAVIOR_OPTIONAL) === BEHAVIOR_OPTIONAL
              ? DependencyType.Optional
              : (dependency.behavior & BEHAVIOR_PEER) === BEHAVIOR_PEER
                ? DependencyType.Peer
                : DependencyType.Prod;
      const workspace = hasPrefix(depPkgVersion, letters("workspace:")) || depPkgVersion.length === 0;
      for (const targetId of targets) {
        if (targetId >= packages.len) continue;
        const more = glob.matchesName(depName);
        pkgMatchedByDepName.room[targetId] ||= more;
        const targetName = stringSlice(pkgNames[targetId], stringBytes);
        mapEntryOrDefault<Pinned<DependentInfo>>(allDependents.value.entry(targetId, autoHashContextCtxEql_U32)).push(
          new DependentInfo(
            kept(dependentName),
            kept(depPkgVersion),
            /* alias */ !isSame(depName, targetName) ? kept(depName) : null,
            kept(spec),
            depType,
            pkgIdx,
            workspace,
          ),
        );
      }
    }
  }
  const packagesEnd = packages.len;
  for (let pkgIdx = 0; pkgIdx < packagesEnd; pkgIdx++) {
    const pkgName = stringSlice(pkgNames[pkgIdx], stringBytes);
    if (pkgName.length === 0 || !(glob.matchesName(pkgName) || pkgMatchedByDepName.room[pkgIdx])) continue;
    const resolution = pkgResolution[pkgIdx];
    const buffer = pinned(Buf.ofText(formatted(f => resolution.fmt(stringBytes, PathSep.Auto).fmt(f))));
    const version = buffer.bytes();
    const semverVersion =
      resolution.tag === TAG_Npm
        ? resolution.npm().version
        : resolution.tag === TAG_Workspace
          ? lockfile.workspaceVersions.get_2(pkgNameHashes[pkgIdx], ownHash3, ownEql2)
          : null;
    if (!glob.matchesVersion(semverVersion, stringBytes, version)) continue;
    targetVersions.push(new VersionInfo(version, pkgIdx));
  }
  if (targetVersions.length === 0) {
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}: No packages matching '${asUtf8(packagePattern)}' found in lockfile\n`,
    );
    exit(1);
  }
  for (const targetVersion of targetVersions.all()) {
    const targetName = stringSlice(pkgNames[targetVersion.pkgId], stringBytes);
    const p = targetName;
    const p2 = forTerminal<Bytes>(targetVersion.version);
    printTintedTo(
      Destination.Stdout,
      c => `${c.b}${formatted(f => escapeControlCharsFmt_BStr(p, f))}@${formatted(f => escapeControlCharsFmt_RedactedBStr(p2, f))}${c.r}\n`,
    );
    const dependents = allDependents.value.get(targetVersion.pkgId, autoHashContextCtxHash_U32, autoHashContextCtxEql_U32);
    if (dependents === null) {
      printTintedTo(Destination.Stdout, c => `${c.d}  \xe2\x94\x94\xe2\x94\x80 No dependents found${c.r}\n`);
    } else if (dependents !== null && maxDepth === 0) {
      printTintedTo(Destination.Stdout, c => `${c.d}  \xe2\x94\x94\xe2\x94\x80 (deeper dependencies hidden)${c.r}\n`);
    } else {
      if (dependents === null) unreachable();
      const sorted = pinned(vecOf<Pinned<DependentInfo>>(dependents.all().map(x => pinned(x.clone()))));
      sortSliceBy(sorted.all(), cmpDependents);
      const ctxData = pinned(
        new TreeContext(
          allDependents.value,
          maxDepth,
          /* pathTracker */ HashMap.default2(OfAutoHashContext21),
          /* expanded */ HashMap.default2(OfAutoHashContext21),
        ),
      );
      ctxData.pathTracker.insertU32(targetVersion.pkgId, false);
      const len = sorted.length;
      const dependentInfos = sorted.all();
      for (let depIdx = 0; depIdx < dependentInfos.length; depIdx++) {
        const dep = dependentInfos[depIdx];
        const isLast = depIdx === len - 1;
        const prefix = isLast ? PREFIX_LAST : PREFIX_MIDDLE;
        printPackageWithType(prefix, dep);
        if (!topOnly) printDependencyTree(ctxData, dep.pkgId, isLast ? PREFIX_SPACE : PREFIX_CONTINUE, 1, isLast, dep.workspace);
      }
    }
    printTo(Destination.Stdout, `\n`);
    flush();
  }
}

function printPackageWithType(prefix: Bytes, package_: Pinned<DependentInfo>): void {
  const p = prefix;
  printTintedTo(Destination.Stdout, c => `${c.d}${asUtf8(p)}${c.r}`);
  switch (package_.depType) {
    case DependencyType.Dev:
      printTintedTo(Destination.Stdout, c => `${c.magenta}dev${c.r} `);
      break;
    case DependencyType.Peer:
      printTintedTo(Destination.Stdout, c => `${c.yellow}peer${c.r} `);
      break;
    case DependencyType.Optional:
      printTintedTo(Destination.Stdout, c => `${c.cyan}optional${c.r} `);
      break;
    case DependencyType.OptionalPeer:
      printTintedTo(Destination.Stdout, c => `${c.cyan}optional peer${c.r} `);
      break;
  }
  if (package_.workspace) {
    const p02 = package_.name;
    printTintedTo(Destination.Stdout, c => `${c.blue}${formatted(f => escapeControlCharsFmt_BStr(p02, f))}${c.r}`);
    if (package_.version.length !== 0) {
      printTintedTo(Destination.Stdout, c => `${c.d}${c.blue}@workspace${c.r}`);
    }
  } else {
    const p02 = package_.name;
    printTo(
      Destination.Stdout,
      formatted(f => escapeControlCharsFmt_BStr(p02, f)),
    );
    if (package_.version.length !== 0) {
      const p03 = forTerminal(package_.version);
      printTintedTo(Destination.Stdout, c => `${c.d}@${formatted(f => escapeControlCharsFmt_RedactedBStr(p03, f))}${c.r}`);
    }
  }
  if (package_.spec.length === 0) {
    printTo(Destination.Stdout, `\n`);
    return;
  }
  const alias = package_.alias;
  if (alias !== null) {
    const p02 = alias;
    const p = forTerminal(package_.spec);
    printTintedTo(
      Destination.Stdout,
      c =>
        ` ${c.d}(requires ${formatted(f => escapeControlCharsFmt_BStr(p02, f))}@${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))})${c.r}\n`,
    );
    return;
  }
  const p02 = forTerminal(package_.spec);
  printTintedTo(Destination.Stdout, c => ` ${c.d}(requires ${formatted(f => escapeControlCharsFmt_RedactedBStr(p02, f))})${c.r}\n`);
}

class TreeContext implements Value {
  constructor(
    readonly allDependents: Pinned<HashMap<u32, Pinned<Vec<Pinned<DependentInfo>>>, AutoHashContext, typeof OfAutoHashContext21>>,
    readonly maxDepth: usize,
    /**
     * The packages that are being expanded right now. The value records whether a `*circular`
     * pointed at it.
     */
    readonly pathTracker: Inline<Pinned<HashMap<u32, boolean, AutoHashContext, typeof OfAutoHashContext21>>>,
    /**
     * The `(depth, cutoff)` of each printed subtree. A repeat that isn't shallower than `cutoff`
     * is printed as `*deduped`.
     */
    readonly expanded: Inline<Pinned<HashMap<u32, [usize, usize], AutoHashContext, typeof OfAutoHashContext21>>>,
  ) {}
}

/** Returns `(lines printed, cutoff)`. See `TreeContext.expanded`. */
function printDependencyTree(
  ctx: Pinned<TreeContext>,
  currentPkgId: u32,
  prefix: Bytes,
  depth: usize,
  printedBreakLine: boolean,
  parentIsWorkspace: boolean,
): [usize, usize] {
  const i = ctx.pathTracker.getIndex(currentPkgId, autoHashContextCtxHash_U32, autoHashContextCtxEql_U32);
  let x: Aim<boolean> | null;
  if (i !== null) {
    x =
      ctx.pathTracker.slots.room[i] !== null
        ? new ToPlace<boolean>(
            () => ctx.pathTracker.slots.room[i]![1],
            x2 => {
              ctx.pathTracker.slots.room[i] = [ctx.pathTracker.slots.room[i]![0], x2];
            },
          )
        : null;
  } else {
    x = null;
  }
  if (x !== null) {
    const pointedAtByCycle = x as Aim<boolean>;
    aim<boolean>(pointedAtByCycle, true);
    const p = prefix;
    printTintedTo(Destination.Stdout, c => `${c.d}${asUtf8(p)}\xe2\x94\x94\xe2\x94\x80 ${c.yellow}*circular${c.r}\n`);
    return [1, 0];
  }
  const x2 = ctx.expanded.get(currentPkgId, autoHashContextCtxHash_U32, autoHashContextCtxEql_U32);
  if (x2 !== null && depth >= x2[1]) {
    const cutoff = x2[1];
    const p = prefix;
    printTintedTo(Destination.Stdout, c => `${c.d}${asUtf8(p)}\xe2\x94\x94\xe2\x94\x80 *deduped${c.r}\n`);
    return [1, cutoff];
  }
  ctx.pathTracker.insertU32(currentPkgId, false);
  let lines: usize = 0;
  let cutoff: usize = 0;
  const dependents = ctx.allDependents.get(currentPkgId, autoHashContextCtxHash_U32, autoHashContextCtxEql_U32);
  if (dependents !== null) {
    // The root depends on every workspace, so it is left out of a workspace's dependents.
    const all = dependents.all();
    const sortedDependents = pinned(new Vec<Pinned<DependentInfo>>());
    for (const item of all) {
      if (!!(parentIsWorkspace && item.version.length === 0)) continue;
      sortedDependents.push(item.clone());
    }
    sortSliceBy(sortedDependents.all(), cmpDependents);
    const len = sortedDependents.length;
    const dependentInfos = sortedDependents.all();
    for (let depIdx = 0; depIdx < dependentInfos.length; depIdx++) {
      const dep = dependentInfos[depIdx];
      if (depth >= ctx.maxDepth) {
        const p = prefix;
        printTintedTo(Destination.Stdout, c => `${c.d}${asUtf8(p)}\xe2\x94\x94\xe2\x94\x80 (deeper dependencies hidden)${c.r}\n`);
        lines++;
        cutoff = depth;
        break;
      }
      const isDepLast = depIdx === len - 1;
      let branch: string;
      let nextSuffix: string;
      if (isDepLast) {
        branch = "\xe2\x94\x94\xe2\x94\x80 ";
        nextSuffix = "   ";
      } else {
        branch = "\xe2\x94\x9c\xe2\x94\x80 ";
        nextSuffix = "\xe2\x94\x82  ";
      }
      printPackageWithType(concat(prefix, bytesNear(branch)).bytes(), dep);
      lines++;
      const nextPrefix = pinned(concat(prefix, bytesNear(nextSuffix)));
      const printBreakLine = isDepLast && len > 1 && !printedBreakLine;
      const [subtreeLines, subtreeCutoff]: [usize, usize] = printDependencyTree(
        ctx,
        dep.pkgId,
        nextPrefix.bytes(),
        depth + 1,
        printedBreakLine || printBreakLine,
        dep.workspace,
      );
      lines += subtreeLines;
      // A dependent repeats one level deeper than this package does.
      cutoff = Math.max(cutoff, Math.max(subtreeCutoff - 1, 0));
      if (printBreakLine) {
        const p = prefix;
        printTintedTo(Destination.Stdout, c => `${c.d}${asUtf8(p)}${c.r}\n`);
      }
    }
  }
  if (ctx.pathTracker.remove(currentPkgId) === true && cutoff > 0) {
    // Their `*circular` replaced this cut-off subtree, and a repeat reaches it one level
    // further down.
    const iterator: Pinned<ValuesMut<u32, [usize, usize]>> = ctx.expanded.valuesMut();
    for (let item: [u32, Aim<[usize, usize]>] | null = iterator.inner.next_2(); item !== null; item = iterator.inner.next_2()) {
      const to = item[1];
      if (aimed<[usize, usize]>(to)[0] > depth)
        aim<[usize, usize]>(to, [aimed<[usize, usize]>(to)[0], Math.max(aimed<[usize, usize]>(to)[1], cutoff - 1)]);
    }
  }
  // A one-line subtree is no longer than the `*deduped` marker, so it is repeated instead.
  if (lines > 1) ctx.expanded.insert_2(currentPkgId, [depth, cutoff], autoHashContextCtxEql_U32);
  return [lines, cutoff];
}
