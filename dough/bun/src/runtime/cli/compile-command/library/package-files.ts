"use on demand";
import { Buf, concat, orderOfBytes, stripSuffix } from "../../../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, isText, lower, startsWithText } from "../../../../../rust/bytes.ts";
import { Ref, caught, holdsFor } from "../../../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../../../rust/formatting.ts";
import { asUtf8 } from "../../../../../rust/highway.ts";
import { Vec, filled, pinned, vecOf } from "../../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { EArray, EObject, EString } from "../../../../ast/e.ts";
import { type ArrayIterator, Expr, arrayIteratorNext, booleanIntoDataStore } from "../../../../ast/expr.ts";
import { LOC_EMPTY, type Log, Source } from "../../../../ast/index.ts";
import { loaderIsJavascriptLike } from "../../../../ast/loader.ts";
import { resultUnwrapOrOom_UnitAllocError } from "../../../../bun-core/global.ts";
import { errGeneric } from "../../../../bun-core/output.ts";
import { immutableLastIndexOfChar } from "../../../../bun-core/string/immutable.ts";
import { FileKind, fdCwd } from "../../../../bun-core/util.ts";
import { OutputKind } from "../../../../bundler/index.ts";
import type { OutputFile } from "../../../../bundler/output-file.ts";
import { ownIntoDataStore } from "../../../../common/traits.ts";
import { ThrownJsPrinterErrorError, errorName } from "../../../../js-printer/error.ts";
import { BufferWriter, PrintJsonOptions, Writer, printJson } from "../../../../js-printer/index.ts";
import { cowDeref_U8s } from "../../../../model/alloc/borrow.ts";
import { allocSliceCopy2 } from "../../../../model/alloc/mimalloc-arena.ts";
import { exit } from "../../../../model/core.ts";
import { Format } from "../../../../options-types/bundle-enums.ts";
import type { ContextData } from "../../../../options-types/context.ts";
import { basename, extension, withoutLeadingDotSlash } from "../../../../paths/index.ts";
import { fromPortable, toPortableInPlace } from "../../../../paths/portable.ts";
import { assetOutputFile } from "../build.ts";
import { Project, ThrownLibraryError, absolutePath } from "../library.ts";
import { declarationPath, isDeclarationFile } from "./declarations.ts";
import { isTypedFile } from "./typed-files.ts";
import { typedPathBeside } from "../../../../sema/driver/typed-files.ts";
import { type Json, JsonKind, jsonAsStr } from "../../../../sema/json.ts";
import { AOT_CONDITION } from "../../../../sema/resolve/code/options.ts";
import { sharedSort, sharedSortBy } from "../../../../sema/util.ts";
import { Dir } from "../../../../sys/dir.ts";
import { ThrownSysErrorError } from "../../../../sys/error.ts";
import { File } from "../../../../sys/file.ts";
import { iterate, openDirForIteration } from "../../../../sys/index.ts";

const DOCUMENT_NAMES: [Bytes, Bytes, Bytes] = [letters("README"), letters("LICENSE"), letters("LICENCE")];

const IS_DOCUMENT_TABLE: Lasting<Bytes[]> = [DOCUMENT_NAMES[0], DOCUMENT_NAMES[1], DOCUMENT_NAMES[2]];

const FIELDS_COPIED_FIRST: Lasting<Bytes[]> = [
  letters("name"),
  letters("version"),
  letters("description"),
  letters("keywords"),
  letters("homepage"),
  letters("bugs"),
  letters("license"),
  letters("author"),
  letters("contributors"),
  letters("funding"),
  letters("repository"),
];

const FIELDS_COPIED_LAST: Lasting<Bytes[]> = [
  letters("engines"),
  letters("os"),
  letters("cpu"),
  letters("dependencies"),
  letters("peerDependencies"),
  letters("peerDependenciesMeta"),
  letters("optionalDependencies"),
  letters("publishConfig"),
];

const MAX_PACKAGE_NAME_LENGTH: usize = 214;

class PackageRequest implements Value {
  constructor(
    readonly project: Project,
    public outdir: Bytes,
    readonly outdirAsWritten: Bytes,
    readonly rootDirectory: Bytes,
    readonly entryPointKind: OutputKind,
    readonly isCommonjs: boolean,
    readonly compilerOptions: Pinned<Vec<[Pinned<Buf>, Json]>>,
  ) {}
}

