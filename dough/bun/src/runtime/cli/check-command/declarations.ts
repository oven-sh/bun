"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isSame, kept } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { Records } from "../../../../rust/records.ts";
import { Pulled, Vec, pinned, reversePart } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { CHECK_AND_EMIT_DECLARATIONS_TABLE } from "../../../ahead.ts";
import { type Data, Kind0, LOC_EMPTY, type Log, Msg, type Source } from "../../../ast/index.ts";
import { contains } from "../../../bun-core/string/immutable.ts";
import type { TypeChecked } from "../../../bundler/options.ts";
import { vecU32AndModuleTypesDefault } from "../../../common/answers.ts";
import { ThrownUsizeAndUsize } from "../../../common/records.ts";
import { BTreeMap, IntoIter, placeOf_VecU8U8s } from "../../../model/alloc/collections/btree/map.ts";
import { NODE_MODULES_NEEDLE, toNativeInPlace } from "../../../paths/index.ts";
import { GenericPath } from "../../../paths/path.ts";
import {
  Entries,
  type Paths,
  PathsKind,
  alreadyRead,
  checkCommandRequest,
  hasTypesWith,
  logDataOf,
  scriptKindOf,
  scriptKindsByExtension,
  withPages,
} from "../check-command.ts";
import { notedModuleTypesNote, notedModuleTypesTake } from "./typed-files.ts";
import { emitDeclarationFile } from "../../../sema/check/errors-declaration-emit.ts";
import type { Checker } from "../../../sema/check/flow.ts";
import { metadataOf } from "../../../sema/driver/format.ts";
import { Provided, checkEntryPointDirs, fromNative, toNative } from "../../../sema/driver/host.ts";
import {
  PlanOptions,
  type Report,
  Request,
  TaskSize,
  checkProvidedThen_SemaDriverReportFn,
  parseCommandLine,
} from "../../../sema/driver/index.ts";
import { type ModuleTypes, tsconfigOfPackage } from "../../../sema/driver/typed-files.ts";
import { Category } from "../../../sema/messages.ts";
import type { FileId } from "../../../sema/program.ts";
import { type ScriptKind, scriptKindDiffersFromName } from "../../../sema/resolve.ts";
import { GuardedBy } from "../../../threading/guarded.ts";

const CHECK_AND_EMIT_DECLARATI_DECLARATION_ETC: Lasting<Bytes[]> = [
  letters("--declaration"),
  letters("--declarationMap"),
  letters("false"),
];

/** A package without a configuration file is written for every runtime: it gets the globals that all of them have. */
export const LIBS_WITHOUT_CONFIGURATION: [Bytes, Bytes] = [letters("--lib"), letters("esnext,dom,dom.iterable,dom.asynciterable")];

export class DeclarationFile implements Value {
  constructor(
    readonly source: Pinned<Buf>,
    readonly text: Pinned<Buf>,
  ) {}
}

const EMITTED_FILES: Pinned<GuardedBy<Pinned<Vec<DeclarationFile>>, never>> = GuardedBy.new<Pinned<Vec<DeclarationFile>>, never>(
  pinned(new Vec<DeclarationFile>()),
);

const MODULE_TYPES: Pinned<GuardedBy<Pinned<Records<ModuleTypes>>, never>> = GuardedBy.new<Pinned<Records<ModuleTypes>>, never>(
  pinned(new Records<ModuleTypes>()),
);

export function takeDeclarationFiles(): Vec<DeclarationFile> {
  using made = EMITTED_FILES.lock();
  return made.unsynchronizedValue.taken().moved();
}

export function takeModuleTypes(): Records<ModuleTypes> {
  using made = MODULE_TYPES.lock();
  return made.unsynchronizedValue.taken().moved();
}

