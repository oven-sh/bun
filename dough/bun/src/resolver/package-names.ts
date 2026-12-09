"use on demand";
import { Buf, concat, orderOfBytes } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, endsWithText, isSame, isText, lower, startsWith, startsWithText } from "../../rust/bytes.ts";
import { caught, holdsFor, isSomeAnd, orNull } from "../../rust/core.ts";
import { ThrownUsize, lastPositionFrom, positionFrom } from "../../rust/lists.ts";
import { mappedBytes } from "../../rust/rare.ts";
import { Vec, mappedList, partitionPoint, pinned, searchBy, sortPart, vecOf } from "../../rust/vec.ts";
import { bitOf, ch, int, letters, subarray } from "dough";
import { ImportKind, Log } from "../ast/index.ts";
import { SetForScope2 } from "../bun-core/global.ts";
import { immutableLastIndexOfChar } from "../bun-core/string/immutable.ts";
import { RESOLVE_PACKAGE_AMONG_TABLE } from "../common/tables.ts";
import { CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { Successors } from "../model/core/iter/sources/successors.ts";
import { Split } from "../model/core/slice/iter.ts";
import { extension as pathsExtension, hasTrailingSep, isAbsolute, isSep, toNative, withoutTrailingSep } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { toPortable } from "../paths/portable.ts";
import { ENDS_SEARCH, LEADS_OUTSIDE, LEADS_OUTSIDE_AS_FOLDER, compareSourcePaths, publicPathFromRoot } from "./compiled-program.ts";
import type { DirInfo } from "./dir-info.ts";
import { ThrownResolverErrorError } from "./error.ts";
import { FileSystem, dirnameStoreAppendParts, dirnameStoreAppendSlice } from "./index.ts";
import { type ExportsMap, Package } from "./package-json.ts";
import {
  type Resolver,
  type TSConfigRef,
  TSConfigRefKind,
  ToLogOfResolver,
  ToPreferModuleFieldOfResolver,
  resolveKeepingSep,
  rewrittenFileExtensions,
} from "./resolver.ts";
import type { Result } from "./result.ts";
import { mutexGuardDrop } from "../threading/mutex.ts";

const LIST_OTHER_NAMES_TABLE: Lasting<Bytes[]> = [NOTHING, letters(".js"), letters(".jsx")];
const LIST_OTHER_NAMES_JS_ETC: Lasting<Bytes[]> = [NOTHING, letters(".js"), letters(".jsx"), letters(".mjs")];
const LIST_OTHER_NAMES_CJS: Lasting<Bytes[]> = [NOTHING, letters(".cjs")];

/** A file or a folder: where it is on the disk of the build, and where in the executable. */
export class BuildPaths implements Value {
  constructor(
    readonly sourcePath: Bytes,
    readonly publicPath: Bytes,
  ) {}

  equals(buildPaths: BuildPaths): boolean {
    return isSame(this.sourcePath, buildPaths.sourcePath) && isSame(this.publicPath, buildPaths.publicPath);
  }

  cmp(other: BuildPaths): int {
    "use inline";
    const cmp = orderOfBytes(this.sourcePath, other.sourcePath);
    if (cmp === 0) return orderOfBytes(this.publicPath, other.publicPath);
    return cmp;
  }
}

/** `compiledProgram::CompiledPackageName`, with positions in the list of entry points that was asked about. */
export class PackageName implements Value {
  constructor(
    readonly publicPath: Inline<Pinned<Buf>>,
    readonly required: u32 | null,
    readonly imported: u32 | null,
    readonly hidesOtherPaths: boolean,
    public isHiddenFromRequire: boolean,
    public isHiddenFromImport: boolean,
  ) {}
}

/** A name that the build asked for from `directory`, and that the "exports" of its package turned away. */
export class RefusedName implements Value {
  constructor(
    readonly directory: Pinned<Buf>,
    readonly specifier: Pinned<Buf>,
    readonly isRequire: boolean,
  ) {}
}

/** `compiledProgram::CompiledPathAlias` */
export class PathAlias implements Value {
  constructor(
    readonly folder: Pinned<Buf>,
    readonly key: Pinned<Buf>,
    readonly target: Pinned<Buf>,
    readonly isBaseUrl: boolean,
  ) {}
}

/** A name that code from disk may ask for and that leads to a file of the program, which need not be an entry point: public paths. */
export class FurtherPackageName implements Value {
  constructor(
    readonly path: Inline<Pinned<Buf>>,
    readonly required: Pinned<Buf> | null,
    readonly imported: Pinned<Buf> | null,
    readonly hidesOtherPaths: boolean,
  ) {}
}

const NODE_MODULES: Bytes = bytesOf("node_modules");

function lastComponent(path: Bytes): Bytes {
  const lastPosition = lastPositionFrom(0, path.length, i => isSep(path[i]));
  return path.subarray(lastPosition !== null ? lastPosition + 1 : 0);
}

function parent(path: Bytes): Bytes | null {
  const separator = lastPositionFrom(0, path.length, i => isSep(path[i]));
  if (separator === null) return null;
  return separator > 0 ? path.subarray(0, separator) : null;
}

/** The name of the package that the file belongs to by its place below the innermost `node_modules`. */
function findNameOfPackage(file: Bytes): Pinned<Buf> | null {
  let below: [Bytes, Bytes] = [NOTHING, NOTHING];
  const fileParent = parent(file);
  if (fileParent === null) return null;
  let folder = fileParent;
  while (!isSame(lastComponent(folder), NODE_MODULES)) {
    below = [lastComponent(folder), below[0]];
    const folderParent = parent(folder);
    if (folderParent === null) return null;
    folder = folderParent;
  }
  const bytes = below;
  if (bytes[0].length === 0) return null;
  if (bytes[1].length === 0) {
    const scope = bytes[0];
    if (startsWithText(scope, "@")) return null;
  }
  const [scope, name] = bytes;
  if (startsWithText(scope, "@")) return concat(scope, letters("/"), name);
  const bytesName = bytes[0];
  return Buf.of(bytesName);
}

/** What is left of `path` behind `folder`. The compiler writes `C:/a/b.js` where the resolver writes `C:\a\b.js`. */
function stripFolder(path: Bytes, folder: Bytes): Bytes | null {
  const at = folder.length;
  if (at > path.length) return null;
  const start = path.subarray(0, at);
  const rest = path.subarray(at);
  return compareSourcePaths(start, folder) === 0 ? rest : null;
}

/** The folder and those above it for as long as both of its paths go up together. */
function withFoldersAbove(folder: BuildPaths): Successors<BuildPaths> {
  return new Successors<BuildPaths>(folder, folder2 => {
    if (!isSame(lastComponent(folder2.sourcePath), lastComponent(folder2.publicPath))) return null;
    const sourcePath = parent(folder2.sourcePath);
    if (sourcePath === null) return null;
    const publicPath = parent(folder2.publicPath);
    if (publicPath === null) return null;
    return new BuildPaths(sourcePath, publicPath);
  });
}

/** The folders and those above them, but for `node_modules` folders. A folder comes after those above it. */
function listPlaces(folders: Lasting<BuildPaths[]>): Vec<BuildPaths> {
  const places = pinned(new Vec<BuildPaths>());
  for (const part of folders) {
    const iterator = pinned(withFoldersAbove(part));
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) places.push(next);
  }
  places.retain(place => {
    return !isSame(lastComponent(place.sourcePath), NODE_MODULES);
  });
  sortPart(places.room, 0, places.length, (x, y) => x.cmp(y));
  places.dedup((x, y) => x.equals(y));
  return places.moved();
}