export function addPackageFiles(
  ctx: ContextData,
  rootDirectory: Bytes,
  compilerOptions: Pinned<Vec<[Pinned<Buf>, Json]>>,
  log: Log,
  outputFiles: Pinned<Vec<Pinned<OutputFile>>>,
): void {
  "use cold";
  const workingDirectory = ctx.args.absoluteWorkingDir ?? NOTHING;
  const project = Project.find(workingDirectory);
  const outdir = pinned(absolutePath(workingDirectory, ctx.bundlerOptions.outdir));
  addDocuments(project.directory.bytes(), outputFiles);
  const request = pinned(
    new PackageRequest(
      project,
      outdir.bytes(),
      ctx.bundlerOptions.outdir,
      rootDirectory,
      ctx.bundlerOptions.transformOnly ? OutputKind.Chunk : OutputKind.EntryPoint,
      /* isCommonjs */ ctx.bundlerOptions.outputFormat === Format.Cjs,
      compilerOptions,
    ),
  );
  const text = writePackageJson(request, outputFiles.all(), log);
  if (!(text instanceof ThrownJsPrinterErrorError)) {
    outputFiles.push(assetOutputFile(Buf.ofText("package.json"), text));
    return;
  }
  const error = text.error;
  errGeneric("failed to write package.json: {}", [errorName(error)]);
  exit(1);
}

function addDocuments(projectDirectory: Bytes, outputFiles: Pinned<Vec<Pinned<OutputFile>>>): void {
  const result = caught(() => openDirForIteration(fdCwd(), projectDirectory), ThrownSysErrorError);
  if (!!(result instanceof ThrownSysErrorError)) return;
  const fd = result as i32;
  const directory = pinned(new Dir(fd));
  try {
    const entries = iterate(directory.fd);
    const names = pinned(new Vec<Pinned<Buf>>());
    for (;;) {
      const entry = caught(() => entries.next(), ThrownSysErrorError);
      if (!(!(entry instanceof ThrownSysErrorError) && entry !== null)) break;
      const name = entry.name;
      if (entry.kind === FileKind.File && isDocument(name)) names.push(Buf.of(name));
    }
    sharedSort(names.all());
    for (const name of names.all()) {
      const bytes = caught((): Pinned<Buf> => File.readFromFd(directory.fd, name.bytes()), ThrownSysErrorError);
      if (!(bytes instanceof ThrownSysErrorError)) outputFiles.push(assetOutputFile(name, bytes));
    }
    return;
  } finally {
    directory.drop();
  }
}

function isDocument(fileName: Bytes): boolean {
  return IS_DOCUMENT_TABLE.some(x => {
    const f = (name: Bytes): boolean => {
      const at = name.length;
      if (at > fileName.length) return false;
      const start = fileName.subarray(0, at);
      const extension = fileName.subarray(at);
      return eqIgnoreAsciiCase(start, name) && (extension.length === 0 || (extension.length >= 1 && extension[0] === ch(".")));
    };
    return f(x);
  });
}

class ExportedFile implements Value {
  constructor(
    readonly subpath: Inline<Pinned<Buf>>,
    readonly source: Inline<Pinned<Buf>>,
    readonly javascript: Inline<Pinned<Buf>>,
    readonly declarations: Pinned<Buf> | null,
    readonly typed: Pinned<Buf> | null,
  ) {}
}

function posixDestPath(file: Pinned<OutputFile>): Buf {
  const path = pinned(Buf.of(withoutLeadingDotSlash(file.destPath)));
  toPortableInPlace(path.bytes());
  return path.moved();
}

function subpathOf(javascript: Bytes): Buf {
  const stem = javascript.subarray(0, javascript.length - extension(javascript).length);
  const rest = stripSuffix(stem, "index");
  if (rest !== null && rest.length === 0) return Buf.ofText(".");
  if (rest !== null && rest.length >= 1 && rest[rest.length - 1] === ch("/")) {
    const folder = rest.subarray(0, rest.length - 1);
    return concat(letters("./"), folder);
  }
  return concat(letters("./"), stem);
}

