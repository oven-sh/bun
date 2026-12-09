"use on demand";
import { Buf, concat, orderOfBytes, stripPrefix, zeros } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf, isAsciiBlank, isSame, isText, kept } from "../../../../rust/bytes.ts";
import { caught, orNull, unreachable } from "../../../../rust/core.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { Vec, pinned, sortPart } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { Expr } from "../../../ast/expr.ts";
import { Log, Source } from "../../../ast/index.ts";
import { containsChar, indexOfCharUsize, isNpmPackageName, withoutUtf8Bom } from "../../../bun-core/string/immutable.ts";
import { fdCwd, zBoxAsBytes, zBoxAsZstr, zBoxFromBytes, zBoxFromVec } from "../../../bun-core/util.ts";
import { BUNDLE_OPTIONS_DEFAULTS_MODULE_EXTENSION_ORDER } from "../../../bundler/options.ts";
import { executableFormatFromMagic } from "../../../exe-format/image.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { RSplit, Split } from "../../../model/core/slice/iter.ts";
import { ThrownParsersErrorError } from "../../../parsers/error.ts";
import { parsePackageJsonUtf8 } from "../../../parsers/json.ts";
import { ParentEqual, basename, dirname, extension, isParentOrEqual } from "../../../paths/index.ts";
import { GenericPath } from "../../../paths/path.ts";
import { pathBufferPoolGet } from "../../../paths/path-buffer-pool.ts";
import { fromPortable } from "../../../paths/portable.ts";
import { LAUNCHER_SUFFIXES, RUNNABLE_EXTENSIONS, isRunnableFile, nearestPackageJson, readPackageJson } from "../script-or-command.ts";
import { Dir } from "../../../sys/dir.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { File } from "../../../sys/file.ts";
import { ExistsAtType, NONBLOCK, RDONLY, convertedSpelling, existsAtType, iterateDir, readlink } from "../../../sys/index.ts";

const INDEX_FILES: [Bytes, Bytes, Bytes, Bytes] = [letters("index.ts"), letters("index.tsx"), letters("index.mts"), letters("index.js")];

export class DefaultEntryPoint implements Value {
  constructor(
    readonly path: Bytes,
    readonly executableName: Bytes,
  ) {}
}

export const enum NamedEntryPointKind {
  /** A path, a file or folder of that name in the working directory, or a name that no installed package has. */
  AsWritten,
  /** `serve.ts` in the working directory, written as `serve`. */
  SourceFile,
  Executable,
  /** An installed package that provides no executable of that name. The resolver finds what `import` loads. */
  Library,
}
export type NamedEntryPoint =
  | { readonly kind: NamedEntryPointKind.AsWritten }
  | { readonly kind: NamedEntryPointKind.SourceFile; readonly value: Bytes }
  | { readonly kind: NamedEntryPointKind.Executable; readonly value: DefaultEntryPoint }
  | { readonly kind: NamedEntryPointKind.Library; readonly executableNames: Pinned<Vec<Pinned<Buf>>> };

export const enum EntryPointErrorKind {
  NoProject,
  NoEntryPointNamed,
  NamedFileMissing,
  ExecutableOutsidePackage,
  SeveralExecutables,
}
export type EntryPointError =
  | { readonly kind: EntryPointErrorKind.NoProject; readonly directory: Pinned<Buf> }
  | { readonly kind: EntryPointErrorKind.NoEntryPointNamed; readonly packageJson: Pinned<Buf> }
  | {
      readonly kind: EntryPointErrorKind.NamedFileMissing;
      readonly field: PackageField;
      readonly packageJson: Pinned<Buf>;
      readonly written: Pinned<Buf>;
    }
  | { readonly kind: EntryPointErrorKind.ExecutableOutsidePackage; readonly packageJson: Pinned<Buf>; readonly written: Pinned<Buf> }
  | {
      readonly kind: EntryPointErrorKind.SeveralExecutables;
      readonly packageJson: Pinned<Buf>;
      readonly packageName: Pinned<Buf>;
      readonly entries: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>;
    };

const enum PackageField {
  Bin,
  Module,
  Main,
}