export function checkAndEmitDeclarations(checked: Pinned<TypeChecked>, log: Log): boolean {
  "use tool";
  const { cwd, tsconfig } = checked;
  const conditions = checked.conditions;
  const { loaders, entryPoints, sources } = checked;
  const byExtension = pinned(scriptKindsByExtension(loaders));
  const scriptKinds = pinned(new Vec<[Pinned<Buf>, ScriptKind]>());
  const read = pinned(
    alreadyRead(
      cwd,
      new Pulled<[Bytes, Bytes]>(
        [],
        (function* (): Generator<[Bytes, Bytes]> {
          while (!!sources.has()) {
            const [path, text, loader] = sources.take();
            const kindOf = scriptKindOf(loader);
            const scriptKind = kindOf !== null && scriptKindDiffersFromName(kindOf, path) ? kindOf : null;
            if (!contains(path, NODE_MODULES_NEEDLE) && scriptKind !== null) scriptKinds.push([Buf.of(path), scriptKind]);
            yield [path, text];
          }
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
  const isSource = (path: Bytes): boolean => {
    return hasTypesWith(byExtension.all(), path) || scriptKinds.all().some(x => isSame(x[0].bytes(), path));
  };
  const paths2 = pinned(new Vec<Pinned<Buf>>());
  while (!!entryPoints.has()) {
    const item = entryPoints.take();
    if (!isSource(item)) continue;
    paths2.push(Buf.of(item));
  }
  if (paths2.length === 0) return true;
  if (!checkEntryPointDirs(cwd, paths2.all(), log)) return false;
  const paths: Paths = {
    kind: PathsKind.EntryPoints,
    value: new Entries(paths2.all(), scriptKinds.all(), byExtension.all(), conditions),
  };
  const emitted: Gc<Ref<Pinned<GuardedBy<Pinned<BTreeMap<Pinned<Buf>, Pinned<Buf>>>, never>>>> = new Ref<
    Pinned<GuardedBy<Pinned<BTreeMap<Pinned<Buf>, Pinned<Buf>>>, never>>
  >(
    GuardedBy.new<Pinned<BTreeMap<Pinned<Buf>, Pinned<Buf>>>, never>(
      new BTreeMap<Pinned<Buf>, Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), new Vec<Pinned<Vec<Pinned<Buf>>>>(), 0),
    ),
  );
  // A task of the checker can run again: the last time counts.
  const moduleTypes = GuardedBy.default_2<Pinned<Vec<[u32, Pinned<ModuleTypes>]>>, never>(vecU32AndModuleTypesDefault);
  const emit = (checker: Checker, file: FileId): void => {
    notedModuleTypesNote(moduleTypes, checker, file);
    const text = emitDeclarationFile(checker, file);
    const source = checker.p.files.module(file).path.pretty;
    const emitted2 = emitted.value.lock();
    try {
      if (text !== null) emitted2.unsynchronizedValue.insertBuf(Buf.of(source), text);
      else emitted2.unsynchronizedValue.removeEntryBuf(source);
      return;
    } finally {
      emitted2.drop();
    }
  };
  let hasConfiguration = tsconfig !== null;
  if (!hasConfiguration) {
    hasConfiguration = paths2.all().some(x => {
      const path = pinned(GenericPath.resolve([cwd, x.bytes()]));
      return tsconfigOfPackage(fromNative(path.asSlice()).bytes()) !== null;
    });
  }
  const libs: Lasting<Bytes[]> = hasConfiguration ? [] : CHECK_AND_EMIT_DECLARATIONS_TABLE;
  const vec = pinned(new Vec<Bytes>());
  vec.add(CHECK_AND_EMIT_DECLARATI_DECLARATION_ETC);
  vec.add(libs);
  const commandLine = pinned(parseCommandLine(vec.all(), cwd));
  const base = checkCommandRequest(cwd, tsconfig, paths, commandLine.compilerOptions.all(), 0, null);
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
        /* afterFileOnlyForCheckedFiles */ true,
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
      /* afterFile */ emit,
    ),
  );
  const provided2 = pinned(withPages(cwd, provided));
  const report = pinned(checkProvidedThen_SemaDriverReportFn(request, provided2, (report: Pinned<Report>): Pinned<Report> => report));
  addToLog(report, log);
  if (!report.isOk()) return false;
  const made = emitted.value.lock();
  let emitted2: Pinned<BTreeMap<Pinned<Buf>, Pinned<Buf>>>;
  try {
    const old = pinned(made.unsynchronizedValue.moved());
    made.unsynchronizedValue.become(BTreeMap.default<Pinned<Buf>, Pinned<Buf>>());
    emitted2 = old;
  } finally {
    made.drop();
  }
  const moduleTypes2 = pinned(notedModuleTypesTake(moduleTypes));
  for (const item of moduleTypes2.all()) {
    const place = placeOf_VecU8U8s(emitted2.keys.all(), item.path);
    const result = place instanceof ThrownUsizeAndUsize ? null : place;
    if (result !== null) {
      const text = emitted2.values.room[result[0]].room[result[1]];
      item.emittedDeclarations = kept(text.bytes());
    }
  }
  const made2 = MODULE_TYPES.lock();
  try {
    made2.unsynchronizedValue.become(moduleTypes2);
  } finally {
    made2.drop();
  }
  const bufs = emitted2.keys.all();
  const all = pinned(new Vec<Pinned<Buf>>());
  for (const part of bufs) {
    for (const item of part.all()) all.push(item);
  }
  reversePart(all.room, 0, all.length);
  const bufs2 = emitted2.values.all();
  const all2 = pinned(new Vec<Pinned<Buf>>());
  for (const part of bufs2) {
    for (const item of part.all()) all2.push(item);
  }
  reversePart(all2.room, 0, all2.length);
  const iterator: Pinned<IntoIter<Pinned<Buf>, Pinned<Buf>>> = new IntoIter<Pinned<Buf>, Pinned<Buf>>(all.moved(), all2.moved());
  const vec2 = pinned(new Vec<DeclarationFile>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    vec2.push(new DeclarationFile(bundlerPath(next[0].bytes()), next[1]));
  }
  const made3 = EMITTED_FILES.lock();
  try {
    made3.unsynchronizedValue.become(vec2);
  } finally {
    made3.drop();
  }
  return true;
}

export function bundlerPath(path: Bytes): Buf {
  const path2 = pinned(Buf.of(toNative(path)));
  toNativeInPlace(path2.bytes());
  return path2.moved();
}

function addToLog(report: Pinned<Report>, log: Log): void {
  for (const diagnostic of report.diagnostics.all()) {
    const category = diagnostic.category;
    let kind: Kind0;
    switch (category) {
      case Category.Error:
        kind = Kind0.Err;
        break;
      case Category.Warning:
        kind = Kind0.Warn;
        break;
      default:
        continue;
    }
    if ((kind as Kind0) === Kind0.Err) log.errors = (log.errors + 1) >>> 0;
    else log.warnings = (log.warnings + 1) >>> 0;
    const data = logDataOf(diagnostic);
    const metadata = metadataOf(diagnostic);
    const diagnostics = diagnostic.related.all();
    const vec = pinned(new Vec<Data>());
    vec.reserve(diagnostics.length);
    for (const diagnostic of diagnostics) vec.push(logDataOf(diagnostic));
    const notes = vec.all();
    log.addMsg(new Msg(kind, data, metadata, notes, /* redactSensitiveInformation */ false));
  }
  for (const file of report.incomplete.all()) {
    const path = toNative(file.path.bytes());
    log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, asUtf8(file.message(path).bytes()));
  }
}