function isInsideNodeModules(folder: Bytes): boolean {
  const iterator = pinned(new Split<u8, Bytes>(folder, given => isSep(given), false));
  let found: boolean = false;
  for (let next = iterator.next_2(); next !== null; next = iterator.next_2()) {
    if (isSame(next, NODE_MODULES)) {
      found = true;
      break;
    }
  }
  return found;
}

/** `path` as a specifier relative to `folder`. Both are absolute. */
function toRelativeSpecifier(folder: Bytes, path: Bytes): Pinned<Buf> | null {
  const self = pinned(GenericPath.relative(folder, path).intoPortable());
  const relative = self.asSlice();
  if (isAbsolute(relative)) return null;
  if (startsWithText(relative, "../") || isText(relative, "..")) return Buf.of(relative);
  return concat(letters("./"), relative);
}

/** `names` and the names that the program itself writes for `entryPoints`: the public path that each would have as a file, and the file that it leads to. */
export function addWrittenNames(
  names: Pinned<Vec<Pinned<PackageName>>>,
  written: Lasting<BuildPaths[]>,
  entryPoints: Lasting<BuildPaths[]>,
): Vec<Pinned<PackageName>> {
  for (const name of written) {
    const position = positionFrom(0, entryPoints.length, i => compareSourcePaths(entryPoints[i].sourcePath, name.sourcePath) === 0);
    if (position === null) continue;
    const portable = toPortable(name.publicPath);
    const buf: Pinned<Buf> = portable.kind === CowKind.Borrowed ? Buf.of(portable.value) : portable.value;
    names.push(
      new PackageName(
        /* publicPath */ buf.moved(),
        /* required */ position >>> 0,
        /* imported */ position >>> 0,
        /* hidesOtherPaths */ false,
        /* isHiddenFromRequire */ false,
        /* isHiddenFromImport */ false,
      ),
    );
  }
  sortPart(names.room, 0, names.length, (x, y) => orderOfBytes(x.publicPath.bytes(), y.publicPath.bytes()));
  names.dedupAt((i, k) => isSame(names.room[i].publicPath.bytes(), names.room[k].publicPath.bytes()));
  return names.moved();
}

/** What may stand behind the name of a file where a program writes the name without it. */
const SPELLINGS: Lasting<Bytes[]> = [
  NOTHING,
  letters(".tsx"),
  letters(".ts"),
  letters(".mts"),
  letters(".cts"),
  letters(".jsx"),
  letters(".js"),
  letters(".mjs"),
  letters(".cjs"),
  letters(".json"),
  letters(".node"),
];

/** The names other than its own under which the executable finds a file called `base`: without its extension, and with the extension of JavaScript that its extension of TypeScript stands for. */
function listOtherNames(base: Bytes): Vec<Pinned<Buf>> {
  const dot = immutableLastIndexOfChar(base, ch("."));
  if (!(dot !== null && dot > 0)) return new Vec<Pinned<Buf>>();
  const stem = base.subarray(0, dot);
  const extension = base.subarray(dot);
  const written: Lasting<Bytes[]> =
    isText(extension, ".ts") || isText(extension, ".tsx")
      ? LIST_OTHER_NAMES_TABLE
      : isText(extension, ".mts")
        ? LIST_OTHER_NAMES_JS_ETC
        : isText(extension, ".cts")
          ? LIST_OTHER_NAMES_CJS
          : [NOTHING];
  return mappedList<Bytes, Pinned<Buf>>(written, item => concat(stem, item)).moved();
}

/** `names` and `hidden`, each name once. */
export function addHiddenNames(
  names: Pinned<Vec<Pinned<PackageName>>>,
  hidden: Pinned<Vec<Pinned<PackageName>>>,
): Vec<Pinned<PackageName>> {
  names.add(hidden.all());
  sortPart(names.room, 0, names.length, (x, y) => orderOfBytes(x.publicPath.bytes(), y.publicPath.bytes()));
  names.dedupAt((i, k) => {
    const later = names.room[i];
    const earlier = names.room[k];
    const same = isSame(later.publicPath.bytes(), earlier.publicPath.bytes());
    earlier.isHiddenFromRequire ||= same && later.isHiddenFromRequire;
    earlier.isHiddenFromImport ||= same && later.isHiddenFromImport;
    return same;
  });
  return names.moved();
}

function resolverLoggingTo(self: Resolver, log: Log): SetForScope2<Log> {
  return SetForScope2.new(self, this_ => new ToLogOfResolver(this_), log).moved();
}

/** A bundler takes `module` where it can. `bun run`, whose answers these are, takes `main`. */
function resolverPreferringMainField(self: Resolver): SetForScope2<boolean> {
  return SetForScope2.new<boolean>(self, this_ => new ToPreferModuleFieldOfResolver(this_), false).moved();
}