function packageFieldName(self: PackageField): Bytes {
  "use inline";
  switch (self) {
    case PackageField.Bin:
      return letters("bin");
    case PackageField.Module:
      return letters("module");
    default:
      return letters("main");
  }
}

export function entryPointErrorWriteMessage(self: EntryPointError, out: Pinned<Buf>): void {
  const write = (parts: Lasting<Bytes[]>): void => {
    const all = pinned(new Buf());
    for (const part of parts) all.add(part);
    out.add(all.bytes());
  };
  const indexFiles = pinned(indexFileList());
  switch (self.kind) {
    case EntryPointErrorKind.NoProject: {
      const directory = self.directory;
      write([letters("No entry point. There is no package.json and no "), indexFiles.bytes(), letters(" in "), directory.bytes()]);
      return;
    }
    case EntryPointErrorKind.NoEntryPointNamed: {
      const packageJson = self.packageJson;
      write([
        letters("No entry point. "),
        packageJson.bytes(),
        letters(' has no "bin", "module" or "main", and there is no '),
        indexFiles.bytes(),
        letters(" next to it"),
      ]);
      return;
    }
    case EntryPointErrorKind.NamedFileMissing: {
      const { field, packageJson, written } = self;
      write([
        letters('"'),
        packageFieldName(field),
        letters('" in '),
        packageJson.bytes(),
        letters(' is "'),
        written.bytes(),
        letters('", which is not a file'),
      ]);
      return;
    }
    case EntryPointErrorKind.ExecutableOutsidePackage: {
      const { packageJson, written } = self;
      write([letters('"bin" in '), packageJson.bytes(), letters(' is "'), written.bytes(), letters('", which is outside the package')]);
      return;
    }
    case EntryPointErrorKind.SeveralExecutables: {
      const { packageJson, packageName, entries } = self;
      write([
        letters('"bin" in '),
        packageJson.bytes(),
        letters(" has "),
        bytesOf(String(entries.length)),
        letters(' entries, and none is named "'),
        packageName.bytes(),
        letters('". Choose one:'),
      ]);
      const all = entries.all();
      for (const [name, written] of all) {
        const path = fromPortable(written.bytes());
        write([letters("\n  bun compile "), cowDeref_U8s(path), letters(" --outfile "), name.bytes()]);
      }
      return;
    }
  }
}

function indexFileList(): Buf {
  const [firstFiles, firstFiles2, firstFiles3, lastFile] = INDEX_FILES;
  const all = pinned(new Buf());
  let isFirst = true;
  for (const item of [firstFiles, firstFiles2, firstFiles3] as const) {
    if (!isFirst) all.addShort(0x202cn, 2);
    isFirst = false;
    all.add(item);
  }
  return concat(all.bytes(), letters(" or "), lastFile);
}

export function findDefaultEntryPoint(workingDirectory: Bytes): DefaultEntryPoint {
  const packageJson = pinned(join(workingDirectory, letters("package.json")));
  const contents = readPackageJson(packageJson.bytes());
  if (contents !== null) return findPackageEntryPoint(workingDirectory, packageJson, contents.bytes());
  const path = findIndexFile(workingDirectory);
  if (path !== null) return new DefaultEntryPoint(path, kept(basename(workingDirectory)));
  const dir = dirname(workingDirectory);
  const bytes = dir !== null ? nearestPackageJson(dir) : null;
  if (bytes !== null) {
    const [directory, packageJson, contents] = bytes;
    return findPackageEntryPoint(directory, packageJson, contents.bytes());
  }
  throw new ThrownEntryPointError({ kind: EntryPointErrorKind.NoProject, directory: pinned(Buf.of(workingDirectory)) });
}

/**
 * `written` can name an executable of an installed package, as in `bun run rollup`.
 * Source of that name in the working directory goes first.
 */
