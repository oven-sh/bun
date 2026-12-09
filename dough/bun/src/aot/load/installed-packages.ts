"use on demand";
"use among threads";
import { Buf, charInBytes, utf8Of } from "../../../rust/buf.ts";
import { type Bytes, isAsciiDigit, isSame, isText, kept, startsWith, startsWithText } from "../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { isAsciiPunctuation } from "../../../rust/rare.ts";
import { Vec, partitionPoint, pinned } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { pathGivenByPlugin } from "./plugin-modules.ts";
import { isIdentifierPart } from "../../bun-core/string/identifier.ts";
import { containsChar, rsplitOnce, splitOnceChar } from "../../bun-core/string/immutable.ts";
import type { OfBytes2 } from "../../common/manuals.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { type HashMap, hashMapHashMapBoxU8sOptionBoxU8sFxBuildHasherDefault_Default } from "../../model/std/collections/hash/map.ts";
import { isAbsolute } from "../../paths/index.ts";
import { fromNative } from "../../sema/driver/host.ts";
import { type Json, jsonAsObject, jsonAsStr } from "../../sema/json.ts";
import { ancestors, basename, containsPath, inside, parentDirectory } from "../../sema/resolve.ts";
import type { CodeHost } from "../../sema/resolve/code-host.ts";
import { Session } from "../../sema/session.ts";
import { GuardedBy } from "../../threading/guarded.ts";

const PACKAGE_AT_TABLE: Lasting<Bytes[]> = [letters("@G@"), letters("@GH@"), letters("@T@")];

const MAX_NAME_LENGTH: usize = 214;

const enum Place {
  NodeModules,
  /** In the cache of `bun install`, which can link to it: `a@1.0.0@@@1`. */
  CachedByName,
  /** `@G@1a2b`, `@GH@owner-a-1a2b@@@1` or `@T@sha512-1a2b@@@1`. */
  CachedBySource,
}

class PackagesPackage implements Value {
  constructor(
    readonly folder: Bytes,
    readonly nameInPath: Bytes,
    readonly place: Place,
  ) {}
}

function isScope(folderName: Bytes): boolean {
  if (folderName.length >= 1 && folderName[0] === ch("@")) {
    const rest = folderName.subarray(1);
    if (!containsChar(rest, ch("@"))) return true;
  }
  return false;
}

function isNodeModules(folder: Bytes): boolean {
  return eqIgnoreAsciiCase(basename(folder), letters("node_modules"));
}

/** What follows the `a` of `a@1.0.0@@@1`. */
function versionInCache(folderName: Bytes): Bytes | null {
  const parts = splitOnceChar(folderName, ch("@"));
  if (parts === null) return null;
  const [package_, version] = parts;
  const once = rsplitOnce(version, letters("@@@"));
  if (once === null) return null;
  const versionOfCache = once[1];
  const startsWithDigit = (text: Bytes): boolean => text.length > 0 && isAsciiDigit(text[0]);
  return package_.length !== 0 && startsWithDigit(version) && startsWithDigit(versionOfCache) ? folderName.subarray(package_.length) : null;
}

function packageAt(folder: Bytes): PackagesPackage | null {
  const folderName = basename(folder);
  const parent = parentDirectory(folder);
  let holder: Bytes;
  let scopedName: Bytes;
  if (isScope(basename(parent))) {
    const start = parent.length - basename(parent).length;
    holder = parentDirectory(parent);
    scopedName = folder.subarray(start);
  } else {
    holder = parent;
    scopedName = folderName;
  }
  let place: Place;
  let nameInPath: Bytes;
  if (PACKAGE_AT_TABLE.some(x => startsWith(folderName, x))) {
    place = Place.CachedBySource;
    nameInPath = folderName;
  } else {
    const version = versionInCache(folderName);
    if (version !== null) {
      const end = scopedName.length - version.length;
      place = Place.CachedByName;
      nameInPath = scopedName.subarray(0, end);
    } else if (isNodeModules(holder) && !isScope(folderName)) {
      place = Place.NodeModules;
      nameInPath = scopedName;
    } else {
      return null;
    }
  }
  return new PackagesPackage(folder, nameInPath, place);
}