function findExportedFiles(request: Pinned<PackageRequest>, outputFiles: Lasting<Pinned<OutputFile>[]>): Vec<Pinned<ExportedFile>> {
  const declarations = pinned(new Vec<Pinned<Buf>>());
  for (const outputFile of outputFiles) {
    if (!isDeclarationFile(outputFile)) continue;
    declarations.push(posixDestPath(outputFile));
  }
  const typedFiles = pinned(new Vec<Pinned<Buf>>());
  for (const outputFile of outputFiles) {
    if (!isTypedFile(outputFile)) continue;
    typedFiles.push(posixDestPath(outputFile));
  }
  const exported = pinned(new Vec<Pinned<ExportedFile>>());
  for (const outputFile of outputFiles) {
    if (!(outputFile.outputKind === request.entryPointKind && loaderIsJavascriptLike(outputFile.loader))) continue;
    const javascript = pinned(posixDestPath(outputFile));
    const source = cowDeref_U8s(outputFile.srcPath);
    const subpath = pinned(subpathOf(javascript.bytes()));
    const x = pinned(Buf.of(source));
    const path = declarationPath(request.rootDirectory, source);
    const buf = path !== null && declarations.all().some(other => isSame(other.bytes(), path.bytes())) ? path : null;
    const pathBeside = typedPathBeside(javascript.bytes());
    const typed = pathBeside !== null && typedFiles.all().some(other => isSame(other.bytes(), pathBeside.bytes())) ? pathBeside : null;
    exported.push(new ExportedFile(subpath.moved(), /* source */ x.moved(), javascript.moved(), /* declarations */ buf, typed));
  }
  if (exported.length === 1) {
    const only = exported.room[0];
    only.subpath.become(Buf.ofText("."));
  }
  sharedSortBy(exported.all(), (a, b) => orderOfBytes(a.subpath.bytes(), b.subpath.bytes()));
  return exported.moved();
}

class JsonBuilder implements Value {
  string(value: Bytes): Expr {
    "use inline";
    return Expr.init(pinned(EString.init(allocSliceCopy2(value))), LOC_EMPTY, ownIntoDataStore);
  }

  relativePath(path: Bytes): Expr {
    return this.string(concat(letters("./"), path).bytes());
  }

  object(object: EObject): Expr {
    return Expr.init(object, LOC_EMPTY, ownIntoDataStore);
  }

  compilerOption(value: Json): Expr {
    if (value.kind === JsonKind.Bool) return Expr.init<boolean>(value.value, LOC_EMPTY, booleanIntoDataStore);
    if (value.kind === JsonKind.Array) {
      const items = value.value;
      const array = EArray.default();
      for (const item of items.all()) {
        array.push(this.compilerOption(item));
        resultUnwrapOrOom_UnitAllocError(true);
      }
      return Expr.init(array, LOC_EMPTY, ownIntoDataStore);
    }
    return this.string(jsonAsStr(value) ?? NOTHING);
  }

  put(object: EObject, key: Bytes, value: Expr): void {
    "use inline";
    const key2 = allocSliceCopy2(key);
    object.put(key2, value);
    resultUnwrapOrOom_UnitAllocError(true);
  }

  copyFields(from: Expr | null, fields: Lasting<Bytes[]>, to: EObject): void {
    for (const field of fields) {
      const value = from !== null ? from.get(field) : null;
      if (value !== null) this.put(to, field, value);
    }
  }
}

class Warnings implements Value {
  constructor(
    readonly log: Log,
    readonly packageJson: Inline<Pinned<Buf>>,
  ) {}

  add(this: Pinned<Warnings>, whatIsMissing: string): void {
    "use inline";
    const packageJson = this.packageJson.bytes();
    this.log.addWarningFmt(null, LOC_EMPTY, `${asUtf8(packageJson)} ${whatIsMissing}`);
  }

  addOmittedConditions(this: Pinned<Warnings>, subpath: Bytes, omitted: Lasting<OmittedTarget[]>): void {
    if (omitted.length === 0) return;
    const first = omitted[0];
    const conditions2 = pinned(new Buf());
    let isFirst = true;
    for (const condition of first.conditions.all()) {
      if (!isFirst) conditions2.addShort(0x22203e2022n, 5);
      isFirst = false;
      conditions2.add(condition.bytes());
    }
    const conditions = conditions2.bytes();
    const target = first.target.bytes();
    const count = omitted.length;
    if (count === 1) {
      this.add(`has no "${asUtf8(conditions)}" condition for "${asUtf8(subpath)}", because this build doesn't write ${asUtf8(target)}`);
      return;
    }
    this.add(
      `is missing ${count} conditions for "${asUtf8(subpath)}" (the first is "${asUtf8(conditions)}"), because this build doesn't write ${asUtf8(target)}`,
    );
  }

  addOmittedExport(this: Pinned<Warnings>, subpath: Bytes): void {
    "use inline";
    this.add(`has no "${asUtf8(subpath)}" export, because no entry point builds it`);
  }