export function findNamedEntryPoint(workingDirectory: Bytes, written: Bytes): NamedEntryPoint {
  if (!isNpmPackageName(written)) return { kind: NamedEntryPointKind.AsWritten };
  // An earlier `bun compile serve` wrote `./serve`. It is not source, and hides no other file.
  const isExecutable = isNativeExecutable(join(workingDirectory, written).bytes());
  if (!isExecutable && findFile(workingDirectory, written) !== null) return { kind: NamedEntryPointKind.AsWritten };
  const path = findSourceFile(workingDirectory, written);
  if (path !== null) return { kind: NamedEntryPointKind.SourceFile, value: path };
  if (!isExecutable && isRunnableFile(written, workingDirectory)) return { kind: NamedEntryPointKind.AsWritten };
  const executableName = stripScope(written);
  const isScoped = executableName.length !== written.length;
  let ancestor: Bytes | null = workingDirectory;
  for (;;) {
    if (ancestor === null) break;
    const nodeModules = pinned(join(ancestor, letters("node_modules")));
    const package_ = findPackageExecutable(join(nodeModules.bytes(), written).bytes(), executableName);
    const linkedPath =
      package_.kind === PackageExecutableKind.Found ? null : isScoped ? null : findLinkedExecutable(nodeModules.bytes(), executableName);
    if (package_.kind === PackageExecutableKind.Found || linkedPath !== null) {
      const path = package_.kind === PackageExecutableKind.Found ? package_.value : (linkedPath ?? unreachable());
      return { kind: NamedEntryPointKind.Executable, value: new DefaultEntryPoint(path, kept(executableName)) };
    }
    if (package_.kind === PackageExecutableKind.NotProvided && linkedPath === null) {
      // As for an import, the nearest package of that name hides those further up.
      return { kind: NamedEntryPointKind.Library, executableNames: package_.executableNames };
    }
    ancestor = dirname(ancestor);
  }
  return { kind: NamedEntryPointKind.AsWritten };
}

const enum PackageExecutableKind {
  NoPackage,
  /** `executableNames`: what `"bin"` has instead. */
  NotProvided,
  Found,
}
type PackageExecutable =
  | { readonly kind: PackageExecutableKind.NoPackage }
  | { readonly kind: PackageExecutableKind.NotProvided; readonly executableNames: Pinned<Vec<Pinned<Buf>>> }
  | { readonly kind: PackageExecutableKind.Found; readonly value: Bytes };

function findSourceFile(workingDirectory: Bytes, name: Bytes): Bytes | null {
  // The resolver tries them in this order for an entry point.
  let found: Bytes | null = null;
  for (const item of BUNDLE_OPTIONS_DEFAULTS_MODULE_EXTENSION_ORDER) {
    if (!(
      isSame(item, RUNNABLE_EXTENSIONS[0]) ||
      isSame(item, RUNNABLE_EXTENSIONS[1]) ||
      isSame(item, RUNNABLE_EXTENSIONS[2]) ||
      isSame(item, RUNNABLE_EXTENSIONS[3]) ||
      isSame(item, RUNNABLE_EXTENSIONS[4]) ||
      isSame(item, RUNNABLE_EXTENSIONS[5]) ||
      isSame(item, RUNNABLE_EXTENSIONS[6]) ||
      isSame(item, RUNNABLE_EXTENSIONS[7])
    ))
      continue;
    const file = findFile(workingDirectory, concat(name, item).bytes());
    if (file !== null) {
      found = file;
      break;
    }
  }
  return found;
}

/** The name in the nearest package.json that has one. */
export function findPackageName(path: Bytes): Pinned<Buf> | null {
  const pathDirname = dirname(path);
  if (pathDirname === null) return null;
  let directory = pathDirname;
  for (;;) {
    const packageJson = nearestPackageJson(directory);
    if (packageJson === null) return null;
    const [found, packageJson2, contents] = packageJson;
    const writtenName = parseManifest(found, packageJson2.bytes(), contents.bytes()).writtenName;
    if (writtenName.length !== 0) return writtenName;
    const foundDirname = dirname(found);
    if (foundDirname === null) return null;
    directory = foundDirname;
  }
}

function isNativeExecutable(path: Bytes): boolean {
  const magic = zeros(4);
  return executableFormatFromMagic(readStart(path, magic)) !== null;
}

