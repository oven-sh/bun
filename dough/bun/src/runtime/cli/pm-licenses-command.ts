"use on demand";
import { Buf, concat, orderOfBytes, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, bytesOf, isSame, kept, lower, startsWith, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, orNull } from "../../../rust/core.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { Vec, chunkByList, madeTimes, partitionPoint, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, int, letters, u64 } from "dough";
import { type ArrayIterator, type Expr, arrayIteratorNext } from "../../ast/expr.ts";
import { Log, Source } from "../../ast/index.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import {
  PathSep,
  escapeControlCharsFmt_BStr,
  escapeControlCharsFmt_RedactedBStr,
  forTerminal,
  formatJsonStringUtf8,
  jsonFormatterUTF8OptionsDefault,
  redactedFmt_BStr,
} from "../../bun-core/fmt.ts";
import { package_json_version_with_sha, startTime } from "../../bun-core/global.ts";
import { Destination, errGeneric, print, printStartEndStdout, printTintedTo, printTo } from "../../bun-core/output.ts";
import { eqlComptime } from "../../bun-core/string/immutable.ts";
import { FileKind, fdCwd } from "../../bun-core/util.ts";
import { StringHashMap } from "../../collections/array-hash-map.ts";
import type { DynamicBitSet } from "../../collections/bit-set.ts";
import { sortVecBy, sortVecUnstableBy } from "../../collections/index-sort.ts";
import { OfBytes3 } from "../../common/manuals.ts";
import { NodeLinker } from "../../install-types/node-linker.ts";
import { fmtStoreKey } from "../../install/isolated-install/store.ts";
import { type Lockfile, loadResultNodeLinker } from "../../install/lockfile.ts";
import { multiArrayListItemsName, multiArrayListItemsResolution } from "../../install/lockfile/package.ts";
import { Options, devPackagesFrom, packagesFrom } from "../../install/lockfile/reachable.ts";
import { TreeIteratorNodeModules } from "../../install/lockfile/tree.ts";
import { loadLockfileFromCwd } from "../../install/package-manager.ts";
import { LogLevel } from "../../install/package-manager/package-manager-options.ts";
import type { PackageManager } from "../../install/package-manager/process-dependency-list.ts";
import {
  RootSelection,
  selectLockfileWorkspaces,
  unmatchedMessage,
  warnUnmatched,
} from "../../install/package-manager/workspace-selection.ts";
import { type ResolutionType, TAG_Npm, TAG_Root, TAG_Symlink, TAG_Workspace } from "../../install/resolution.ts";
import { exit } from "../../model/core.ts";
import { flush, writer } from "../../model/core/output.ts";
import { nanoTimestamp } from "../../model/core/util/time.ts";
import { ThrownParsersErrorError } from "../../parsers/error.ts";
import { parsePackageJsonUtf8 } from "../../parsers/json.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { FileSystem } from "../../resolver/index.ts";
import { packageManagerCommandHandleLoadLockfileErrorsFor } from "./package-manager-command.ts";
import { type SemverStringString, stringSlice } from "../../semver/index.ts";
import type { VersionType } from "../../semver/version.ts";
import { Dir } from "../../sys/dir.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { existsZ, iterateDir } from "../../sys/index.ts";
import { asUtf8 } from "../../../rust/highway.ts";

const UNKNOWN_LICENSE: Bytes = bytesOf("Unknown");

const MAX_SCAN_DEPTH: usize = 64;

class PackageInfo implements Value {
  constructor(
    public name: Bytes | null,
    readonly version: Bytes | null,
    readonly license: Bytes,
    readonly homepage: Bytes | null,
    readonly author: Bytes | null,
    readonly description: Bytes | null,
    readonly path: Bytes,
  ) {}

  moved(): PackageInfo {
    return new PackageInfo(this.name, this.version, this.license, this.homepage, this.author, this.description, this.path);
  }
}