/** The innermost of `folders` comes first. */
function findPackage(folders: Lasting<Bytes[]>, hasManifest: (a: Bytes) => boolean): PackagesPackage | null {
  let package2: PackagesPackage | null = null;
  for (let i = folders.length - 1; i >= 0; i--) {
    const inner = packageAt(folders[i]);
    if (inner === null) continue;
    // The cache can be in `node_modules`, and a package can have a folder that looks like one of the cache.
    const isCache = (outer: PackagesPackage): boolean =>
      hasManifest(inner.folder) || (outer.place === Place.NodeModules && !hasManifest(outer.folder));
    let holds = inner.place === Place.NodeModules;
    if (!holds) holds = package2 === null || isCache(package2);
    if (holds) package2 = inner as PackagesPackage | null;
  }
  return package2;
}

function isAllowedInName(character: u32): boolean {
  "use inline";
  switch (character) {
    case ch("-"):
    case ch("."):
    case ch("~"):
      return true;
    case 8204:
    case 8205:
      return false;
    default:
      return isIdentifierPart(character | 0);
  }
}

function isPackageName(text: Bytes): boolean {
  const isPart = (part: Bytes): boolean => {
    if (part.length === 0) return false;
    let found: boolean = true;
    for (let next: usize = 0; next < part.length;) {
      const char = charInBytes(part, next);
      next = next + char[1];
      if (!isAllowedInName(char[0])) {
        found = false;
        break;
      }
    }
    return found;
  };
  let holds = text.length <= MAX_NAME_LENGTH;
  if (holds) {
    if (text.length >= 1 && text[0] === ch("@")) {
      const scoped = text.subarray(1);
      const parts = splitOnceChar(scoped, ch("/"));
      holds = parts !== null && isPart(parts[0]) && isPart(parts[1]);
    } else {
      holds = isPart(text);
    }
  }
  return holds;
}

function installedPackagesPrintable(nameInPath: Bytes): Bytes {
  const printable = pinned(new Buf(nameInPath.length));
  for (let next: usize = 0; next < nameInPath.length;) {
    const found = charInBytes(nameInPath, next);
    next = next + found[1];
    const character = found[0];
    const isQuote = character === 39 || character === 34 || character === 96;
    const isPunctuation = isAsciiPunctuation(character) && !isQuote;
    printable.addText(utf8Of(isPunctuation || isAllowedInName(character) ? character : 65533));
  }
  return printable.bytes();
}

function pathOnDisk(path: Bytes): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  const given = pathGivenByPlugin(path);
  if (given !== null && isAbsolute(given.bytes())) return { kind: CowKind.Owned, value: fromNative(given.bytes()) };
  return { kind: CowKind.Borrowed, value: path };
}

/** The paths are in the format of the checker. */
export class InstalledPackages implements Value {
  constructor(
    readonly host: CodeHost,
    readonly projectRoot: Pinned<Buf>,
    readonly namesInManifests: Pinned<GuardedBy<Pinned<HashMap<Bytes, Bytes | null, typeof OfBytes2>>, never>>,
  ) {}

  static new(host: CodeHost, nativeProjectRoot: Bytes): InstalledPackages {
    "use inline";
    return new InstalledPackages(
      host,
      host.realpath(fromNative(nativeProjectRoot).bytes()),
      GuardedBy.default(hashMapHashMapBoxU8sOptionBoxU8sFxBuildHasherDefault_Default),
    );
  }