/** The first bytes of the file, at most as many as `buffer` holds. Nothing if it can't be read. */
function readStart(path: Bytes, buffer: Bytes): Bytes {
  // Without `O_NONBLOCK`, opening a named pipe waits for a writer.
  const flags = RDONLY | NONBLOCK;
  let length: usize;
  try {
    const openat = pinned(File.openat(fdCwd(), path, flags, 0));
    const f = (file: Pinned<File>): usize => {
      try {
        return file.readAll(buffer);
      } finally {
        file.drop();
      }
    };
    length = f(openat);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    length = 0;
  }
  return buffer.subarray(0, length);
}

/** A command-line tool such as `node_modules/rollup/dist/bin/rollup` has no file extension. */
export function isScriptWithoutExtension(workingDirectory: Bytes, written: Bytes): boolean {
  const path = pinned(join(workingDirectory, written));
  return extension(path.bytes()).length === 0 && (hasScriptShebang(path.bytes()) || isNamedByBin(path.bytes()));
}

/** `#!/usr/bin/env node`, `#!/usr/local/bin/bun run` */
function hasScriptShebang(path: Bytes): boolean {
  const buffer = zeros(256);
  const start = withoutUtf8Bom(readStart(path, buffer));
  const start2 = stripPrefix(start, "#!");
  if (start2 === null) return false;
  const lineLength = indexOfCharUsize(start2, 10) ?? start2.length;
  const room = pinned(
    new Split<u8, Bytes>(
      start2.subarray(0, lineLength),
      a => {
        return isAsciiBlank(a);
      },
      false,
    ),
  );
  let found: boolean = false;
  for (let word = room.next_2(); word !== null; word = room.next_2()) {
    const wordBasename = basename(word);
    if (isText(wordBasename, "node") || isText(wordBasename, "nodejs") || isText(wordBasename, "bun")) {
      found = true;
      break;
    }
  }
  return found;
}

function isNamedByBin(path: Bytes): boolean {
  const dir = dirname(path);
  const bytes = dir !== null ? nearestPackageJson(dir) : null;
  if (bytes === null) return false;
  const [directory, packageJson, contents] = bytes;
  const executables = parseManifest(directory, packageJson.bytes(), contents.bytes()).executables;
  return executables.all().some(x => {
    const buffer = pinned(join(directory, cowDeref_U8s(convertedSpelling(x[1].bytes(), fromPortable))));
    return isSame(buffer.bytes(), path);
  });
}

function findPackageExecutable(packageDirectory: Bytes, executableName: Bytes): PackageExecutable {
  const packageJson = pinned(join(packageDirectory, letters("package.json")));
  const contents = readPackageJson(packageJson.bytes());
  if (contents === null) return { kind: PackageExecutableKind.NoPackage };
  const executables = parseManifest(packageDirectory, packageJson.bytes(), contents.bytes()).executables;
  const all = executables.all();
  const index = positionFrom(0, all.length, i => isSame(all[i][0].bytes(), executableName));
  if (index === null) {
    const bufs = executables.all();
    const executableNames = pinned(new Vec<Pinned<Buf>>());
    executableNames.reserve(bufs.length);
    for (const buf of bufs) executableNames.push(buf[0]);
    return { kind: PackageExecutableKind.NotProvided, executableNames };
  }
  const written = executables.swapRemove(index)[1];
  const path = pinned(join(packageDirectory, cowDeref_U8s(convertedSpelling(written.bytes(), fromPortable))));
  if (isOutside(packageDirectory, path.bytes())) {
    throw new ThrownEntryPointError({ kind: EntryPointErrorKind.ExecutableOutsidePackage, packageJson, written });
  }
  const path2 = findFile(packageDirectory, path.bytes());
  if (path2 !== null) return { kind: PackageExecutableKind.Found, value: path2 };
  throw new ThrownEntryPointError({ kind: EntryPointErrorKind.NamedFileMissing, field: PackageField.Bin, packageJson, written });
}

/**
 * Windows and pnpm put a launcher in `node_modules/.bin`, so packages are searched for
 * the name in `"bin"`.
 */
