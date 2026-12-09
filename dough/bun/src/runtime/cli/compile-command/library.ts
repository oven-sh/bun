"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isText, kept } from "../../../../rust/bytes.ts";
import { caught } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import type { Expr } from "../../../ast/expr.ts";
import { Log, Source } from "../../../ast/index.ts";
import { errGeneric } from "../../../bun-core/output.ts";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { zStrIsEmpty } from "../../../bun-core/util.ts";
import { exit } from "../../../model/core.ts";
import type { ContextData } from "../../../options-types/context.ts";
import { ThrownParsersErrorError } from "../../../parsers/error.ts";
import { parsePackageJsonUtf8 } from "../../../parsers/json.ts";
import { ancestors, basename, bunPathsComponents, bunPathsStripPrefix, withoutTrailingSep } from "../../../paths/index.ts";
import { GenericPath } from "../../../paths/path.ts";
import { pathBufferPoolGet } from "../../../paths/path-buffer-pool.ts";
import { exitWithoutEntryPoint, loadScriptAsCode } from "./configuration.ts";
import { findEntryPoints } from "./library/entry-points.ts";
import { nearestPackageJson } from "../script-or-command.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { realpath } from "../../../sys/index.ts";
import { asUtf8 } from "../../../../rust/highway.ts";

const HAS_A_BACKSLASH: Bytes = letters(" has a backslash in its name, which is a separator in package.json");

const IS_INSIDE_OUTDIR: Bytes = letters(" is inside --outdir, where it would be overwritten. Choose another --outdir");

const LIBRARY_WRITES_A: Bytes = letters("--library writes a package.json into --outdir, so --outdir can't be the project folder (");

const NO_ENTRY_POINT: Bytes = letters(
  'No entry point. There is no "exports", "module" or "main" in package.json that is a source file, and no index.ts, index.tsx, index.mts or index.js in ',
);

const EXTERNAL_PACKAGE_FIELDS: [Bytes, Bytes, Bytes] = [
  letters("dependencies"),
  letters("peerDependencies"),
  letters("optionalDependencies"),
];

const enum LibraryErrorKind {
  OutdirHoldsProject,
  EntryPointInsideOutdir,
  BackslashInEntryPoint,
  UnparsablePackageJson,
  NoEntryPoint,
}
type LibraryError =
  | { readonly kind: LibraryErrorKind.OutdirHoldsProject; readonly outdir: Pinned<Buf> }
  | { readonly kind: LibraryErrorKind.EntryPointInsideOutdir; readonly entryPoint: Pinned<Buf> }
  | { readonly kind: LibraryErrorKind.BackslashInEntryPoint; readonly entryPoint: Pinned<Buf> }
  | { readonly kind: LibraryErrorKind.UnparsablePackageJson; readonly path: Pinned<Buf> }
  | { readonly kind: LibraryErrorKind.NoEntryPoint; readonly directory: Pinned<Buf> };

function libraryErrorWriteMessage(self: LibraryError, out: Pinned<Buf>): void {
  const write = (parts: Lasting<Bytes[]>): void => {
    const all = pinned(new Buf());
    for (const part of parts) all.add(part);
    out.add(all.bytes());
  };
  switch (self.kind) {
    case LibraryErrorKind.OutdirHoldsProject:
      write([LIBRARY_WRITES_A, self.outdir.bytes(), letters("). Use a folder inside it, such as --outdir=dist")]);
      return;
    case LibraryErrorKind.EntryPointInsideOutdir: {
      const entryPoint = self.entryPoint;
      write([letters("the entry point "), entryPoint.bytes(), IS_INSIDE_OUTDIR]);
      return;
    }
    case LibraryErrorKind.BackslashInEntryPoint: {
      const entryPoint = self.entryPoint;
      write([letters("the entry point "), entryPoint.bytes(), HAS_A_BACKSLASH]);
      return;
    }
    case LibraryErrorKind.UnparsablePackageJson:
      write([self.path.bytes(), letters(" could not be parsed")]);
      return;
    case LibraryErrorKind.NoEntryPoint:
      write([NO_ENTRY_POINT, self.directory.bytes(), letters(" or in its src folder")]);
      return;
  }
}