  addOmittedExecutable(this: Pinned<Warnings>, name: Bytes, written: Bytes): void {
    "use inline";
    this.add(`has no "${asUtf8(name)}" bin, because ${asUtf8(written)} is not an entry point`);
  }
}

class KeptExport implements Value {
  constructor(
    readonly files: Pinned<Vec<usize>>,
    readonly conditions: Expr | null,
  ) {}
}

class OmittedTarget implements Value {
  constructor(
    readonly conditions: Pinned<Vec<Pinned<Buf>>>,
    readonly target: Pinned<Buf>,
  ) {}
}

class WrittenExports implements Value {
  constructor(
    readonly exports: EObject,
    readonly main: usize | null,
  ) {}
}

class WrittenFiles implements Value {
  constructor(
    readonly json: JsonBuilder,
    readonly exported: Lasting<Pinned<ExportedFile>[]>,
    readonly projectDirectory: Bytes,
    readonly outdir: Bytes,
  ) {}

  find(written: Bytes): usize | null {
    const path = pinned(absolutePath(this.projectDirectory, cowDeref_U8s(fromPortable(written))));
    const all = this.exported;
    let found: usize | null = null;
    let count = 0;
    for (const item of all) {
      if (
        isSame(item.source.bytes(), path.bytes()) ||
        holdsFor(pinned(absolutePath(this.outdir, item.javascript.bytes())), buffer => isSame(buffer.bytes(), path.bytes()))
      ) {
        found = count;
        break;
      }
      count++;
    }
    return found;
  }

  conditionsOf(file: usize): Expr {
    const file2 = this.exported[file];
    const conditions = EObject.default2();
    const typed = file2.typed;
    if (typed !== null) {
      const typed2 = this.json.relativePath(typed.bytes());
      this.json.put(conditions, AOT_CONDITION, typed2);
    }
    const declarations = file2.declarations;
    if (declarations !== null) {
      const declarations2 = this.json.relativePath(declarations.bytes());
      this.json.put(conditions, letters("types"), declarations2);
    }
    const javascript = this.json.relativePath(file2.javascript.bytes());
    this.json.put(conditions, letters("default"), javascript);
    return this.json.object(conditions);
  }

  writtenAs(kept: KeptExport): Expr {
    "use inline";
    return kept.conditions ?? this.conditionsOf(kept.files.room[0]);
  }

  keep(authored: Expr, under: Pinned<Vec<Pinned<Buf>>>, omitted: Pinned<Vec<OmittedTarget>>): KeptExport | null {
    const target = authored.asUtf8StringLiteral();
    if (target !== null) {
      const file = this.find(target);
      if (file === null) {
        omitted.push(new OmittedTarget(vecOf(under.all().map(x => pinned(x.clone()))), Buf.of(target)));
        return null;
      }
      return new KeptExport(vecOf([file]), null);
    }
    const fallbacks = authored.asArray();
    if (fallbacks !== null) {
      let fallbacks2 = fallbacks;
      for (;;) {
        const ref = new Ref<ArrayIterator>(fallbacks2);
        const fallback = arrayIteratorNext(ref);
        fallbacks2 = ref.value;
        if (fallback === null) break;
        const kept = this.keep(fallback, under, omitted);
        if (kept !== null) return kept;
      }
      return null;
    }
    const kept = pinned(new Vec<[Pinned<Buf>, KeptExport]>());
    authored.forEachProperty((condition, given, inner) => {
      if (isText(condition, "types") && inner.isString()) return;
      under.push(Buf.of(condition));
      const inner2 = this.keep(inner, under, omitted);
      if (inner2 !== null) kept.push([Buf.of(condition), inner2]);
      if (under.length > 0) under.pop();
    });
    const all = kept.all();
    const files = pinned(new Vec<usize>());
    for (const [, inner] of all) {
      for (const file of inner.files.all()) files.push(file);
    }
    if (files.length === 0) return null;
    const first = files.room[0];
    if (files.all().every(x => x === first)) return new KeptExport(vecOf([first]), null);
    const conditions = EObject.default2();
    const bufs = kept.all();
    for (const [condition, inner] of bufs) this.json.put(conditions, condition.bytes(), this.writtenAs(inner));
    return new KeptExport(files, this.json.object(conditions));
  }

