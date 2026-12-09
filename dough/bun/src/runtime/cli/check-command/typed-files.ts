"use on demand";
import { Buf, concat, stripPrefix, stripPrefixBytes, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, endsWithText, isSame, isText } from "../../../../rust/bytes.ts";
import { caught, orNull } from "../../../../rust/core.ts";
import { formatted } from "../../../../rust/formatting.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { type Aim, aim, aimed, oneOf } from "../../../../rust/pointers.ts";
import { Records } from "../../../../rust/records.ts";
import { Pulled, Vec, isSameList, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { CHECK_AND_EMIT_DECLARATIONS_TABLE } from "../../../ahead.ts";
import { LOC_EMPTY, type Log } from "../../../ast/index.ts";
import type { Loader } from "../../../ast/loader.ts";
import { split } from "../../../bun-core/string/immutable.ts";
import type { StringArrayHashMap } from "../../../collections/array-hash-map.ts";
import { u32Cmp, vecU32AndModuleTypesDefault } from "../../../common/answers.ts";
import { OfBuf } from "../../../common/manuals.ts";
import { dropDisk } from "../../../common/members.ts";
import { ThrownVecConfigError } from "../../../common/records.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { GenericPath } from "../../../paths/path.ts";
import { Entries, type Paths, PathsKind, alreadyRead, checkCommandRequest, scriptKindsByExtension, withPages } from "../check-command.ts";
import { bundlerPath } from "./declarations.ts";
import { Effect, FileOrigin, effectOf } from "../../../sema/check/aot/diagnostic-effect.ts";
import type { Checker } from "../../../sema/check/flow.ts";
import { type Project, mergeCompilerOptions } from "../../../sema/config.ts";
import {
  defaultOptionsOfAotPackage,
  findPackageWithCompilerOptions,
  loadForAotPackage,
  loadOptionsForBuild,
} from "../../../sema/config/build-options.ts";
import { Disk, DiskAsHost, Provided, fromNative } from "../../../sema/driver/host.ts";
import {
  type Diagnostic,
  PlanOptions,
  type Report,
  Request,
  TaskSize,
  checkProvidedThen_SemaDriverReportFn,
  checkProvidedThen_UnitFn,
  parseCommandLine,
} from "../../../sema/driver/index.ts";
import {
  type ModuleTypes,
  Output,
  ThrownTypedFilesError,
  type TypedFiles as DriverTypedFilesTypedFiles,
  annotateImplicitAny,
  buildTypedFiles,
  emittedDeclarationsOf,
  moduleTypes,
  tsconfigOfSources,
  typedFilesErrorFmt,
  typedPathBeside,
} from "../../../sema/driver/typed-files.ts";
import { type Json, JsonKind, jsonClone, jsonEq, jsonStringify } from "../../../sema/json.ts";
import type { FileId } from "../../../sema/program.ts";
import type { DynHost } from "../../../sema/resolve.ts";
import { Session } from "../../../sema/session.ts";
import { sharedSortByKey } from "../../../sema/util.ts";
import { GuardedBy } from "../../../threading/guarded.ts";

const SKIPPED_TYPED_FILES: string = "the .aot.ts files that --aot compiles a package from are left out";

export class WrittenJavaScript implements Value {
  constructor(
    public path: Bytes,
    readonly text: Bytes,
    readonly sourceMap: Bytes,
    readonly entryPoint: Bytes | null,
  ) {}
}

export class TypedFilesRequest implements Value {
  constructor(
    public cwd: Bytes,
    readonly tsconfig: Bytes | null,
    readonly conditions: Lasting<Bytes[]>,
    readonly loaders: Pinned<StringArrayHashMap<Loader>>,
    readonly outdir: Bytes,
    readonly written: Lasting<Pinned<WrittenJavaScript>[]>,
    readonly modules: Lasting<ModuleTypes[]>,
  ) {}
}

class TypedFile implements Value {
  constructor(
    readonly path: Pinned<Buf>,
    readonly text: Pinned<Buf>,
  ) {}
}

class TypedFiles implements Value {
  constructor(
    readonly files: Pinned<Vec<TypedFile>>,
    readonly compilerOptions: Pinned<Vec<[Pinned<Buf>, Json]>>,
  ) {}

  static default(): TypedFiles {
    "use inline";
    return new TypedFiles(new Vec<TypedFile>(), new Vec<[Pinned<Buf>, Json]>());
  }
}

export function warnAboutSkippedTypedFiles(option: string, log: Log): void {
  "use inline";
  log.addWarningFmt(null, LOC_EMPTY, `${SKIPPED_TYPED_FILES}: they do not support ${option} yet`);
}

export function notedModuleTypesNote(
  self: Pinned<GuardedBy<Pinned<Vec<[u32, Pinned<ModuleTypes>]>>, never>>,
  checker: Checker,
  file: FileId,
): void {
  "use inline";
  notedModuleTypesNoteIf(self, checker, file, given => true);
}

function notedModuleTypesNoteIf(
  self: Pinned<GuardedBy<Pinned<Vec<[u32, Pinned<ModuleTypes>]>>, never>>,
  checker: Checker,
  file: FileId,
  isWanted: (a: Pinned<ModuleTypes>) => boolean,
): void {
  "use inline";
  const found = moduleTypes(checker, file);
  if (found !== null && isWanted(found)) notedModuleTypesReplace(self, file, found);
}

function notedModuleTypesReplace(
  self: Pinned<GuardedBy<Pinned<Vec<[u32, Pinned<ModuleTypes>]>>, never>>,
  file: FileId,
  found: Pinned<ModuleTypes>,
): void {
  using noted = self.lock();
  noted.unsynchronizedValue.retain(known => known[0] !== file);
  noted.unsynchronizedValue.push([file, found]);
}

export function notedModuleTypesTake(self: Pinned<GuardedBy<Pinned<Vec<[u32, Pinned<ModuleTypes>]>>, never>>): Records<ModuleTypes> {
  const made = self.lock();
  let noted: Pinned<Vec<[u32, Pinned<ModuleTypes>]>>;
  try {
    noted = pinned(made.unsynchronizedValue.taken());
  } finally {
    made.drop();
  }
  sharedSortByKey<[u32, Pinned<ModuleTypes>], u32>(noted.all(), module => module[0], u32Cmp);
  const all = noted.all();
  const records = pinned(new Records<ModuleTypes>());
  records.reserve(all.length);
  for (const item of all) records.push(item[1]);
  return records.moved();
}

function firstError(report: Pinned<Report>): Pinned<Diagnostic> | null {
  "use inline";
  const found =
    report.diagnostics.all().find(item => {
      const effect = effectOf(FileOrigin.DependencySource, item.class_, item.category);
      return effect !== Effect.Dropped;
    }) ?? null;
  return found;
}

const STATED_AS_THE_SOURCES_STATE_THEM: Lasting<Bytes[]> = [
  letters("jsx"),
  letters("jsxFactory"),
  letters("jsxFragmentFactory"),
  letters("jsxImportSource"),
  letters("experimentalDecorators"),
  letters("emitDecoratorMetadata"),
  letters("useDefineForClassFields"),
];

function optionsThatTypesDependOn(project: Pinned<Project>): Vec<[Pinned<Buf>, Json]> {
  const options = project.options;
  const underStrict: Lasting<[Bytes, boolean][]> = [
    [letters("strictNullChecks"), options.strictNullChecks],
    [letters("noImplicitAny"), options.noImplicitAny],
    [letters("noImplicitThis"), options.noImplicitThis],
    [letters("strictFunctionTypes"), options.strictFunctionTypes],
    [letters("strictBindCallApply"), options.strictBindCallApply],
    [letters("strictBuiltinIteratorReturn"), options.strictBuiltinIteratorReturn],
    [letters("strictPropertyInitialization"), options.strictPropertyInitialization],
    [letters("useUnknownInCatchVariables"), options.useUnknownInCatchVariables],
  ];
  const beyondStrict: [[Bytes, boolean], [Bytes, boolean]] = [
    [letters("exactOptionalPropertyTypes"), options.exactOptionalPropertyTypes],
    [letters("noUncheckedIndexedAccess"), options.noUncheckedIndexedAccess],
  ];
  const isStrict = underStrict.some(x => x[1]);
  const stated = pinned(vecOf<[Pinned<Buf>, Json]>([[Buf.ofText("strict"), { kind: JsonKind.Bool, value: isStrict }]]));
  for (const item of underStrict) {
    if (!(isStrict && !item[1])) continue;
    stated.push([Buf.of(item[0]), { kind: JsonKind.Bool, value: item[1] }]);
  }
  for (const item of [beyondStrict[0], beyondStrict[1]] as const) {
    if (!item[1]) continue;
    stated.push([Buf.of(item[0]), { kind: JsonKind.Bool, value: item[1] }]);
  }
  // Without `lib`, a target has a library of its own, which no `lib` can name.
  const isDefault = options.libs.all().some(x => endsWithText(x.bytes(), ".full"));
  if (!isDefault && options.libs.length !== 0) {
    const bufs = options.libs.all();
    const ofText = pinned(Buf.ofText("lib"));
    const vec = pinned(new Vec<Json>());
    vec.reserve(bufs.length);
    for (const buf of bufs) vec.push({ kind: JsonKind.String, value: pinned(buf.clone()) });
    stated.push([ofText, { kind: JsonKind.Array, value: vec }]);
  }
  for (const rawCompilerOption of project.rawCompilerOptions.all()) {
    const wanted = rawCompilerOption[0].bytes();
    if (!(
      isSame(wanted, STATED_AS_THE_SOURCES_STATE_THEM[0]) ||
      isSame(wanted, STATED_AS_THE_SOURCES_STATE_THEM[1]) ||
      isSame(wanted, STATED_AS_THE_SOURCES_STATE_THEM[2]) ||
      isSame(wanted, STATED_AS_THE_SOURCES_STATE_THEM[3]) ||
      isSame(wanted, STATED_AS_THE_SOURCES_STATE_THEM[4]) ||
      isSame(wanted, STATED_AS_THE_SOURCES_STATE_THEM[5]) ||
      isSame(wanted, STATED_AS_THE_SOURCES_STATE_THEM[6])
    ))
      continue;
    stated.push([rawCompilerOption[0].clone(), jsonClone(rawCompilerOption[1])]);
  }
  return stated.moved();
}

function optionsOfSources(cwd: Bytes, tsconfig: Bytes | null): Vec<[Pinned<Buf>, Json]> {
  const session = pinned(Session.new());
  let sessionLives = true;
  try {
    let project: Pinned<Project> | null;
    if (tsconfig !== null) {
      const self = pinned(GenericPath.resolve([cwd, tsconfig]));
      const path = pinned(fromNative(self.asSlice()));
      const disk = pinned(Disk.withAlreadyRead(1, HashMap.default2(OfBuf), path.bytes()));
      try {
        project = orNull(() => loadOptionsForBuild(new DiskAsHost(disk), session, path.bytes()), ThrownVecConfigError);
      } finally {
        dropDisk(disk);
      }
    } else {
      project = null;
    }
    const options: Pinned<Vec<[Pinned<Buf>, Json]>> =
      project !== null ? optionsThatTypesDependOn(project) : vecOf([[Buf.ofText("strict"), { kind: JsonKind.Bool, value: true }]]);
    const all = options.all();
    let found: Aim<[Pinned<Buf>, Json]> | null = null;
    for (let i = 0; i < all.length; i++) {
      if (isText(all[i][0].bytes(), "useDefineForClassFields")) {
        found = oneOf(all, i);
        break;
      }
    }
    if (found !== null) aim<[Pinned<Buf>, Json]>(found, [aimed<[Pinned<Buf>, Json]>(found)[0], { kind: JsonKind.Bool, value: true }]);
    return options.moved();
  } finally {
    if (sessionLives) session.drop();
  }
}

export function warnUnlessPackageStates(outdir: Bytes, compilerOptions: Pinned<Vec<[Pinned<Buf>, Json]>>, log: Log): void {
  const outdir2 = pinned(fromNative(outdir));
  using disk = pinned(Disk.withAlreadyRead(1, HashMap.default2(OfBuf), outdir2.bytes()));
  const manifestPath = findPackageWithCompilerOptions(new DiskAsHost(disk), outdir2.bytes());
  let stated: Pinned<Vec<[Pinned<Buf>, Json]>>;
  if (manifestPath !== null) {
    const host: DynHost = new DiskAsHost(disk);
    using session = pinned(Session.new());
    stated = optionsThatTypesDependOn(loadForAotPackage(host, session, manifestPath.bytes()));
  } else {
    stated = vecOf<[Pinned<Buf>, Json]>([[Buf.ofText("strict"), { kind: JsonKind.Bool, value: true }]]);
  }
  if (
    isSameList<[Pinned<Buf>, Json]>(stated.all(), compilerOptions.all(), (x, y) => {
      const buffer = x[0];
      const buffer2 = y[0];
      return isSame(buffer.bytes(), buffer2.bytes()) && jsonEq(x[1], y[1]);
    })
  ) {
    return;
  }
  const wanted = pinned(new Buf());
  jsonStringify(
    {
      kind: JsonKind.Object,
      value: vecOf<[Pinned<Buf>, Json]>(compilerOptions.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])),
    },
    wanted,
  );
  log.addWarningFmt(
    null,
    LOC_EMPTY,
    `package.json needs "compilerOptions": ${asUtf8(wanted.bytes())}: --aot type checks a package's .aot.ts files under them, and as strict without them`,
  );
}