function libraryErrorExit(self: LibraryError): never {
  "use cold";
  const message = pinned(new Buf());
  libraryErrorWriteMessage(self, message);
  if (self.kind === LibraryErrorKind.NoEntryPoint) exitWithoutEntryPoint("bun build", " --library", message.bytes());
  errGeneric("{}", [asUtf8(message.bytes())]);
  exit(1);
}

export class Project implements Value {
  constructor(
    readonly directory: Pinned<Buf>,
    readonly packageJson: PackageJsonFile | null,
  ) {}

  static find(workingDirectory: Bytes): Project {
    const packageJson = nearestPackageJson(workingDirectory);
    if (packageJson !== null) {
      const [directory, path, contents] = packageJson;
      return new Project(Buf.of(directory), new PackageJsonFile(path, contents));
    }
    return new Project(Buf.of(withoutTrailingSep(workingDirectory)), null);
  }

  parsePackageJson(): Expr | null {
    const file = this.packageJson;
    if (file === null) return null;
    const source = pinned(Source.initPathString(file.path.bytes(), file.contents.bytes()));
    const log = Log.init();
    const root = parsePackageJsonUtf8(source, log);
    if (!(root instanceof ThrownParsersErrorError)) return root;
    throw new ThrownLibraryError({ kind: LibraryErrorKind.UnparsablePackageJson, path: pinned(file.path.clone()) });
  }
}

class PackageJsonFile implements Value {
  constructor(
    readonly path: Pinned<Buf>,
    readonly contents: Pinned<Buf>,
  ) {}
}

export function absolutePath(workingDirectory: Bytes, path: Bytes): Buf {
  const self = pinned(GenericPath.resolve([workingDirectory, path]));
  return Buf.of(self.asSlice());
}

/** `path` with its links followed, as far as it exists. */
function realPath(path: Bytes): Buf {
  using buffer = pinned(pathBufferPoolGet());
  const iterator = pinned(ancestors(path));
  for (let existing = iterator.iteratorNext(); existing !== null; existing = iterator.iteratorNext()) {
    let real: Bytes | ThrownSysErrorError;
    try {
      const self = pinned(GenericPath.fromU8(existing));
      real = realpath(self.asSlice(), buffer.buf);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      real = e;
    }
    if (!(real instanceof ThrownSysErrorError)) {
      const below = bunPathsStripPrefix(path, existing) ?? NOTHING;
      return absolutePath(real, below);
    }
  }
  return Buf.of(path);
}

export class Outdir implements Value {
  constructor(readonly realPath: Pinned<Buf>) {}

  static find(workingDirectory: Bytes, written: Bytes, project: Project): Outdir {
    const path = pinned(absolutePath(workingDirectory, written));
    const outdir = new Outdir(realPath(path.bytes()));
    if (outdir.isOnTheWayTo(project.directory.bytes())) {
      throw new ThrownLibraryError({ kind: LibraryErrorKind.OutdirHoldsProject, outdir: path });
    }
    return outdir;
  }

  /** Whether `path` ends in this folder or leaves it again by a link. */
  isOnTheWayTo(path: Bytes): boolean {
    const iterator = pinned(ancestors(path));
    let found: boolean = false;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (bunPathsStripPrefix(realPath(next).bytes(), this.realPath.bytes()) !== null) {
        found = true;
        break;
      }
    }
    return found;
  }
}

function findDefaultEntryPoints(workingDirectory: Bytes, outdir: Bytes): Vec<Bytes> {
  const project = Project.find(workingDirectory);
  const outdir2 = Outdir.find(workingDirectory, outdir, project);
  const packageJson = project.parsePackageJson();
  const found = pinned(findEntryPoints(project.directory.bytes(), packageJson, outdir2));
  if (found.length === 0) throw new ThrownLibraryError({ kind: LibraryErrorKind.NoEntryPoint, directory: project.directory });
  return found.moved();
}