  writeExports(authored: Expr | null, warnings: Pinned<Warnings>): WrittenExports {
    const exports = EObject.default2();
    const isInExports = pinned(vecOf(filled(this.exported.length, false)));
    let main: usize | null = null;
    const omittedSubpaths = pinned(new Vec<Pinned<Buf>>());
    const all = authoredSubpaths(authored).all();
    for (const [subpath, authored] of all) {
      if (isText(subpath.bytes(), "./package.json")) continue;
      const omitted = pinned(new Vec<OmittedTarget>());
      const kept = this.keep(authored, pinned(new Vec<Pinned<Buf>>()), omitted);
      if (kept === null) {
        omittedSubpaths.push(subpath);
        continue;
      }
      omitted.retain(target => target.conditions.length !== 0);
      warnings.addOmittedConditions(subpath.bytes(), omitted.all());
      for (const file of kept.files.all()) isInExports.room[file] = true;
      if (isText(subpath.bytes(), ".")) main = kept.files.length > 0 ? kept.files.room[kept.files.length - 1] : null;
      this.json.put(exports, subpath.bytes(), this.writtenAs(kept));
    }
    const exported = this.exported;
    for (let index = 0; index < exported.length; index++) {
      const file = exported[index];
      if (isInExports.room[index] || exports.hasProperty(file.subpath.bytes())) continue;
      if (isText(file.subpath.bytes(), ".")) main = index as usize | null;
      this.json.put(exports, file.subpath.bytes(), this.conditionsOf(index));
    }
    for (const subpath of omittedSubpaths.all()) if (!exports.hasProperty(subpath.bytes())) warnings.addOmittedExport(subpath.bytes());
    const packageJson = this.json.string(letters("./package.json"));
    this.json.put(exports, letters("./package.json"), packageJson);
    return new WrittenExports(exports, main);
  }

  writeExecutables(existing: Expr, package_: EObject, warnings: Pinned<Warnings>): void {
    const bin = existing.get(letters("bin"));
    if (bin === null) return;
    const builtFrom = (written: Bytes): Expr | null => {
      const x = this.find(written);
      if (x === null) return null;
      const file = this.exported[x];
      return this.json.relativePath(file.javascript.bytes());
    };
    const written = bin.asUtf8StringLiteral();
    if (written !== null) {
      const javascript = builtFrom(written);
      if (javascript !== null) {
        this.json.put(package_, letters("bin"), javascript);
      } else {
        const name = existing.get(letters("name"));
        const name2 = name !== null ? name.asUtf8StringLiteral() : null;
        const name3 = name2 !== null ? withoutScope(name2) : NOTHING;
        warnings.addOmittedExecutable(name3, written);
      }
      return;
    }
    const executables = EObject.default2();
    bin.forEachProperty((name, given, written) => {
      const written2 = written.asUtf8StringLiteral();
      if (written2 === null) return;
      const javascript = builtFrom(written2);
      if (javascript !== null) {
        this.json.put(executables, name, javascript);
        return;
      }
      warnings.addOmittedExecutable(name, written2);
    });
    const executables2 = this.json.object(executables);
    if (executables2.propertyCount() > 0) this.json.put(package_, letters("bin"), executables2);
  }
}

function authoredSubpaths(authored: Expr | null): Vec<[Pinned<Buf>, Expr]> {
  if (authored === null) return new Vec<[Pinned<Buf>, Expr]>();
  const members = pinned(new Vec<[Pinned<Buf>, Expr]>());
  authored.forEachProperty((key, given, value) => {
    members.push([Buf.of(key), value]);
  });
  const hasSubpaths = authored.isObject() && members.all().every(x => startsWithText(x[0].bytes(), "."));
  if (hasSubpaths) return members.moved();
  return vecOf<[Pinned<Buf>, Expr]>([[Buf.ofText("."), authored]]);
}

function withoutScope(packageName: Bytes): Bytes {
  "use inline";
  const slash = immutableLastIndexOfChar(packageName, ch("/"));
  if (slash !== null && startsWithText(packageName, "@")) return packageName.subarray(slash + 1);
  return packageName;
}