class Entry implements Value {
  constructor(
    public license: Bytes,
    readonly name: Bytes,
    readonly version: Bytes,
    readonly path: Bytes,
    readonly semver: VersionType<u64> | null,
    readonly homepage: Bytes | null,
    readonly author: Bytes | null,
    readonly description: Bytes | null,
    readonly devOnly: boolean,
  ) {}
}

/** Lazily-scanned, sorted entry names of `node_modules/.bun/`; `null` until first needed. */
export class BunStore implements Value {
  constructor(public entries: Pinned<Vec<Bytes>> | null) {}

  static init(): BunStore {
    return new BunStore(null);
  }

  readInfo(
    this: Pinned<BunStore>,
    topLevelDir: Bytes,
    pkgName: SemverStringString,
    resolution: Pinned<ResolutionType<u64>>,
    buf: Bytes,
    log: Log,
  ): Pinned<PackageInfo> | null {
    const entry = this.lookup(topLevelDir, pkgName, resolution, buf);
    if (entry === null) return null;
    const dir = pinned(
      GenericPath.fromParts([topLevelDir, letters("node_modules/.bun"), entry, letters("node_modules"), stringSlice(pkgName, buf)]),
    );
    return readPackageInfo(dir.asSlice(), log);
  }

  lookup(
    this: Pinned<BunStore>,
    topLevelDir: Bytes,
    pkgName: SemverStringString,
    resolution: Pinned<ResolutionType<u64>>,
    buf: Bytes,
  ): Bytes | null {
    if (this.entries === null) {
      const self = pinned(GenericPath.fromParts([topLevelDir, letters("node_modules/.bun")]));
      const listing = pinned(listDir(self.asSlice()));
      const all = listing.all();
      const entries = pinned(new Vec<Bytes>());
      entries.reserve(all.length);
      for (const item of all) entries.push(item[0]);
      this.entries = entries;
    }
    const entries = this.entries;
    if (entries.length === 0) return null;
    const key = pinned(new Buf());
    key.addText(displayed(fmtStoreKey(pkgName, resolution, buf)));
    const i = partitionPoint(entries.room, 0, entries.length, e => orderOfBytes(e, key.bytes()) < 0);
    if (i >= entries.length) return null;
    const entry = entries.room[i];
    const exact = isSame(entry, key.bytes());
    const peerSuffixed = entry.length > key.length && startsWith(entry, key.bytes()) && entry[key.length] === ch("+");
    return exact || peerSuffixed ? entry : null;
  }
}

class DiskIndex implements Value {
  constructor(public entries: Pinned<StringHashMap<Pinned<PackageInfo>, Vec<Pinned<PackageInfo>>, typeof OfBytes3>> | null) {}

  take(this: Pinned<DiskIndex>, topLevelDir: Bytes, log: Log, name: Bytes, version: Bytes): Pinned<PackageInfo> | null {
    if (this.entries === null) {
      const entries = pinned(StringHashMap.default2<Pinned<PackageInfo>, typeof OfBytes3>(OfBytes3));
      const nodeModules = pinned(GenericPath.fromParts([topLevelDir, letters("node_modules")]));
      DiskIndex.scanNodeModules(nodeModules, 0, log, entries);
      this.entries = entries;
    }
    const entries = this.entries;
    const buffer = pinned(diskKey(name, version));
    return entries.inner.removeBytes(buffer.bytes());
  }

  static scanNodeModules(
    path: Pinned<GenericPath<Pinned<HeapBackend>>>,
    depth: usize,
    log: Log,
    out: Pinned<StringHashMap<Pinned<PackageInfo>, Vec<Pinned<PackageInfo>>, typeof OfBytes3>>,
  ): void {
    const all = listDir(path.asSlice()).all();
    for (const [name, kind] of all) {
      if (startsWithText(name, ".") || (depth > 0 && kind === FileKind.SymLink)) continue;
      using entryPath = pinned(path.pushScoped(name));
      if (!startsWithText(name, "@")) {
        DiskIndex.scanPackage(entryPath.path, depth, log, out);
      } else {
        const dir = listDir(entryPath.path.asSlice()).all();
        for (const [scopedName, scopedKind] of dir) {
          if (startsWithText(scopedName, ".") || (depth > 0 && scopedKind === FileKind.SymLink)) continue;
          using made = pinned(entryPath.path.pushScoped(scopedName));
          DiskIndex.scanPackage(made.path, depth, log, out);
        }
      }
    }
  }