export function typedFilesForBuild(asked: Pinned<TypedFilesRequest>, log: Log): TypedFiles {
  const { cwd, tsconfig } = asked;
  const conditions = asked.conditions;
  const { loaders, outdir } = asked;
  const written = asked.written;
  const modules = asked.modules;
  const buffer = pinned(fromNative(outdir));
  const bufferOutdir = buffer.bytes();
  const paths = pinned(new Vec<[Pinned<Buf>, Pinned<Buf> | null]>());
  paths.reserve(written.length);
  for (const item of written) {
    const native = pinned(fromNative(item.path));
    const path = item.entryPoint;
    paths.push([native, path !== null ? fromNative(path) : null]);
  }
  const bufs = paths.all();
  const count = Math.min(written.length, bufs.length);
  const outputs = pinned(new Records<Output>());
  outputs.reserve(count);
  for (let i = 0; i < count; i++) {
    const buf = bufs[i];
    const file = written[i];
    const [path, entryPoint] = buf;
    outputs.push(new Output(path.bytes(), /* javascript */ file.text, file.sourceMap, entryPoint !== null ? entryPoint.bytes() : null));
  }
  const byExtension = pinned(scriptKindsByExtension(loaders));
  const tsconfigOfSources2 = tsconfig !== null ? null : tsconfigOfSources(outputs.all(), modules);
  const tsconfig2: Bytes | null = tsconfig ?? (tsconfigOfSources2 !== null ? tsconfigOfSources2.bytes() : null);
  const newestLib = pinned(
    vecOf<[Pinned<Buf>, Pinned<Buf>]>([
      [concat(stripSuffix(bufferOutdir, "/") ?? bufferOutdir, letters("/newest-lib.d.ts")), Buf.ofText('/// <reference lib="esnext" />\n')],
    ]),
  );
  // The typed files are judged as a project that installs the package judges them: without the sources, under what the
  // package.json says of them. What the application's own tsconfig.json asks for does not count.
  const outdirWithoutSlash = stripSuffix(bufferOutdir, "/") ?? bufferOutdir;
  const pathsBufs = paths.all();
  const compilerOptions = pinned(optionsOfSources(cwd, tsconfig2));
  const allOptions = pinned(defaultOptionsOfAotPackage());
  mergeCompilerOptions(allOptions, vecOf(compilerOptions.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])), []);
  const configText = pinned(new Buf());
  const ofText = pinned(Buf.ofText("compilerOptions"));
  const json: Json = { kind: JsonKind.Object, value: allOptions };
  const text = pinned(Buf.ofText("files"));
  const vec = pinned(new Vec<Json>());
  for (const pathsBuf of pathsBufs) {
    const f = ([path]: [Pinned<Buf>, Pinned<Buf> | null]): Json | null => {
      const typed = typedPathBeside(path.bytes());
      if (typed === null) return null;
      const inside = stripPrefixBytes(typed.bytes(), outdirWithoutSlash);
      if (inside === null) return null;
      return { kind: JsonKind.String, value: pinned(concat(letters("."), inside)) };
    };
    const json = f(pathsBuf);
    if (json === null) continue;
    vec.push(json);
  }
  jsonStringify(
    {
      kind: JsonKind.Object,
      value: pinned(
        vecOf([
          [ofText, json],
          [text, { kind: JsonKind.Array, value: vec }],
        ]),
      ),
    },
    configText,
  );
  const configPath = pinned(concat(outdirWithoutSlash, letters("/tsconfig.aot.json")));
  const withoutSources: [Pinned<Buf>, Pinned<Buf>] | null = [configPath, configText];
  const tsconfigPath: Pinned<Buf> | null = withoutSources !== null ? bundlerPath(withoutSources[0].bytes()) : null;
  const tsconfig3 = tsconfigPath !== null ? tsconfigPath.bytes() : null;
  const check_ = (
    typed: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>,
    declarations: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>,
    libs: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>,
  ): Pinned<Report> => {
    const bufs = typed.all();
    const libsBufs = libs.all();
    const paths = pinned(new Vec<Pinned<Buf>>());
    for (const buf of bufs) paths.push(buf[0].clone());
    for (const libsBuf of libsBufs) paths.push(libsBuf[0].clone());
    const entries: Paths = {
      kind: PathsKind.EntryPoints,
      value: new Entries(paths.all(), /* scriptKinds */ [], byExtension.all(), conditions),
    };
    const request = checkCommandRequest(cwd, tsconfig3, entries, [], 0, null);
    let rounds: i32 = 0;
    for (;;) {
      const bufs = typed.all();
      const declarationsBufs = declarations.all();
      const libsBufs = libs.all();
      const bufs2: Lasting<[Pinned<Buf>, Pinned<Buf>][]> = withoutSources !== null ? [withoutSources] : [];
      const read = pinned(
        alreadyRead(
          cwd,
          new Pulled<[Bytes, Bytes]>(
            [],
            (function* (): Generator<[Bytes, Bytes]> {
              for (const buf of bufs) yield [buf[0].bytes(), buf[1].bytes()];
              for (const declarationsBuf of declarationsBufs) yield [declarationsBuf[0].bytes(), declarationsBuf[1].bytes()];
              for (const libsBuf of libsBufs) yield [libsBuf[0].bytes(), libsBuf[1].bytes()];
              for (const item of bufs2) yield [item[0].bytes(), item[1].bytes()];
            })(),
          ),
        ),
      );
      const provided = pinned(
        new Provided(
          read.moved(),
          /* beforeRead */ null,
          /* scriptsOfPage */ null,
          /* keepsByteOrderMarks */ false,
          /* endsTheProcess */ false,
        ),
      );
      const provided2 = pinned(withPages(cwd, provided));
      const report = pinned(checkProvidedThen_SemaDriverReportFn(request, provided2, report => report));
      rounds = (rounds + 1) | 0;
      if (rounds === 3 || !annotateImplicitAny(typed.all(), report.diagnostics.all())) return report;
    }
  };
  const withoutEmittedDeclarations = caught(
    (): Pinned<DriverTypedFilesTypedFiles> => buildTypedFiles(bufferOutdir, outputs.all(), modules, []),
    ThrownTypedFilesError,
  );
  const untypedModules: Lasting<Pinned<Buf>[]> = !(withoutEmittedDeclarations instanceof ThrownTypedFilesError)
    ? withoutEmittedDeclarations.modulesOfUntypedValues.all()
    : [];
  const emitted = pinned(emittedDeclarationsOf(modules, untypedModules));
  const emittedModules = GuardedBy.default_2<Pinned<Vec<[u32, Pinned<ModuleTypes>]>>, never>(vecU32AndModuleTypesDefault);
  if (emitted.length !== 0) {
    const note = (checker: Checker, file: FileId): void => {
      notedModuleTypesNoteIf(emittedModules, checker, file, (found: Pinned<ModuleTypes>): boolean => {
        return emitted.all().some(x => isSame(x[0].bytes(), found.path));
      });
    };
    const bufs = emitted.all();
    const paths = pinned(new Vec<Pinned<Buf>>());
    paths.reserve(bufs.length);
    for (const buf of bufs) paths.push(buf[0].clone());
    const entries: Paths = {
      kind: PathsKind.EntryPoints,
      value: new Entries(paths.all(), /* scriptKinds */ [], byExtension.all(), conditions),
    };
    const libs: Lasting<Bytes[]> = tsconfig2 !== null ? [] : CHECK_AND_EMIT_DECLARATIONS_TABLE;
    const commandLine = pinned(parseCommandLine(libs, cwd));
    const options = commandLine.compilerOptions;
    const base = checkCommandRequest(cwd, tsconfig2, entries, options.all(), 0, null);
    const request = pinned(
      new Request(
        base.cwd,
        base.project,
        base.listedProjects,
        base.build,
        base.errors,
        base.paths,
        base.areEntryPoints,
        base.scriptKinds,
        base.scriptKindsByExtension,
        base.conditions,
        base.compilerOptions,
        base.threads,
        base.libs,
        base.progress,
        base.order,
        new PlanOptions(
          TaskSize.ByCost,
          /* discardsFirstVisits */ false,
          /* afterFileOnlyForCheckedFiles */ false,
          /* checksOnlyRequestedPaths */ false,
          /* reportsOnlyRequestedPaths */ false,
          /* timesFiles */ false,
          /* takesDefaultsOfTsc */ false,
          /* typeRootOfLastResort */ null,
          /* declarationsOfLastResort */ null,
          /* takesAotSourcesLast */ false,
          /* readsSourcesOfReferences */ false,
          /* usesProjectDirectoryAsCwd */ false,
          /* skipsFileDiagnostics */ false,
          /* staysInsidePackage */ true,
          /* requiresIncludingProject */ false,
          /* projectIsFallback */ false,
          /* rejectsBrokenConfigurations */ false,
          /* prefersProjectTypescriptLibs */ false,
          /* sharesEveryFile */ false,
          /* onlyGlobals */ false,
          /* memory */ 0,
        ),
        base.stopsLikeTsc,
        base.usesTypescriptWording,
        /* afterFile */ note,
      ),
    );
    const emittedBufs = emitted.all();
    const read = pinned(
      alreadyRead(
        cwd,
        new Pulled<[Bytes, Bytes]>(
          [],
          (function* (): Generator<[Bytes, Bytes]> {
            for (const emittedBuf of emittedBufs) yield [emittedBuf[0].bytes(), emittedBuf[1].bytes()];
          })(),
        ),
      ),
    );
    const provided = pinned(
      new Provided(
        read.moved(),
        /* beforeRead */ null,
        /* scriptsOfPage */ null,
        /* keepsByteOrderMarks */ false,
        /* endsTheProcess */ false,
      ),
    );
    checkProvidedThen_UnitFn(request, withPages(cwd, provided), (given: Pinned<Report>): void => {});
  }
  const emittedModules2 = pinned(notedModuleTypesTake(emittedModules));
  const x = emittedModules2.length === 0;
  let found: Pinned<DriverTypedFilesTypedFiles> | ThrownTypedFilesError;
  if (x) {
    found = withoutEmittedDeclarations;
  } else {
    const result = caught(
      (): Pinned<DriverTypedFilesTypedFiles> => buildTypedFiles(bufferOutdir, outputs.all(), modules, emittedModules2.all()),
      ThrownTypedFilesError,
    );
    found = result;
  }
  const warn = (why: string): TypedFiles => {
    log.addWarningFmt(null, LOC_EMPTY, `${SKIPPED_TYPED_FILES}: ${why}`);
    return TypedFiles.default();
  };
  if (found instanceof ThrownTypedFilesError) {
    const why = found.error;
    return warn(formatted(f => typedFilesErrorFmt(why, f)));
  }
  const report = check_(found.typed, found.declarationsWhileChecked, newestLib);
  const first = firstError(report);
  if (first !== null) {
    const path = pinned(bundlerPath(first.path.bytes()));
    const inside = stripPrefixBytes(path.bytes(), outdir);
    const shown: Bytes = inside !== null ? (stripPrefix(inside, "/") ?? inside) : path.bytes();
    const text = split(first.text.bytes(), letters("\n")).next();
    const withoutNewestLib = check_(found.typed, found.declarationsWhileChecked, pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>()));
    const under: string =
      firstError(withoutNewestLib) === null ? ' under "lib": ["esnext"], which a project that installs the package may have' : "";
    return warn(
      `they have type errors${under}, the first at ${asUtf8(shown)}:${first.line}:${first.column}: TS${first.code}: ${asUtf8(text ?? NOTHING)}`,
    );
  }
  if (report.incomplete.length !== 0) return warn("they could not be type checked");
  // `typed` is in the order of `written`, whose paths have the bundler's spelling.
  const bufs2 = found.typed.all();
  const count2 = Math.min(bufs2.length, written.length);
  const files = pinned(new Vec<TypedFile>());
  for (let i = 0; i < count2; i++) {
    const f = (given: [[Pinned<Buf>, Pinned<Buf>], Pinned<WrittenJavaScript>]): TypedFile | null => {
      const text = given[0][1];
      const file = given[1];
      const path = typedPathBeside(file.path);
      if (path === null) return null;
      return new TypedFile(path, text);
    };
    const typedFile = f([bufs2[i], written[i]]);
    if (typedFile === null) continue;
    files.push(typedFile);
  }
  return new TypedFiles(files, compilerOptions);
}