function validPackageName(folder: Bytes): Buf {
  const name = pinned(new Buf());
  let skips = true;
  for (const item of folder) {
    const byte = lower(item);
    let byte2: u8;
    switch (byte) {
      case ch("a"):
      case ch("b"):
      case ch("c"):
      case ch("d"):
      case ch("e"):
      case ch("f"):
      case ch("g"):
      case ch("h"):
      case ch("i"):
      case ch("j"):
      case ch("k"):
      case ch("l"):
      case ch("m"):
      case ch("n"):
      case ch("o"):
      case ch("p"):
      case ch("q"):
      case ch("r"):
      case ch("s"):
      case ch("t"):
      case ch("u"):
      case ch("v"):
      case ch("w"):
      case ch("x"):
      case ch("y"):
      case ch("z"):
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"):
      case ch("8"):
      case ch("9"):
      case ch("-"):
      case ch("_"):
      case ch("."):
        byte2 = byte;
        break;
      default:
        byte2 = ch("-");
    }
    if (skips && (byte2 === 46 || byte2 === 95 || byte2 === 45)) continue;
    skips = false;
    name.push(byte2);
  }
  name.truncate(MAX_PACKAGE_NAME_LENGTH);
  if (name.length === 0) return Buf.ofText("package");
  return name.moved();
}

function writePackageJson(
  request: Pinned<PackageRequest>,
  outputFiles: Lasting<Pinned<OutputFile>[]>,
  log: Log,
): Pinned<Buf> | ThrownJsPrinterErrorError {
  const json = new JsonBuilder();
  let result: Expr | null | undefined;
  try {
    result = request.project.parsePackageJson();
  } catch (e) {
    if (!(e instanceof ThrownLibraryError)) throw e;
    result = undefined;
  }
  const existing = result !== undefined ? result : null;
  const exported = pinned(findExportedFiles(request, outputFiles));
  const written = new WrittenFiles(json, exported.all(), request.project.directory.bytes(), request.outdir);
  const warnings = pinned(new Warnings(log, concat(request.outdirAsWritten, letters("/package.json"))));
  const package_ = EObject.default2();
  json.copyFields(existing, FIELDS_COPIED_FIRST, package_);
  if (!package_.hasProperty(letters("name"))) {
    const folder = basename(request.project.directory.bytes());
    json.put(package_, letters("name"), json.string(validPackageName(folder).bytes()));
  }
  if (!package_.hasProperty(letters("version"))) json.put(package_, letters("version"), json.string(letters("0.0.0")));
  const moduleType = request.isCommonjs ? letters("commonjs") : letters("module");
  json.put(package_, letters("type"), json.string(moduleType));
  const authoredExports = existing !== null ? existing.get(letters("exports")) : null;
  const writeExports = written.writeExports(authoredExports, warnings);
  const exports = writeExports.exports;
  const main = writeExports.main;
  const main2 = main !== null ? exported.room[main] : exported.length > 0 ? exported.room[0] : null;
  if (main2 !== null) {
    const javascript = json.relativePath(main2.javascript.bytes());
    json.put(package_, letters("main"), javascript);
    if (!request.isCommonjs) json.put(package_, letters("module"), javascript);
    const declarations = main2.declarations;
    if (declarations !== null) json.put(package_, letters("types"), json.relativePath(declarations.bytes()));
  }
  json.put(package_, letters("exports"), json.object(exports));
  if (request.compilerOptions.length !== 0) {
    const compilerOptions = EObject.default2();
    const all = request.compilerOptions.all();
    for (const [name, value] of all) json.put(compilerOptions, name.bytes(), json.compilerOption(value));
    const jsonCompilerOptions = json.object(compilerOptions);
    json.put(package_, letters("compilerOptions"), jsonCompilerOptions);
  }
  if (existing !== null) written.writeExecutables(existing, package_, warnings);
  const paths = pinned(new Vec<Pinned<Buf>>());
  paths.reserve(outputFiles.length);
  for (const outputFile of outputFiles) paths.push(posixDestPath(outputFile));
  sharedSort(paths.all());
  const files = EArray.default();
  for (const path of paths.all()) {
    files.push(json.string(path.bytes()));
    resultUnwrapOrOom_UnitAllocError(true);
  }
  json.put(package_, letters("files"), Expr.init(files, LOC_EMPTY, ownIntoDataStore));
  const sideEffects = existing !== null ? existing.get(letters("sideEffects")) : null;
  if (sideEffects !== null && sideEffects.asBool() !== null) json.put(package_, letters("sideEffects"), sideEffects);
  json.copyFields(existing, FIELDS_COPIED_LAST, package_);
  const buffer = pinned(BufferWriter.init());
  buffer.appendNewline = true;
  const writer = pinned(Writer.init(buffer));
  const source = pinned(Source.initPathString(letters("package.json"), NOTHING));
  const writerPrintJson = printJson(writer, json.object(package_), source, PrintJsonOptions.default());
  if (writerPrintJson instanceof ThrownJsPrinterErrorError) return writerPrintJson;
  return Buf.of(writer.ctx.writtenWithoutTrailingZero());
}