  /** A package of the workspace isn't installed, only linked into `node_modules`. */
  nameOfPackageWith(path: Bytes): Bytes | null {
    const path2 = pathOnDisk(path);
    const folders = pinned(this.foldersAround(cowDeref_U8s(path2)));
    const package_ = findPackage(folders.all(), it => this.hasManifest(it));
    if (package_ === null) return null;
    const below = subarray(
      folders.room,
      0,
      partitionPoint(folders.room, 0, folders.length, it => it.length > package_.folder.length),
    );
    const nameBelow = (): Bytes | null => {
      let found: Bytes | null = null;
      for (let i = below.length - 1; i >= 0; i--) {
        const nameInManifest = this.nameInManifest(below[i]);
        if (nameInManifest !== null) {
          found = nameInManifest;
          break;
        }
      }
      return found;
    };
    if (this.holdsProject(package_.folder) && nameBelow() !== null) return null;
    const { nameInPath: inPath, place: x } = package_;
    let inManifest: Bytes | null;
    switch (x) {
      case Place.NodeModules:
        if (startsWithText(inPath, ".")) {
          // No package has such a name. Yarn keeps the packages in `.store`.
          inManifest = nameBelow();
          break;
        }
        inManifest = null;
        break;
      case Place.CachedByName:
        if (startsWithText(inPath, "@")) {
          // The cache itself may be what looks like a scope.
          const name = this.nameInManifest(package_.folder);
          inManifest = name !== null && isSame(name, basename(inPath)) ? name : null;
          break;
        }
        inManifest = null;
        break;
      default:
        inManifest = this.nameInManifest(package_.folder);
        break;
    }
    return inManifest ?? installedPackagesPrintable(inPath);
  }

  hasManifest(folder: Bytes): boolean {
    "use inline";
    return this.host.isFile(inside(folder, letters("package.json")).bytes());
  }

  nameOfLinkedPackageWith(path: Bytes): Bytes | null {
    const path2 = pathOnDisk(path);
    const folders = pinned(this.foldersAround(cowDeref_U8s(path2)));
    const all = folders.all();
    let found: Bytes | null = null;
    for (const item of all) {
      if (isNodeModules(item)) break;
      const nameInManifest = this.nameInManifest(item);
      if (nameInManifest !== null) {
        found = nameInManifest;
        break;
      }
    }
    return found;
  }

  holdsProject(folder: Bytes): boolean {
    "use inline";
    return containsPath(folder, this.projectRoot.bytes(), this.host.isCaseSensitive());
  }

  /** What is above the project says nothing about a file in it. */
  foldersAround(path: Bytes): Vec<Bytes> {
    const isInProject = containsPath(this.projectRoot.bytes(), path, this.host.isCaseSensitive());
    const iterator = pinned(ancestors(parentDirectory(path)));
    const all = pinned(new Vec<Bytes>(256));
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (!(!isInProject || !this.holdsProject(next))) break;
      all.push(next);
    }
    return all.moved();
  }

  nameInManifest(folder: Bytes): Bytes | null {
    const made = this.namesInManifests.lock();
    let known: Bytes | null | undefined;
    try {
      const value = made.unsynchronizedValue.lookUp(folder);
      if (value !== undefined) {
        known = value !== null ? kept(value) : null;
      } else {
        known = undefined;
      }
    } finally {
      made.drop();
    }
    if (known !== undefined) return known;
    const name = this.readName(folder);
    using made2 = this.namesInManifests.lock();
    made2.unsynchronizedValue.insert_2(kept(folder), name !== null ? kept(name) : null);
    return name;
  }

  readName(folder: Bytes): Bytes | null {
    const path = pinned(inside(folder, letters("package.json")));
    const text = this.host.isFile(path.bytes()) ? this.host.read(path.bytes()) : undefined;
    if (text === undefined) return null;
    if (text === null) return null;
    const session = pinned(Session.new());
    try {
      const manifest = this.host.parseRuntimePackageJson(cowDeref_U8s(text));
      if (manifest === null) return null;
      const bufs = jsonAsObject(manifest);
      if (bufs === null) return null;
      let found: [Pinned<Buf>, Json] | null = null;
      for (const buf of bufs) {
        if (isText(buf[0].bytes(), "name")) {
          found = buf;
          break;
        }
      }
      if (found === null) return null;
      const name = found[1];
      const name2 = jsonAsStr(name);
      if (name2 === null) return null;
      return isPackageName(name2) ? kept(name2) : null;
    } finally {
      session.drop();
    }
  }
}