function findLinkedExecutable(nodeModules: Bytes, executableName: Bytes): Bytes | null {
  const binDirectory = pinned(join(nodeModules, letters(".bin")));
  let launcher: Bytes | null = null;
  for (const item of LAUNCHER_SUFFIXES) {
    const file = findFile(binDirectory.bytes(), concat(executableName, item).bytes());
    if (file !== null) {
      launcher = file;
      break;
    }
  }
  if (launcher === null) return null;
  const target = readLink(launcher);
  if (target !== null) {
    const buffer = pinned(join(binDirectory.bytes(), target.bytes()));
    return buffer.bytes();
  }
  for (const package_ of installedPackages(nodeModules).all()) {
    const packageExecutable = findPackageExecutable(join(nodeModules, package_.bytes()).bytes(), executableName);
    if (packageExecutable.kind === PackageExecutableKind.Found) return packageExecutable.value;
  }
  return null;
}

/** Nothing if it is not a link. */
function readLink(path: Bytes): Pinned<Buf> | null {
  const path2 = zBoxFromBytes(path);
  const buffer = pinned(pathBufferPoolGet());
  try {
    const length: usize | null = orNull(() => readlink(zBoxAsZstr(path2), buffer.buf), ThrownSysErrorError);
    if (length === null) return null;
    return Buf.of(buffer.buf.subarray(0, length));
  } finally {
    buffer.drop();
  }
}