function findExternalPackages(workingDirectory: Bytes, outdir: Bytes, entryPoints: Lasting<Bytes[]>): Vec<Bytes> {
  const project = Project.find(workingDirectory);
  const outdir2 = Outdir.find(workingDirectory, outdir, project);
  const isOverwritten = (entryPoint: Bytes): boolean => outdir2.isOnTheWayTo(absolutePath(workingDirectory, entryPoint).bytes());
  const entryPoint = entryPoints.find(item => isOverwritten(item)) ?? null;
  if (entryPoint !== null) {
    throw new ThrownLibraryError({ kind: LibraryErrorKind.EntryPointInsideOutdir, entryPoint: pinned(Buf.of(entryPoint)) });
  }
  const hasBackslash = (entryPoint: Bytes): boolean => containsChar(basename(entryPoint), ch("\\"));
  const entryPointsEntryPoint = entryPoints.find(item => hasBackslash(item)) ?? null;
  if (entryPointsEntryPoint !== null) {
    throw new ThrownLibraryError({ kind: LibraryErrorKind.BackslashInEntryPoint, entryPoint: pinned(Buf.of(entryPointsEntryPoint)) });
  }
  const packages = pinned(new Vec<Bytes>());
  const packageJson = project.parsePackageJson();
  if (packageJson !== null) {
    for (const field of [EXTERNAL_PACKAGE_FIELDS[0], EXTERNAL_PACKAGE_FIELDS[1], EXTERNAL_PACKAGE_FIELDS[2]] as const) {
      const dependencies = packageJson.get(field);
      if (dependencies !== null) {
        dependencies.forEachProperty((name, given, given2) => {
          packages.push(kept(name));
        });
      }
    }
  }
  return packages.moved();
}

export function configureLibrary(ctx: ContextData): void {
  "use cold";
  const workingDirectory = ctx.args.absoluteWorkingDir ?? NOTHING;
  // After a link, `..` leads to another folder for the system than for the checks.
  const iterator = pinned(bunPathsComponents(ctx.bundlerOptions.outdir));
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isText(next, "..")) {
      found = true;
      break;
    }
  }
  if (found) {
    const outdir = pinned(absolutePath(workingDirectory, ctx.bundlerOptions.outdir));
    const outdir2 = pinned(GenericPath.relative(workingDirectory, outdir.bytes()));
    const outdir3 = zStrIsEmpty(outdir2.asSlice()) ? letters(".") : outdir2.asSlice();
    ctx.bundlerOptions.outdir = kept(outdir3);
  }
  if (ctx.args.entryPoints.length === 0) {
    const found = caught((): Pinned<Vec<Bytes>> => findDefaultEntryPoints(workingDirectory, ctx.bundlerOptions.outdir), ThrownLibraryError);
    let bytess: Pinned<Vec<Bytes>>;
    try {
      if (found instanceof ThrownLibraryError) throw found;
      bytess = found;
    } catch (e) {
      if (!(e instanceof ThrownLibraryError)) throw e;
      libraryErrorExit(e.error);
    }
    ctx.args.entryPoints.become(bytess);
  }
  const found2 = caught(
    (): Pinned<Vec<Bytes>> => findExternalPackages(workingDirectory, ctx.bundlerOptions.outdir, ctx.args.entryPoints.all()),
    ThrownLibraryError,
  );
  let bytess: Pinned<Vec<Bytes>>;
  try {
    if (found2 instanceof ThrownLibraryError) throw found2;
    bytess = found2;
  } catch (e) {
    if (!(e instanceof ThrownLibraryError)) throw e;
    libraryErrorExit(e.error);
  }
  ctx.args.external.add(bytess.all());
  loadScriptAsCode(ctx);
}

export class ThrownLibraryError {
  constructor(readonly error: LibraryError) {}
}