function resolverFindEntryPointNamed(
  self: Resolver,
  folder: Bytes,
  specifier: Bytes,
  kind: ImportKind,
  entryPoints: Lasting<BuildPaths[]>,
): u32 | null {
  const result: Pinned<Result> | null = orNull(() => self.resolve(folder, specifier, kind), ThrownResolverErrorError);
  if (result === null) return null;
  const path = result.pathPair.primary.text;
  const position = positionFrom(0, entryPoints.length, i => compareSourcePaths(entryPoints[i].sourcePath, path) === 0);
  return position !== null ? position >>> 0 : null;
}

/** What code from disk finds by the name of a package of the program, and by the name of the program itself, wherever that code lies: names below the root directory. */
export function resolverFindFurtherPackageNames(
  self: Resolver,
  files: Lasting<BuildPaths[]>,
  root: BuildPaths,
): Vec<Pinned<FurtherPackageName>> {
  const publicPaths = mappedList<BuildPaths, [Bytes, Bytes]>(files, item => [item.sourcePath, item.publicPath]);
  sortPart(publicPaths.room, 0, publicPaths.length, (x, y) => compareSourcePaths(x[0], y[0]));
  const packages = pinned(new Vec<Pinned<Buf>>());
  for (const file of files) {
    const nameOfPackage = findNameOfPackage(file.sourcePath);
    if (nameOfPackage === null) continue;
    packages.push(nameOfPackage);
  }
  sortPart(packages.room, 0, packages.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
  packages.dedup((x, y) => isSame(x.bytes(), y.bytes()));
  // The build may spell the root directory with forward slashes, and `parent()` goes by those of the host.
  const folder = toNative(root.sourcePath);
  const folder2 = withoutTrailingSep(cowDeref_U8s(folder));
  const publicRoot = withoutTrailingSep(root.publicPath);
  const unreadLog = Log.default2();
  using this_ = pinned(resolverLoggingTo(self, unreadLog));
  using this2 = pinned(resolverPreferringMainField(this_.target));
  const this3 = this2.target;
  const names = pinned(new Vec<Pinned<FurtherPackageName>>());
  const separator = RESOLVE_PACKAGE_AMONG_TABLE;
  const add = (
    resolver: Resolver,
    names: Pinned<Vec<Pinned<FurtherPackageName>>>,
    name: Bytes,
    specifier: Bytes,
    hidesOtherPaths: boolean,
  ): void => {
    // The resolver keeps what it is asked for.
    const caught2 = caught(() => dirnameStoreAppendParts(true, [specifier]), ThrownResolverErrorError);
    if (!!(caught2 instanceof ThrownResolverErrorError)) return;
    const f = (kind: ImportKind): Pinned<Buf> | null => {
      const result: Pinned<Result> | null = orNull(() => resolver.resolve(folder2, caught2, kind), ThrownResolverErrorError);
      if (result === null) return null;
      const path = result.pathPair.primary.text;
      const position = searchBy(publicPaths.all(), file => compareSourcePaths(file[0], path));
      if (!!(position instanceof ThrownUsize)) return null;
      return Buf.of(publicPaths.room[position][1]);
    };
    const required = f(ImportKind.Require);
    const f2 = (kind: ImportKind): Pinned<Buf> | null => {
      const result: Pinned<Result> | null = orNull(() => resolver.resolve(folder2, caught2, kind), ThrownResolverErrorError);
      if (result === null) return null;
      const path = result.pathPair.primary.text;
      const position = searchBy(publicPaths.all(), file => compareSourcePaths(file[0], path));
      if (!!(position instanceof ThrownUsize)) return null;
      return Buf.of(publicPaths.room[position][1]);
    };
    const imported = f2(ImportKind.Dynamic);
    if (required !== null || imported !== null || hidesOtherPaths) {
      names.push(
        new FurtherPackageName(/* path */ concat(publicRoot, letters("/node_modules/"), name), required, imported, hidesOtherPaths),
      );
      return;
    }
  };
  for (const package_ of packages.all()) {
    const directory = pinned(GenericPath.fromParts([folder2, NODE_MODULES, package_.bytes()]));
    const directory2 = directory.asSlice();
    const dirInfoIgnoreError = this3.readDirInfoIgnoreError(directory2);
    const manifest = dirInfoIgnoreError !== null ? dirInfoIgnoreError.get<Pinned<DirInfo>>().packageJson : null;
    const exports = manifest !== null ? manifest.exports : null;
    const subpaths = exports !== null ? mappedList<Bytes, Pinned<Buf>>(exports.writtenSubpaths().all(), item => Buf.of(item)) : null;
    add(this3, names, package_.bytes(), package_.bytes(), subpaths !== null);
    const bufs: Lasting<Pinned<Vec<Pinned<Buf>>>[]> = subpaths !== null ? [subpaths] : [];
    for (const part of bufs) {
      for (const subpath of part.all()) {
        const name = pinned(concat(package_.bytes(), subpath.bytes()));
        add(this3, names, name.bytes(), name.bytes(), false);
      }
    }
  }
  // `import "my-app"`, from a plug-in that lies outside the program's package.
  let ownFolder: Bytes | null = folder2;
  for (;;) {
    if (ownFolder === null) break;
    const dirInfoIgnoreError = this3.readDirInfoIgnoreError(ownFolder);
    const manifest = dirInfoIgnoreError !== null ? dirInfoIgnoreError.get<Pinned<DirInfo>>().packageJson : null;
    if (manifest !== null) {
      const own = pinned(Buf.of(manifest.name));
      if (own.length !== 0) {
        const dirInfoIgnoreError = this3.readDirInfoIgnoreError(ownFolder);
        const manifest = dirInfoIgnoreError !== null ? dirInfoIgnoreError.get<Pinned<DirInfo>>().packageJson : null;
        const exports: ExportsMap | null = manifest !== null ? manifest.exports : null;
        const subpaths: Pinned<Vec<Pinned<Buf>>> | null =
          exports !== null ? mappedList<Bytes, Pinned<Buf>>(exports.writtenSubpaths().all(), item => Buf.of(item)) : null;
        if (subpaths !== null) {
          add(this3, names, own.bytes(), own.bytes(), true);
        } else {
          const main = pinned(concat(ownFolder, separator, letters(".")));
          add(this3, names, own.bytes(), main.bytes(), false);
        }
        const bufs: Lasting<Pinned<Vec<Pinned<Buf>>>[]> = subpaths !== null ? [subpaths] : [];
        for (const part of bufs) {
          for (const subpath of part.all()) {
            const name = pinned(concat(own.bytes(), subpath.bytes()));
            add(this3, names, name.bytes(), name.bytes(), false);
          }
        }
      }
      break;
    }
    ownFolder = parent(ownFolder);
  }
  sortPart(names.room, 0, names.length, (x, y) => orderOfBytes(x.path.bytes(), y.path.bytes()));
  names.dedupAt((i, k) => isSame(names.room[i].path.bytes(), names.room[k].path.bytes()));
  return names.moved();
}

/** The names in the cached listing of `folder`, in lower case and in their order. */
function resolverListNamesIn(self: Resolver, folder: Bytes): Vec<Pinned<Buf>> {
  const directory = self.readDirInfoIgnoreError(folder);
  if (directory === null) return new Vec<Pinned<Buf>>();
  const lock = FileSystem.instance().fs.entriesMutex.lockGuard();
  try {
    const entries = directory.get<Pinned<DirInfo>>().getEntriesRefLocked(self.generation);
    let names: Pinned<Vec<Pinned<Buf>>>;
    if (entries !== null) {
      const iterator = pinned(entries.filled().data.inner.getKeys());
      const all = pinned(new Vec<Pinned<Buf>>());
      for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(Buf.of(next));
      names = all;
    } else {
      names = new Vec<Pinned<Buf>>();
    }
    sortPart(names.room, 0, names.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
    return names.moved();
  } finally {
    mutexGuardDrop(lock);
  }
}

/** Where `<place>/node_modules/<package>` leads: packages may be links into a store. */
function resolverFindFolderOfPackage(self: Resolver, place: Bytes, package_: Bytes): Pinned<Buf> | null {
  const folder = pinned(GenericPath.fromParts([place, NODE_MODULES, package_]));
  const directory = self.readDirInfoIgnoreError(folder.asSlice());
  if (directory === null) return null;
  const realPath = directory.get<Pinned<DirInfo>>().absRealPath;
  const realPath2 = realPath.length === 0 ? directory.get<Pinned<DirInfo>>().absPath : realPath;
  return Buf.of(withoutTrailingSep(realPath2));
}

/** What an earlier build left at `path`, where this build writes its executable, is no file of the program: `app` beside `app.ts`. No name finds it. */
export function resolverPassOverOutfile(self: Resolver, path: Bytes): void {
  self.outfileOfBuild = orNull(() => dirnameStoreAppendSlice(true, path), ThrownResolverErrorError);
}

/** A mark for each place, a folder with compiled files or one above, whose copy of a package with compiled files is another than that of the next place further up. It is hidden from a kind of load that finds the name of the package outside the copy further up. */
export function resolverFindNearerPackages(resolver: Resolver, folders: Lasting<BuildPaths[]>): Vec<Pinned<PackageName>> {
  const separator = RESOLVE_PACKAGE_AMONG_TABLE;
  const compiled = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
  for (const folder of folders) {
    const name = findNameOfPackage(concat(folder.sourcePath, separator, letters(".")).bytes());
    if (name === null) continue;
    compiled.push([mappedBytes(name.bytes(), lower), name]);
  }
  sortPart(compiled.room, 0, compiled.length, (x, y) => {
    const buffer = x[0];
    const buffer2 = y[0];
    const buffer3 = x[1];
    const buffer4 = y[1];
    return orderOfBytes(buffer.bytes(), buffer2.bytes()) || orderOfBytes(buffer3.bytes(), buffer4.bytes());
  });
  compiled.dedup((x, y) => {
    const buffer = x[0];
    const buffer2 = y[0];
    const buffer3 = x[1];
    const buffer4 = y[1];
    return isSame(buffer.bytes(), buffer2.bytes()) && isSame(buffer3.bytes(), buffer4.bytes());
  });
  const unreadLog = Log.default2();
  using this_ = pinned(resolverLoggingTo(resolver, unreadLog));
  using this2 = pinned(resolverPreferringMainField(this_.target));
  const this3 = this2.target;
  const places = pinned(listPlaces(folders));
  places.retain(place => {
    const dirInfoIgnoreError = this3.readDirInfoIgnoreError(place.sourcePath);
    return dirInfoIgnoreError !== null && dirInfoIgnoreError.get<Pinned<DirInfo>>().hasNodeModules();
  });
  const names = pinned(new Vec<Pinned<PackageName>>());
  for (const place of places.all()) {
    const iterator = pinned(withFoldersAbove(place));
    const above = pinned(new Vec<Bytes>());
    let count = 0;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (!(count++ >= 1)) continue;
      const it = next.sourcePath;
      if (!!(searchBy(places.all(), place => orderOfBytes(place.sourcePath, it)) instanceof ThrownUsize)) continue;
      above.push(it);
    }
    if (above.length === 0) continue;
    const nodeModules = pinned(GenericPath.fromParts([place.sourcePath, NODE_MODULES]));
    const installed = pinned(resolverListNamesIn(this3, nodeModules.asSlice()));
    for (const scope of vecOf(installed.all().map(x => pinned(x.clone()))).all()) {
      if (!startsWithText(scope.bytes(), "@")) continue;
      const startOfNames = pinned(concat(scope.bytes(), letters("/")));
      const start = partitionPoint(compiled.room, 0, compiled.length, ([givenLower]) => {
        return orderOfBytes(givenLower.bytes(), startOfNames.bytes()) < 0;
      });
      const scopesAsWritten = pinned(new Vec<Bytes>());
      for (let i = start; i < compiled.length; i++) {
        const item = compiled.room[i];
        const lower2 = item[0];
        if (!startsWith(lower2.bytes(), startOfNames.bytes())) break;
        const written = item[1];
        scopesAsWritten.push(written.room.subarray(0, scope.length));
      }
      sortPart(scopesAsWritten.room, 0, scopesAsWritten.length, (x, y) => orderOfBytes(x, y));
      scopesAsWritten.dedup((x, y) => isSame(x, y));
      for (const written of scopesAsWritten.all()) {
        const self = pinned(GenericPath.fromParts([nodeModules.asSlice(), written]));
        const inside = pinned(resolverListNamesIn(this3, self.asSlice()));
        for (const item of inside.all()) installed.push(concat(startOfNames.bytes(), item.bytes()));
      }
    }
    for (const part of installed.all()) {
      const start = partitionPoint(compiled.room, 0, compiled.length, ([givenLower]) => {
        return orderOfBytes(givenLower.bytes(), part.bytes()) < 0;
      });
      const vec = pinned(new Vec<Bytes>());
      for (let i = start; i < compiled.length; i++) {
        const item = compiled.room[i];
        const lower2 = item[0];
        if (!isSame(lower2.bytes(), part.bytes())) break;
        const written = item[1];
        vec.push(written.bytes());
      }
      for (const package_ of vec.all()) {
        const nearer = resolverFindFolderOfPackage(this3, place.sourcePath, package_);
        const bytess = above.all();
        let further: Pinned<Buf> | null = null;
        for (const item of bytess) {
          const folderOfPackage = resolverFindFolderOfPackage(this3, item, package_);
          if (folderOfPackage !== null) {
            further = folderOfPackage;
            break;
          }
        }
        if (!(nearer !== null && further !== null)) continue;
        if (isSame(nearer.bytes(), further.bytes())) continue;
        // The resolver keeps what it is asked for.
        const specifier = caught(() => dirnameStoreAppendParts(true, [package_]), ThrownResolverErrorError);
        if (!!(specifier instanceof ThrownResolverErrorError)) continue;
        const found2: Pinned<Result> | null = orNull(
          () => this3.resolve(place.sourcePath, specifier, ImportKind.Require),
          ThrownResolverErrorError,
        );
        const isHiddenFromRequire = found2 !== null && stripFolder(found2.pathPair.primary.text, further.bytes()) === null;
        const found3: Pinned<Result> | null = orNull(
          () => this3.resolve(place.sourcePath, specifier, ImportKind.Dynamic),
          ThrownResolverErrorError,
        );
        const isHiddenFromImport = found3 !== null && stripFolder(found3.pathPair.primary.text, further.bytes()) === null;
        const portable = toPortable(concat(place.publicPath, letters("/node_modules/"), package_, ENDS_SEARCH).bytes());
        const buf: Pinned<Buf> = portable.kind === CowKind.Borrowed ? Buf.of(portable.value) : portable.value;
        names.push(
          new PackageName(
            /* publicPath */ buf.moved(),
            /* required */ null,
            /* imported */ null,
            /* hidesOtherPaths */ false,
            isHiddenFromRequire,
            isHiddenFromImport,
          ),
        );
      }
    }
  }
  return names.moved();
}

/** A mark for each name under which the executable finds one of `files`, the compiled files, and `bun run` another file on the disk of the build, which was not compiled. */
export function resolverFindNamesThatLeadOutside(
  resolver: Resolver,
  files: Lasting<BuildPaths[]>,
  entryPoints: Lasting<BuildPaths[]>,
): Vec<Pinned<PackageName>> {
  const compiled = mappedList<BuildPaths, Bytes>(files, item => item.sourcePath);
  sortPart(compiled.room, 0, compiled.length, (x, y) => compareSourcePaths(x, y));
  const stemsOfEntryPoints = pinned(new Vec<Bytes>());
  stemsOfEntryPoints.reserve(entryPoints.length);
  for (const entryPoint of entryPoints) {
    const path = entryPoint.sourcePath;
    stemsOfEntryPoints.push(entryPoint.sourcePath.subarray(0, path.length - pathsExtension(path).length));
  }
  sortPart(stemsOfEntryPoints.room, 0, stemsOfEntryPoints.length, (x, y) => compareSourcePaths(x, y));
  const asked = pinned(new Vec<[BuildPaths, Pinned<Buf>, boolean]>());
  for (const file of files) {
    const sourcePath: Bytes | null = parent(file.sourcePath);
    const publicPath = parent(file.publicPath);
    if (!(sourcePath !== null && publicPath !== null)) continue;
    const folder: BuildPaths = new BuildPaths(sourcePath, publicPath);
    const names = pinned(listOtherNames(lastComponent(file.sourcePath)));
    const sourcePath2 = parent(folder.sourcePath);
    const publicPath2 = parent(folder.publicPath);
    if (sourcePath2 !== null && publicPath2 !== null) {
      const above: BuildPaths = new BuildPaths(sourcePath2, publicPath2);
      asked.push([above, Buf.of(lastComponent(folder.sourcePath)), true]);
    }
    for (const name of names.all()) asked.push([folder, name, false]);
  }
  sortPart(asked.room, 0, asked.length, (x, y) => {
    const buffer = x[1];
    const buffer2 = y[1];
    const x2 = x[2];
    const x3 = y[2];
    return x[0].cmp(y[0]) || orderOfBytes(buffer.bytes(), buffer2.bytes()) || bitOf(x2) - bitOf(x3);
  });
  asked.dedup((x, y) => {
    const buffer = x[1];
    const buffer2 = y[1];
    return x[0].equals(y[0]) && isSame(buffer.bytes(), buffer2.bytes()) && x[2] === y[2];
  });
  const separator = RESOLVE_PACKAGE_AMONG_TABLE;
  const generation = resolver.generation;
  const unreadLog = Log.default2();
  using this_ = pinned(resolverLoggingTo(resolver, unreadLog));
  using this2 = pinned(resolverPreferringMainField(this_.target));
  const this3 = this2.target;
  const names = pinned(new Vec<Pinned<PackageName>>());
  let listed: [Bytes, Pinned<Vec<Pinned<Buf>>>] = [NOTHING, pinned(new Vec<Pinned<Buf>>())];
  const buildPathss = asked.all();
  for (const [folder, name, isFolder] of buildPathss) {
    if (!isSame(listed[0], folder.sourcePath)) listed = [folder.sourcePath, resolverListNamesIn(this3, folder.sourcePath)];
    const namesMainFile =
      isFolder &&
      holdsFor(pinned(GenericPath.fromParts([folder.sourcePath, name.bytes()])), self =>
        isSomeAnd(
          this3.readDirInfoIgnoreError(self.asSlice()),
          dirInfoIgnoreError => dirInfoIgnoreError.get<Pinned<DirInfo>>().getEntry(generation, letters("package.json")) !== null,
        ),
      );
    const lower2 = pinned(mappedBytes(name.bytes(), lower));
    const all = listed[1];
    const start = partitionPoint(all.room, 0, all.length, entry => orderOfBytes(entry.bytes(), lower2.bytes()) < 0);
    const listedAll = listed[1];
    // An entry point is embedded under a `.js` name, and the executable finds it under every extension of a source.
    const isStemOfEntryPoint =
      !isFolder &&
      !(
        searchBy(stemsOfEntryPoints.all(), stem => {
          const asked = pinned(concat(folder.sourcePath, separator, name.bytes()));
          return compareSourcePaths(stem, asked.bytes());
        }) instanceof ThrownUsize
      );
    let liesBeside: boolean = false;
    for (let i = start; i < listedAll.length; i++) {
      const item = listedAll.room[i];
      if (!startsWith(item.bytes(), lower2.bytes())) break;
      const spelling = item.room.subarray(lower2.length, item.length);
      if (!subarray(SPELLINGS, bitOf(isFolder), 11).some(other => isSame(other, spelling))) continue;
      const path = concat(folder.sourcePath, separator, name.bytes(), spelling).bytes();
      if (!(searchBy(compiled.all(), file => compareSourcePaths(file, path)) instanceof ThrownUsize)) continue;
      const spelling2 = item.room.subarray(lower2.length, item.length);
      liesBeside = true;
      if (isStemOfEntryPoint && spelling2.length !== 0) {
        const bytess: Lasting<Bytes[]> = [spelling2, LEADS_OUTSIDE];
        const vec = pinned(new Vec<Bytes>());
        vec.pushAll(folder.publicPath, letters("/"), name.bytes());
        vec.add(bytess);
        const buf = pinned(new Buf());
        for (const item of vec.all()) buf.add(item);
        const portable = toPortable(buf.bytes());
        const portableBuf: Pinned<Buf> = portable.kind === CowKind.Borrowed ? Buf.of(portable.value) : portable.value;
        names.push(
          new PackageName(
            /* publicPath */ portableBuf.moved(),
            /* required */ null,
            /* imported */ null,
            /* hidesOtherPaths */ false,
            /* isHiddenFromRequire */ true,
            /* isHiddenFromImport */ true,
          ),
        );
      }
    }
    // `./lib.js` is lib.ts where no file is called lib.js, also where a folder is, and so is `./lib.js/`.
    const extension = pathsExtension(name.bytes());
    let isWrittenForTypescriptFile: boolean = isFolder;
    if (isWrittenForTypescriptFile) {
      const fileExtensions = rewrittenFileExtensions(extension, () => false);
      let found: boolean = false;
      for (const fileExtension of fileExtensions) {
        const file = pinned(concat(name.room.subarray(0, name.length - extension.length), fileExtension));
        const all = listed[1];
        const key = pinned(mappedBytes(file.bytes(), lower));
        if (!(searchBy(all.all(), x => orderOfBytes(x.bytes(), key.bytes())) instanceof ThrownUsize)) {
          const path = concat(folder.sourcePath, separator, file.bytes()).bytes();
          if (!!(searchBy(compiled.all(), file => compareSourcePaths(file, path)) instanceof ThrownUsize)) {
            found = true;
            break;
          }
        }
      }
      isWrittenForTypescriptFile = found;
    }
    if (!liesBeside && !namesMainFile && !isWrittenForTypescriptFile) continue;
    // `./tool/` is the folder, whatever lies beside it.
    const forms: Lasting<[Bytes, Bytes][]> =
      namesMainFile || isWrittenForTypescriptFile
        ? [
            [NOTHING, LEADS_OUTSIDE],
            [letters("/"), LEADS_OUTSIDE_AS_FOLDER],
          ]
        : [[NOTHING, LEADS_OUTSIDE]];
    for (const [end, written] of forms) {
      // The resolver keeps what it is asked for.
      const specifier = caught(() => dirnameStoreAppendParts(true, [letters("./"), name.bytes(), end]), ThrownResolverErrorError);
      if (!!(specifier instanceof ThrownResolverErrorError)) continue;
      const found: Pinned<Result> | null = orNull(
        () => this3.resolve(folder.sourcePath, specifier, ImportKind.Require),
        ThrownResolverErrorError,
      );
      let forRequire: boolean;
      if (found !== null) {
        const path = found.pathPair.primary.text;
        forRequire = !!(searchBy(compiled.all(), file => compareSourcePaths(file, path)) instanceof ThrownUsize);
      } else {
        forRequire = false;
      }
      const found2: Pinned<Result> | null = orNull(
        () => this3.resolve(folder.sourcePath, specifier, ImportKind.Dynamic),
        ThrownResolverErrorError,
      );
      let forImport: boolean;
      if (found2 !== null) {
        const path = found2.pathPair.primary.text;
        forImport = !!(searchBy(compiled.all(), file => compareSourcePaths(file, path)) instanceof ThrownUsize);
      } else {
        forImport = false;
      }
      if (forRequire || forImport) {
        const bytess: Lasting<Bytes[]> = [written];
        const vec = pinned(new Vec<Bytes>());
        vec.pushAll(folder.publicPath, letters("/"), name.bytes());
        vec.add(bytess);
        const buf = pinned(new Buf());
        for (const item of vec.all()) buf.add(item);
        const portable = toPortable(buf.bytes());
        const portableBuf: Pinned<Buf> = portable.kind === CowKind.Borrowed ? Buf.of(portable.value) : portable.value;
        names.push(
          new PackageName(
            /* publicPath */ portableBuf.moved(),
            /* required */ null,
            /* imported */ null,
            /* hidesOtherPaths */ false,
            /* isHiddenFromRequire */ forRequire,
            /* isHiddenFromImport */ forImport,
          ),
        );
      }
    }
  }
  return names.moved();
}

/**
 * "paths" and "baseUrl" of each tsconfig.json that applies in one of `folders`, the folders of the compiled files.
 * Not for a folder inside `node_modules`: many packages ship a tsconfig.json, none can rely on it where Node runs them, and a record for each adds up.
 */
export function resolverFindPathAliases(self: Resolver, folders: Lasting<BuildPaths[]>): Vec<PathAlias> {
  const places = pinned(listPlaces(folders));
  places.retain(place => !isInsideNodeModules(place.sourcePath));
  const all = places.all();
  const configured = pinned(new Vec<[BuildPaths, TSConfigRef]>());
  for (const item of all) {
    const f = (given: BuildPaths): [BuildPaths, TSConfigRef] | null => {
      const directory = self.readDirInfoIgnoreError(given.sourcePath);
      if (directory === null) return null;
      const enclosingTsconfigJson = self.enclosingTsconfigJson(directory.get<Pinned<DirInfo>>());
      if (enclosingTsconfigJson === null) return null;
      return [given, enclosingTsconfigJson];
    };
    const buildPaths = f(item);
    if (buildPaths === null) continue;
    configured.push(buildPaths);
  }
  const aliases = pinned(new Vec<PathAlias>());
  const buildPathss = configured.all();
  for (const [place, tsconfig] of buildPathss) {
    const above = parent(place.sourcePath);
    if (above !== null) {
      const position = searchBy(configured.all(), it => orderOfBytes(it[0].sourcePath, above));
      if (!(position instanceof ThrownUsize)) {
        const x = configured.room[position][1];
        const x2 = x.kind === TSConfigRefKind.OfDirectory ? x.value : x.value;
        const tsConfigRefX = tsconfig.kind === TSConfigRefKind.OfDirectory ? tsconfig.value : tsconfig.value;
        if (x2 === tsConfigRefX) continue;
      }
    }
    const portable = toPortable(place.publicPath);
    const folder: Pinned<Buf> = portable.kind === CowKind.Borrowed ? Buf.of(portable.value) : portable.value;
    const countBefore = aliases.length;
    const x = tsconfig.kind === TSConfigRefKind.OfDirectory ? tsconfig.value : tsconfig.value;
    const hasBaseUrl = x.hasBaseUrl();
    let baseUrl: Bytes;
    if (hasBaseUrl) {
      const x = tsconfig.kind === TSConfigRefKind.OfDirectory ? tsconfig.value : tsconfig.value;
      baseUrl = x.baseUrl;
    } else {
      const x = tsconfig.kind === TSConfigRefKind.OfDirectory ? tsconfig.value : tsconfig.value;
      baseUrl = x.baseUrlForPaths;
    }
    const x2 = tsconfig.kind === TSConfigRefKind.OfDirectory ? tsconfig.value : tsconfig.value;
    const keys = x2.paths.getKeys();
    const x3 = tsconfig.kind === TSConfigRefKind.OfDirectory ? tsconfig.value : tsconfig.value;
    const values = x3.paths.getValues<Pinned<Vec<Bytes>>, Vec<Pinned<Vec<Bytes>>>, Pinned<Vec<Bytes>>>();
    const count = Math.min(keys.length, values.length);
    for (let i = 0; i < count; i++) {
      const key = keys[i];
      const targets = values[i];
      for (const target of targets.all()) {
        if (!self.isTypeOnlyTsconfigPath(target)) {
          const parts = self.fs!.topLevelDir();
          const target2 = pinned(resolveKeepingSep([parts, baseUrl, target]));
          const namesFolder = hasTrailingSep(target2.asSlice());
          const target3 = toRelativeSpecifier(place.sourcePath, target2.asSlice());
          if (target3 !== null && namesFolder && !endsWithText(target3.bytes(), "/")) target3.push(ch("/"));
          if (target3 !== null) aliases.push(new PathAlias(folder.clone(), Buf.of(key), target3, /* isBaseUrl */ false));
        }
      }
    }
    const x4 = tsconfig.kind === TSConfigRefKind.OfDirectory ? tsconfig.value : tsconfig.value;
    if (x4.hasBaseUrl()) {
      const parts = self.fs!.topLevelDir();
      const target = pinned(resolveKeepingSep([parts, baseUrl, letters("*")]));
      const namesFolder = hasTrailingSep(target.asSlice());
      const target2 = toRelativeSpecifier(place.sourcePath, target.asSlice());
      if (target2 !== null && namesFolder && !endsWithText(target2.bytes(), "/")) target2.push(ch("/"));
      if (target2 !== null) aliases.push(new PathAlias(folder.clone(), /* key */ Buf.ofText("*"), target2, /* isBaseUrl */ true));
    }
    // Below a folder with aliases, a tsconfig.json without any hides them.
    const hidesAliases = aliases.length === countBefore && aliases.all().some(x => startsWith(folder.bytes(), x.folder.bytes()));
    if (hidesAliases) aliases.push(new PathAlias(folder, /* key */ new Buf(), /* target */ new Buf(), /* isBaseUrl */ false));
  }
  return aliases.moved();
}

/** The names that lead to one of `entryPoints` from one of `folders`, the folders of the compiled files, and each folder above an entry point whose `package.json` names its main file. Each name once. */
export function resolverFindPackageNames(
  self: Resolver,
  entryPoints: Lasting<BuildPaths[]>,
  folders: Lasting<BuildPaths[]>,
): Vec<Pinned<PackageName>> {
  const packages = pinned(new Vec<Pinned<Buf>>());
  for (const entryPoint of entryPoints) {
    const nameOfPackage = findNameOfPackage(entryPoint.sourcePath);
    if (nameOfPackage === null) continue;
    packages.push(nameOfPackage);
  }
  sortPart(packages.room, 0, packages.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
  packages.dedup((x, y) => isSame(x.bytes(), y.bytes()));
  const places = pinned(listPlaces(folders));
  // A name that leads nowhere is no error of the build.
  const unreadLog = Log.default2();
  using this_ = pinned(resolverLoggingTo(self, unreadLog));
  using this2 = pinned(resolverPreferringMainField(this_.target));
  const this3 = this2.target;
  const names = pinned(new Vec<Pinned<PackageName>>());
  // Only a folder above an entry point can lead to one.
  const foldersOfEntryPoints = pinned(new Vec<BuildPaths>());
  for (const part of entryPoints) {
    const f = (file: BuildPaths): BuildPaths | null => {
      const sourcePath = parent(file.sourcePath);
      if (sourcePath === null) return null;
      const publicPath = parent(file.publicPath);
      if (publicPath === null) return null;
      return new BuildPaths(sourcePath, publicPath);
    };
    const folder = f(part);
    if (folder === null) continue;
    const iterator = pinned(withFoldersAbove(folder));
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) foldersOfEntryPoints.push(next);
  }
  sortPart(foldersOfEntryPoints.room, 0, foldersOfEntryPoints.length, (x, y) => x.cmp(y));
  foldersOfEntryPoints.dedup((x, y) => x.equals(y));
  for (const place of foldersOfEntryPoints.all()) {
    const dirInfoIgnoreError = this3.readDirInfoIgnoreError(place.sourcePath);
    const packageJSON = dirInfoIgnoreError !== null ? dirInfoIgnoreError.get<Pinned<DirInfo>>().packageJson : null;
    const namesMainFile = packageJSON !== null && packageJSON.mainFields.inner.count() > 0;
    if (!namesMainFile) continue;
    const folder = place.sourcePath;
    const portable = toPortable(concat(place.publicPath, letters("/")).bytes());
    const buf: Pinned<Buf> = portable.kind === CowKind.Borrowed ? Buf.of(portable.value) : portable.value;
    names.push(
      new PackageName(
        /* publicPath */ buf.moved(),
        resolverFindEntryPointNamed(this3, folder, letters("./"), ImportKind.Require, entryPoints),
        /* imported */ resolverFindEntryPointNamed(this3, folder, letters("./"), ImportKind.Dynamic, entryPoints),
        /* hidesOtherPaths */ false,
        /* isHiddenFromRequire */ false,
        /* isHiddenFromImport */ false,
      ),
    );
  }
  for (const part of places.all()) {
    for (const package2 of packages.all()) {
      const package_ = package2.bytes();
      const directory = pinned(GenericPath.fromParts([part.sourcePath, NODE_MODULES, package_]));
      const directory2 = this3.readDirInfoIgnoreError(directory.asSlice());
      if (directory2 === null) continue;
      const packageJson = directory2.get<Pinned<DirInfo>>().packageJson;
      const exports = packageJson !== null ? packageJson.exports : null;
      const realPath = directory2.get<Pinned<DirInfo>>().absRealPath;
      const realDirectory = realPath.length === 0 ? directory2.get<Pinned<DirInfo>>().absPath : realPath;
      const subpaths = pinned(vecOf<Pinned<Buf>>([new Buf()]));
      if (exports !== null) {
        for (const item of exports.writtenSubpaths().all()) subpaths.push(Buf.of(item));
        const realDirectory2 = withoutTrailingSep(realDirectory);
        for (const path of entryPoints) {
          const path2 = stripFolder(path.sourcePath, realDirectory2);
          if (path2 === null) continue;
          if (!(path2.length > 0 && isSep(path2[0]))) continue;
          const path3 = pinned(new Buf());
          path3.reserve(path2.length);
          for (const item of path2) path3.push(isSep(item) ? ch("/") : item);
          subpaths.add(exports.subpathsByPattern(path3.bytes()).all());
          subpaths.push(path3);
        }
        sortPart(subpaths.room, 0, subpaths.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
        subpaths.dedup((x, y) => isSame(x.bytes(), y.bytes()));
      }
      for (const subpath of subpaths.all()) {
        // The resolver keeps what it is asked for.
        const specifier = caught(() => dirnameStoreAppendParts(true, [package_, subpath.bytes()]), ThrownResolverErrorError);
        if (!!(specifier instanceof ThrownResolverErrorError)) continue;
        const folder = part.sourcePath;
        const required = resolverFindEntryPointNamed(this3, folder, specifier, ImportKind.Require, entryPoints);
        const imported = resolverFindEntryPointNamed(this3, folder, specifier, ImportKind.Dynamic, entryPoints);
        const hidesOtherPaths = subpath.length === 0 && exports !== null;
        if (required !== null || imported !== null || hidesOtherPaths) {
          // The run time joins what it looks for with forward slashes.
          const portable = toPortable(concat(part.publicPath, letters("/node_modules/"), specifier).bytes());
          const buf: Pinned<Buf> = portable.kind === CowKind.Borrowed ? Buf.of(portable.value) : portable.value;
          names.push(
            new PackageName(
              /* publicPath */ buf.moved(),
              required,
              imported,
              hidesOtherPaths,
              /* isHiddenFromRequire */ false,
              /* isHiddenFromImport */ false,
            ),
          );
        }
      }
    }
  }
  sortPart(names.room, 0, names.length, (x, y) => orderOfBytes(x.publicPath.bytes(), y.publicPath.bytes()));
  names.dedupAt((i, k) => isSame(names.room[i].publicPath.bytes(), names.room[k].publicPath.bytes()));
  return names.moved();
}

/** `refused`, each under the public path that it would have as a file: below the `node_modules` that holds its package. */
export function resolverFindHiddenNames(
  self: Resolver,
  refused: Lasting<RefusedName[]>,
  root: BuildPaths,
  levelsAboveRoot: usize,
): Vec<Pinned<PackageName>> {
  const rootDirectory = toNative(root.sourcePath);
  const rootDirectory2 = withoutTrailingSep(cowDeref_U8s(rootDirectory));
  const unreadLog = Log.default2();
  const this_ = pinned(resolverLoggingTo(self, unreadLog));
  let thisLives = true;
  try {
    const names = pinned(new Vec<Pinned<PackageName>>());
    for (const name of refused) {
      const package_ = Package.parseName(name.specifier.bytes());
      if (package_ === null) continue;
      const directory = withoutTrailingSep(name.directory.bytes());
      const iterator: Pinned<Successors<Bytes>> = new Successors<Bytes>(directory, folder => parent(folder));
      let place2: Bytes | null = null;
      for (let folder = iterator.iteratorNext(); folder !== null; folder = iterator.iteratorNext()) {
        if (isSame(lastComponent(folder), NODE_MODULES)) continue;
        const installed = pinned(GenericPath.fromParts([folder, NODE_MODULES, package_]));
        if (this_.target.readDirInfoIgnoreError(installed.asSlice()) !== null) {
          place2 = folder;
          break;
        }
      }
      const relative = place2 !== null ? toRelativeSpecifier(rootDirectory2, place2) : null;
      if (relative === null) continue;
      const place = pinned(publicPathFromRoot(root.publicPath, levelsAboveRoot, relative.bytes()));
      const portable = toPortable(concat(place.bytes(), letters("/node_modules/"), name.specifier.bytes()).bytes());
      const buf: Pinned<Buf> = portable.kind === CowKind.Borrowed ? Buf.of(portable.value) : portable.value;
      names.push(
        new PackageName(
          /* publicPath */ buf.moved(),
          /* required */ null,
          /* imported */ null,
          /* hidesOtherPaths */ false,
          /* isHiddenFromRequire */ name.isRequire,
          /* isHiddenFromImport */ !name.isRequire,
        ),
      );
    }
    return names.moved();
  } finally {
    if (thisLives) this_.drop();
  }
}