  static scanPackage(
    path: Pinned<GenericPath<Pinned<HeapBackend>>>,
    depth: usize,
    log: Log,
    out: Pinned<StringHashMap<Pinned<PackageInfo>, Vec<Pinned<PackageInfo>>, typeof OfBytes3>>,
  ): void {
    const info = readPackageInfo(path.asSlice(), log);
    if (info !== null) {
      const { name, version } = info;
      if (name !== null && version !== null) {
        const key = pinned(diskKey(name, version));
        if (!out.inner.containsKeyBytes(key.bytes())) out.putVec(key.bytes(), info);
      }
    }
    if (depth < MAX_SCAN_DEPTH) {
      using made = pinned(path.pushScoped(letters("node_modules")));
      DiskIndex.scanNodeModules(made.path, depth + 1, log, out);
    }
  }
}

export class LicensesFlags implements Value {
  constructor(
    readonly devOnly: boolean,
    readonly long: boolean,
  ) {}
}

export function pmLicensesCommandExec(pm: PackageManager, positionals: Lasting<Bytes[]>, originalCwd: Bytes, flags: LicensesFlags): void {
  "use tool";
  const logLevel = pm.options.logLevel;
  const notSilent = logLevel !== LogLevel.Silent;
  if (positionals.length > 1) {
    const subcommand = positionals[1];
    if (!eqlComptime(subcommand, letters("list")) && !eqlComptime(subcommand, letters("ls"))) {
      if (notSilent) {
        errGeneric('unknown subcommand "{s}" for bun pm licenses', [asUtf8(subcommand)]);
        printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} did you mean 'bun pm licenses list'?\n`);
      }
      exit(1);
    }
    if (positionals.length > 2) {
      if (notSilent) errGeneric("bun pm licenses {s} does not take arguments", [asUtf8(subcommand)]);
      exit(1);
    }
  }
  const load = loadLockfileFromCwd(pm, true);
  packageManagerCommandHandleLoadLockfileErrorsFor(load, logLevel, "list");
  const isolated = loadResultNodeLinker(load, pm.lockfile, pm.options.nodeLinker) === NodeLinker.Isolated;
  const { jsonOutput, localPackageFeatures: features } = pm.options;
  const lockfile = pm.lockfile;
  if (flags.devOnly && !features.devDependencies) {
    if (notSilent) errGeneric("--dev cannot be combined with --prod or --omit=dev");
    exit(1);
  }
  const topLevelDir = FileSystem.get().topLevelDir();
  const self = pinned(GenericPath.fromParts([topLevelDir, letters("node_modules")]));
  if (!existsZ(self.asSlice())) {
    if (notSilent) {
      errGeneric("node_modules not found, nothing to list");
      printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} run 'bun install' first\n`);
    }
    exit(1);
  }
  const filterPatterns = pm.options.filterPatterns;
  let roots: Pinned<Vec<u32>>;
  let followWorkspaceEdges: boolean;
  if (filterPatterns.length === 0) {
    roots = vecOf([pm.rootPackageId.get(lockfile, pm.workspaceNameHash)]);
    followWorkspaceEdges = true;
  } else {
    const selection = selectLockfileWorkspaces(lockfile, filterPatterns, originalCwd, RootSelection.Implicit);
    if (selection.ids.length === 0) {
      if (notSilent) errGeneric("{}", [asUtf8(unmatchedMessage(filterPatterns).bytes())]);
      exit(1);
    }
    if (notSilent) warnUnmatched(filterPatterns, selection.unmatchedPatterns.all());
    roots = selection.ids;
    followWorkspaceEdges = false;
  }
  // After the exits above so error output keeps a clean stdout.
  if (pm.options.shouldPrintCommandName() && !jsonOutput) {
    const p = package_json_version_with_sha;
    printTintedTo(Destination.Stdout, c => `${c.r}${c.b}bun pm licenses ${c.r}${c.d}v${p}${c.r}\n\n`);
    flush();
  }
  const options = pinned(
    new Options(
      /* root */ 0,
      features.devDependencies,
      features.optionalDependencies,
      features.peerDependencies,
      /* optionalPeer */ features.peerDependencies,
      /* bundled */ true,
      /* platform */ [pm.options.cpu, pm.options.os, pm.options.libc],
    ),
  );
  const resolutions = lockfile.buffers.resolutions.all();
  const walk = flags.devOnly
    ? (a: Lockfile, b: Lasting<u32[]>, c: Lasting<u32[]>, d: boolean, e: Pinned<Options>): Pinned<DynamicBitSet> => {
        return devPackagesFrom(a, b, c, d, e);
      }
    : (a: Lockfile, b: Lasting<u32[]>, c: Lasting<u32[]>, d: boolean, e: Pinned<Options>): Pinned<DynamicBitSet> => {
        return packagesFrom(a, b, c, d, e);
      };
  const wanted = walk(lockfile, resolutions, roots.all(), followWorkspaceEdges, options);
  const production: Pinned<DynamicBitSet> | null =
    !jsonOutput && features.devDependencies
      ? packagesFrom(
          lockfile,
          resolutions,
          roots.all(),
          followWorkspaceEdges,
          new Options(
            options.root,
            /* dev */ false,
            options.optional,
            options.peer,
            options.optionalPeer,
            options.bundled,
            options.platform,
          ),
        )
      : null;
  const locations = pinned(treeLocations(lockfile));
  const packages = lockfile.packages;
  const pkgNames = multiArrayListItemsName(packages);
  const pkgResolution = multiArrayListItemsResolution(packages);
  const buf = lockfile.buffers.stringBytes.bytes();
  const log = Log.init();
  const store = pinned(BunStore.init());
  const disk = pinned(new DiskIndex(null));
  const entries = pinned(new Vec<Pinned<Entry>>());
  // Packages whose installed copy is not the version in bun.lock. They are listed under the
  // version in the installed package.json.
  const otherVersions = pinned(new Vec<Pinned<Entry>>());
  let missing: usize = 0;
  let checked: usize = 0;
  const end = packages.len;
  for (let pkgId = 0; pkgId < end; pkgId++) {
    if (!wanted.isSet(pkgId)) continue;
    const resolution = pkgResolution[pkgId];
    if ((resolution.tag as u8) === TAG_Root || (resolution.tag as u8) === TAG_Workspace || (resolution.tag as u8) === TAG_Symlink) continue;
    checked++;
    let version: Pinned<Buf> = new Buf();
    version.addText(formatted(f => resolution.fmt(buf, PathSep.Posix).fmt(f)));
    const isNpm = resolution.tag === TAG_Npm;
    let info: Pinned<PackageInfo> | null = isolated ? store.readInfo(topLevelDir, pkgNames[pkgId], resolution, buf, log) : null;
    let otherVersion: Pinned<PackageInfo> | null = null;
    if (info === null) {
      const location = locations.room[pkgId];
      if (location !== null) {
        const self2 = pinned(GenericPath.fromParts([topLevelDir, location]));
        info = readPackageInfo(self2.asSlice(), log);
      }
      if (isNpm) {
        const info2 = info;
        if (info2 !== null && info2.version !== null && !isSame(info2.version, version.bytes())) {
          const old = info;
          info = null;
          otherVersion = old;
        } else {
          otherVersion = null;
        }
      }
    }
    if (info === null && !isolated) info = store.readInfo(topLevelDir, pkgNames[pkgId], resolution, buf, log);
    if (info === null && isNpm) info = disk.take(topLevelDir, log, stringSlice(pkgNames[pkgId], buf), version.bytes());
    let info4: Pinned<PackageInfo>;
    let list: Pinned<Vec<Pinned<Entry>>>;
    if (info !== null) {
      info4 = info;
      list = entries;
    } else if (info === null && otherVersion !== null) {
      const installed = otherVersion.version;
      if (installed !== null) version = Buf.of(installed);
      info4 = otherVersion;
      list = otherVersions;
    } else {
      missing++;
      continue;
    }
    list.push(
      new Entry(
        info4.license,
        kept(stringSlice(pkgNames[pkgId], buf)),
        version.bytes(),
        info4.path,
        /* semver */ isNpm ? resolution.npm().version : null,
        info4.homepage,
        info4.author,
        info4.description,
        /* devOnly */ production !== null && !production.isSet(pkgId),
      ),
    );
  }
  // A copy on disk that is already listed, for the bun.lock package it matches, is not listed
  // twice. The package it was found for counts as missing.
  for (const entry of otherVersions.all()) {
    if (entries.all().some(x => isSame(x.path, entry.path))) missing++;
    else entries.push(entry);
  }
  sortVecBy(entries, (a: Pinned<Entry>, b: Pinned<Entry>): int => {
    const order = licenseOrder(a.license, b.license);
    const order2 = order !== 0 ? order : orderOfBytes(a.name, b.name);
    let x: int;
    if (order2 !== 0) {
      x = order2;
    } else {
      const semver = a.semver;
      const y = b.semver;
      x =
        semver !== null && y !== null
          ? semver.order(y, buf, buf)
          : semver !== null && y === null
            ? -1
            : semver === null && y !== null
              ? 1
              : 0;
    }
    return x !== 0 ? x : orderOfBytes(a.version, b.version);
  });
  if (jsonOutput) printJson(entries.all());
  else printText(entries.all(), flags.long, checked, pm.options.shouldPrintCommandName());
  flush();
  if (missing > 0 && notSilent) {
    if (missing === 1) {
      printTintedTo(Destination.Stderr, c => `${c.yellow}warn${c.r}${c.d}:${c.r} 1 package in bun.lock is not installed and was skipped\n`);
      flush();
    } else {
      const p = missing;
      printTintedTo(
        Destination.Stderr,
        c => `${c.yellow}warn${c.r}${c.d}:${c.r} ${p} packages in bun.lock are not installed and were skipped\n`,
      );
      flush();
    }
    printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} run 'bun install' first\n`);
    flush();
  }
}

/** Unknown last; otherwise case-insensitive ignoring a leading `(`, so identical licenses stay adjacent for grouping. */
function licenseOrder(a: Bytes, b: Bytes): int {
  const same = isSame(a, UNKNOWN_LICENSE);
  const isSame2 = isSame(b, UNKNOWN_LICENSE);
  const order = bitOf(same) - bitOf(isSame2);
  let x: int;
  if (order !== 0) {
    x = order;
  } else {
    const aKey = stripPrefix(a, "(") ?? a;
    const bKey = stripPrefix(b, "(") ?? b;
    const all = pinned(new Buf());
    all.reserve(aKey.length);
    for (const item of aKey) all.push(lower(item));
    const buf = pinned(new Buf());
    buf.reserve(bKey.length);
    for (const item of bKey) buf.push(lower(item));
    x = orderOfBytes(all.bytes(), buf.bytes());
  }
  return x !== 0 ? x : orderOfBytes(a, b);
}

function treeLocations(lockfile: Lockfile): Vec<Bytes | null> {
  const len = lockfile.packages.len;
  const out = pinned(vecOf(madeTimes(len, (): Bytes | null => null)));
  const dependencies = lockfile.buffers.dependencies.all();
  const resolutions = lockfile.buffers.resolutions.all();
  const buf = lockfile.buffers.stringBytes.bytes();
  const it = pinned(TreeIteratorNodeModules.init(lockfile));
  for (let folder = it.next(null); folder !== null; folder = it.next(null)) {
    for (const depId of folder.dependencies) {
      const pkgId = resolutions[depId];
      if (pkgId >= len || out.room[pkgId] !== null) continue;
      const relativePath = folder.relativePath;
      const alias = stringSlice(dependencies[depId].name, buf);
      const location = pinned(GenericPath.fromParts([relativePath, alias]));
      const next = kept(location.asSlice());
      out.room[pkgId] = next;
    }
  }
  return out.moved();
}

function readPackageInfo(dir: Bytes, log: Log): Pinned<PackageInfo> | null {
  const path = pinned(GenericPath.fromParts([dir, letters("package.json")]));
  const contents: Pinned<Buf> | null = orNull(() => File.readFromFd(fdCwd(), path.asSlice()), ThrownSysErrorError);
  if (contents === null) return null;
  const source = pinned(Source.initPathString(path.asSlice(), contents.bytes()));
  const json = parsePackageJsonUtf8(source, log);
  if (!(json instanceof ThrownParsersErrorError)) {
    const name = stringField(json, letters("name"));
    const version: Bytes | null = stringField(json, letters("version"));
    return new PackageInfo(
      name,
      version,
      licenseOf(json),
      /* homepage */ stringField(json, letters("homepage")) ?? repositoryOf(json),
      authorOf(json),
      /* description */ stringField(json, letters("description")),
      /* path */ kept(dir),
    );
  }
  return new PackageInfo(
    /* name */ null,
    /* version */ null,
    kept(UNKNOWN_LICENSE),
    /* homepage */ null,
    /* author */ null,
    /* description */ null,
    /* path */ kept(dir),
  );
}

function strOf(expr: Expr): Bytes | null {
  const exprString = expr.asString();
  return exprString !== null && exprString.length !== 0 ? exprString : null;
}

function stringField(json: Expr, key: Bytes): Bytes | null {
  const expr = json.get(key);
  if (expr !== null) {
    const str = strOf(expr);
    return str !== null ? kept(str) : null;
  }
  return null;
}

function stringOrType(expr: Expr): Bytes | null {
  "use inline";
  const str = strOf(expr);
  const bytes = str !== null ? kept(str) : stringField(expr, letters("type"));
  return bytes ?? stringField(expr, letters("name"));
}

function parseLicenseField(field: Expr): Bytes | null {
  const value = stringOrType(field);
  if (value !== null) return value;
  const collected = pinned(new Vec<Bytes>());
  const array = field.asArray();
  if (array === null) return null;
  let items = array;
  for (;;) {
    const ref = new Ref<ArrayIterator>(items);
    const item = arrayIteratorNext(ref);
    items = ref.value;
    if (item === null) break;
    const value = stringOrType(item);
    if (value !== null) collected.push(value);
  }
  const x = collected.length;
  if (x === 0) return null;
  if (x === 1) return collected.length > 0 ? collected.pop() : null;
  const joined = pinned(new Buf());
  let isFirst = true;
  for (const item of collected.all()) {
    if (!isFirst) joined.addShort(0x20524f20n, 4);
    isFirst = false;
    joined.add(item);
  }
  const buffer = pinned(concat(letters("("), joined.bytes(), letters(")")));
  return buffer.bytes();
}

function licenseOf(json: Expr): Bytes {
  const field = json.get(letters("license"));
  const bytes = field !== null ? parseLicenseField(field) : null;
  let bytes2: Bytes | null;
  if (bytes !== null) {
    bytes2 = bytes;
  } else {
    const field = json.get(letters("licenses"));
    bytes2 = field !== null ? parseLicenseField(field) : null;
  }
  return bytes2 ?? kept(UNKNOWN_LICENSE);
}

function repositoryOf(json: Expr): Bytes | null {
  const repository = json.get(letters("repository"));
  if (repository === null) return null;
  const str = strOf(repository);
  return str !== null ? kept(str) : stringField(repository, letters("url"));
}

function authorOf(json: Expr): Bytes | null {
  const author = json.get(letters("author"));
  if (author === null) return null;
  const s = strOf(author);
  if (s !== null) return kept(s);
  const out = pinned(new Buf());
  const expr = author.get(letters("name"));
  const name = expr !== null ? strOf(expr) : null;
  if (name !== null) out.add(name);
  const authorLetters = author.get(letters("email"));
  const email = authorLetters !== null ? strOf(authorLetters) : null;
  if (email !== null) {
    if (out.length !== 0) out.push(ch(" "));
    out.push(ch("<"));
    out.add(email);
    out.push(ch(">"));
  }
  const letters2 = author.get(letters("url"));
  const url = letters2 !== null ? strOf(letters2) : null;
  if (url !== null) {
    if (out.length !== 0) out.push(ch(" "));
    out.push(ch("("));
    out.add(url);
    out.push(ch(")"));
  }
  return out.length !== 0 ? out.bytes() : null;
}

/** Sorted by name: readdir order differs per filesystem and `DiskIndex` keeps the first copy it sees. */
function listDir(path: Bytes): Vec<[Bytes, FileKind]> {
  const out = pinned(new Vec<[Bytes, FileKind]>());
  const result = caught(() => Dir.open(path), ThrownSysErrorError);
  if (!!(result instanceof ThrownSysErrorError)) return out.moved();
  using dir = result;
  const iter = pinned(iterateDir(dir.fd));
  for (;;) {
    const entry = caught(() => iter.next(), ThrownSysErrorError);
    if (!(!(entry instanceof ThrownSysErrorError) && entry !== null)) break;
    out.push([kept(entry.name), entry.kind]);
  }
  sortVecUnstableBy(out, (a, b) => orderOfBytes(a[0], b[0]));
  return out.moved();
}

function diskKey(name: Bytes, version: Bytes): Buf {
  return concat(name, letters("@"), version);
}

function plural(n: usize): string {
  "use inline";
  if (n === 1) return "";
  return "s";
}

function printText(entries: Lasting<Pinned<Entry>[]>, long: boolean, checked: usize, summary: boolean): void {
  if (entries.length === 0) {
    printTo(Destination.Stdout, "No packages to list");
    if (summary) {
      const p = plural(checked);
      printTintedTo(Destination.Stdout, c => ` ${c.d}(checked ${checked} package${p} in bun.lock)${c.r} `);
      printStartEndStdout(startTime(), nanoTimestamp());
    }
    printTo(Destination.Stdout, "\n");
    return;
  }
  let licenses: usize = 0;
  for (const group of chunkByList(entries, (a, b) => isSame(a.license, b.license))) {
    if (licenses > 0) print("\n");
    licenses++;
    const p = group[0].license;
    const groupP = group.length;
    printTintedTo(Destination.Stdout, c => `${c.b}${formatted(f => escapeControlCharsFmt_BStr(p, f))}${c.r} ${c.d}(${groupP})${c.r}\n`);
    for (let i = 0; i < group.length; i++) {
      const entry = group[i];
      const last = i + 1 === group.length;
      const p02 = last ? "\xe2\x94\x94\xe2\x94\x80\xe2\x94\x80" : "\xe2\x94\x9c\xe2\x94\x80\xe2\x94\x80";
      const p12 = entry.name;
      const p = forTerminal(entry.version);
      printTintedTo(
        Destination.Stdout,
        c =>
          `${c.d}${p02}${c.r} ${formatted(f => escapeControlCharsFmt_BStr(p12, f))}${c.d}@${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))}${c.r}`,
      );
      if (entry.devOnly) {
        printTintedTo(Destination.Stdout, c => ` ${c.d}(dev)${c.r}`);
      }
      print("\n");
      if (long) {
        const bytess: Lasting<(Bytes | null)[]> = [entry.author, entry.description, entry.homepage];
        for (const field of bytess) {
          if (field === null) continue;
          if (last) {
            const p03 = field;
            printTintedTo(Destination.Stdout, c => `    ${c.d}${formatted(f => escapeControlCharsFmt_BStr(p03, f))}${c.r}\n`);
          } else {
            const p03 = field;
            printTintedTo(Destination.Stdout, c => `${c.d}\xe2\x94\x82   ${formatted(f => escapeControlCharsFmt_BStr(p03, f))}${c.r}\n`);
          }
        }
      }
    }
  }
  if (summary) {
    const p = entries.length;
    const p2 = plural(entries.length);
    const p3 = plural(licenses);
    const p4 = plural(checked);
    const p5 = licenses;
    printTintedTo(
      Destination.Stdout,
      c => `\n${c.b}${p}${c.r} package${p2} across ${p5} license${p3} ${c.d}(checked ${checked} package${p4} in bun.lock)${c.r} `,
    );
    printStartEndStdout(startTime(), nanoTimestamp());
    printTo(Destination.Stdout, "\n");
  }
}

function jsonString(out: Pinned<Buf>, s: Bytes): void {
  "use inline";
  out.addText(displayed(formatJsonStringUtf8(s, jsonFormatterUTF8OptionsDefault())));
}

function printJson(entries: Lasting<Pinned<Entry>[]>): void {
  const out = pinned(new Buf());
  if (entries.length === 0) {
    out.addShort(0xa7d7bn, 3);
    let result: true | ThrownErrorError;
    try {
      writer().writeAll(out.bytes());
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      result = e;
    }
    return;
  }
  out.addShort(0xa7bn, 2);
  const all = chunkByList(entries, (a, b) => isSame(a.license, b.license));
  for (let licenseIndex = 0; licenseIndex < all.length; licenseIndex++) {
    const sameLicense = all[licenseIndex];
    const license = sameLicense[0].license;
    if (licenseIndex > 0) out.addShort(0xa2cn, 2);
    out.addShort(0x2020n, 2);
    jsonString(out, license);
    out.addShort(0x5b203an, 3);
    const chunk = chunkByList(sameLicense, (a, b) => isSame(a.name, b.name));
    for (let nameIndex = 0; nameIndex < chunk.length; nameIndex++) {
      const sameName = chunk[nameIndex];
      if (nameIndex > 0) out.push(ch(","));
      out.addText('\n    {\n      "name": ');
      jsonString(out, sameName[0].name);
      const kept = pinned(new Vec<Pinned<Entry>>());
      for (const entry of sameName) if (kept.length === 0 || !isSame(kept.room[kept.length - 1].version, entry.version)) kept.push(entry);
      out.addText(',\n      "versions": [');
      const entrys = kept.all();
      for (let i = 0; i < entrys.length; i++) {
        const entry = entrys[i];
        if (i > 0) out.addShort(0x202cn, 2);
        const version = formatted(f => redactedFmt_BStr(entry.version, f));
        jsonString(out, bytesNear(version));
      }
      out.addText('],\n      "paths": [');
      const keptEntrys = kept.all();
      for (let i = 0; i < keptEntrys.length; i++) {
        const entry = keptEntrys[i];
        if (i > 0) out.addShort(0x202cn, 2);
        jsonString(out, entry.path);
      }
      out.addText('],\n      "license": ');
      jsonString(out, license);
      const newest = sameName[sameName.length - 1];
      const extra: [[Bytes, Bytes | null], [Bytes, Bytes | null], [Bytes, Bytes | null]] = [
        [letters("author"), newest.author],
        [letters("description"), newest.description],
        [letters("homepage"), newest.homepage],
      ];
      for (const [key, value] of [extra[0], extra[1], extra[2]] as const) {
        if (value !== null) {
          out.addText(',\n      "');
          out.add(key);
          out.addShort(0x203a22n, 3);
          jsonString(out, value);
        }
      }
      out.addShort(0x7d202020200an, 6);
    }
    out.addShort(0x5d20200an, 4);
  }
  out.addShort(0xa7d0an, 3);
  let result: true | ThrownErrorError;
  try {
    writer().writeAll(out.bytes());
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    result = e;
  }
}