/** Sorted: the order of a directory's entries differs between file systems. */
function installedPackages(nodeModules: Bytes): Vec<Pinned<Buf>> {
  const packages = pinned(new Vec<Pinned<Buf>>());
  for (const name of directoryEntries(nodeModules).all()) {
    if (!(name.length === 0 || (name.length > 0 && name.room[0] === ch(".")))) {
      if (name.length > 0 && name.room[0] === ch("@")) {
        for (const item of directoryEntries(join(nodeModules, name.bytes()).bytes()).all()) {
          packages.push(concat(name.bytes(), letters("/"), item.bytes()));
        }
      } else {
        packages.push(name);
      }
    }
  }
  sortPart(packages.room, 0, packages.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
  return packages.moved();
}

function directoryEntries(path: Bytes): Vec<Pinned<Buf>> {
  const names = pinned(new Vec<Pinned<Buf>>());
  const result = caught(() => Dir.open(path), ThrownSysErrorError);
  if (!!(result instanceof ThrownSysErrorError)) return names.moved();
  using directory = result;
  const entries = pinned(iterateDir(directory.fd));
  for (;;) {
    const entry = caught(() => entries.next(), ThrownSysErrorError);
    if (!(!(entry instanceof ThrownSysErrorError) && entry !== null)) break;
    names.push(Buf.of(entry.name));
  }
  return names.moved();
}

function isOutside(directory: Bytes, path: Bytes): boolean {
  return isParentOrEqual(directory, path) === ParentEqual.Unrelated;
}

function join(directory: Bytes, path: Bytes): Buf {
  const joined = pinned(GenericPath.resolve([directory, path]));
  joined.copyTrailingSepFrom(path);
  return Buf.of(joined.asSlice());
}

function findPackageEntryPoint(directory: Bytes, packageJson: Pinned<Buf>, contents: Bytes): DefaultEntryPoint {
  const manifest = parseManifest(directory, packageJson.bytes(), contents);
  const { name: packageName, executables } = manifest;
  let executable: [Pinned<Buf>, Pinned<Buf>] | null;
  if (executables.length === 0 || executables.length === 1) {
    executable = executables.length > 0 ? executables.pop() : null;
  } else {
    const all = executables.all();
    const index = positionFrom(0, all.length, i => isSame(all[i][0].bytes(), packageName.bytes()));
    if (index === null) {
      throw new ThrownEntryPointError({ kind: EntryPointErrorKind.SeveralExecutables, packageJson, packageName, entries: executables });
    }
    executable = executables.swapRemove(index);
  }
  const { module: written2, main: written3 } = manifest;
  let field: PackageField;
  let executableName: Pinned<Buf>;
  let written: Pinned<Buf>;
  if (executable !== null) {
    const [name, executableWritten] = executable;
    field = PackageField.Bin;
    executableName = name;
    written = executableWritten;
  } else if (executable === null && written2 !== null) {
    field = PackageField.Module;
    executableName = packageName;
    written = written2;
  } else if (executable === null && written2 === null && written3 !== null) {
    field = PackageField.Main;
    executableName = packageName;
    written = written3;
  } else {
    const path = findIndexFile(directory);
    if (path !== null) return new DefaultEntryPoint(path, packageName.bytes());
    throw new ThrownEntryPointError({ kind: EntryPointErrorKind.NoEntryPointNamed, packageJson });
  }
  const path = findFile(directory, cowDeref_U8s(convertedSpelling(written.bytes(), fromPortable)));
  if (path !== null) return new DefaultEntryPoint(path, executableName.bytes());
  throw new ThrownEntryPointError({ kind: EntryPointErrorKind.NamedFileMissing, field, packageJson, written });
}

class PackageManifest implements Value {
  constructor(
    readonly writtenName: Pinned<Buf>,
    readonly name: Pinned<Buf>,
    readonly executables: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>,
    readonly module: Pinned<Buf> | null,
    readonly main: Pinned<Buf> | null,
  ) {}
}

function parseManifest(directory: Bytes, packageJson: Bytes, contents: Bytes): PackageManifest {
  const source = pinned(Source.initPathString(packageJson, contents));
  const log = Log.init();
  const packageJsonUtf8 = parsePackageJsonUtf8(source, log);
  const root = packageJsonUtf8 instanceof ThrownParsersErrorError ? Expr.default2() : packageJsonUtf8;
  const stringMember = (name: Bytes): Pinned<Buf> | null => {
    const expr = root.get(name);
    if (expr === null) return null;
    const utf8StringLiteral = expr.asUtf8StringLiteral();
    if (utf8StringLiteral === null) return null;
    return Buf.of(utf8StringLiteral);
  };
  const writtenName = stringMember(letters("name")) ?? pinned(new Buf());
  const unscopedName = stripScope(writtenName.bytes());
  const name = pinned(Buf.of(unscopedName.length === 0 ? basename(directory) : unscopedName));
  const executables = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
  const bin = root.get(packageFieldName(PackageField.Bin));
  if (bin !== null) {
    const written = bin.asUtf8StringLiteral();
    if (written !== null) {
      executables.push([name.clone(), Buf.of(written)]);
    } else {
      bin.forEachProperty((key, given, value) => {
        const written = value.asUtf8StringLiteral();
        if (written !== null) {
          executables.push([Buf.of(basename(key)), Buf.of(written)]);
          return;
        }
      });
    }
  }
  return new PackageManifest(
    writtenName,
    name,
    executables,
    stringMember(packageFieldName(PackageField.Module)),
    stringMember(packageFieldName(PackageField.Main)),
  );
}

function stripScope(packageName: Bytes): Bytes {
  "use inline";
  const afterLastSlash = pinned(new RSplit(new Split<u8, Bytes>(packageName, given => given === ch("/"), false))).value.nextBack();
  return afterLastSlash ?? packageName;
}

function findIndexFile(directory: Bytes): Bytes | null {
  let found: Bytes | null = null;
  for (const item of [INDEX_FILES[0], INDEX_FILES[1], INDEX_FILES[2], INDEX_FILES[3]] as const) {
    const file = findFile(directory, item);
    if (file !== null) {
      found = file;
      break;
    }
  }
  return found;
}

function findFile(directory: Bytes, path: Bytes): Bytes | null {
  const absolutePath = pinned(join(directory, path));
  if (containsChar(absolutePath.bytes(), 0)) return null;
  const absolutePath2 = zBoxFromVec(absolutePath);
  const result = caught(() => existsAtType(fdCwd(), zBoxAsZstr(absolutePath2)), ThrownSysErrorError);
  if (!(result instanceof ThrownSysErrorError) && result === ExistsAtType.File) return kept(zBoxAsBytes(absolutePath2));
  return null;
}

export class ThrownEntryPointError {
  constructor(readonly error: EntryPointError) {}
}
