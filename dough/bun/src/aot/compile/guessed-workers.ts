"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, filled, pinned, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { letters } from "dough";
import { DiagnosticsDiagnostic, type ProgramView, Span, SpanLocator, newDriverDiagnostic } from "../diagnostics.ts";
import { describeFirstFoldError, moduleName } from "../diagnostics/front-end.ts";
import { CodesCode, codeMessage } from "../diagnostic-codes.ts";
import { type FoundEntryPoint, LeftOutBecause, type NameLeftOut } from "../load/contents/entry-points.ts";
import { computeDisplayPath } from "../load/module-paths.ts";
import { parsedSource } from "../load/sources.ts";
import { type ModuleFailure, ModuleFailureKindTag } from "../modules/failures.ts";
import { u32Cmp } from "../../common/answers.ts";
import { BTreeMap, type Iter, mapAfter } from "../../model/alloc/collections/btree/map.ts";
import { toNative } from "../../sema/driver/host.ts";
import type { ExprId } from "../../sema/hir.ts";
import { Category } from "../../sema/messages.ts";
import { NodeDataKind } from "../../sema/node.ts";
import { type FileId, type Files, fileIdCmp } from "../../sema/program.ts";
import { type CodeAnswer, CodeAnswerKind, ComputedTargetsKind, filesCompiled, filesFileName } from "../../sema/program/code-graph.ts";

const THE_BUILD_DOESN: Bytes = letters(". The build doesn't compile files outside the root directory that the program only names: ");

export function findGuessedFiles(
  files: Files,
  writtenEntryPointCount: usize,
  foundEntryPoints: Lasting<Pinned<FoundEntryPoint>[]>,
): Vec<FileId> {
  const isGuess = (place: usize): boolean => {
    const found: usize | null = place >= writtenEntryPointCount ? place - writtenEntryPointCount : null;
    const foundEntryPoint = found !== null ? (found < foundEntryPoints.length ? foundEntryPoints[found] : null) : null;
    return foundEntryPoint !== null && foundEntryPoint.isGuess;
  };
  const all = files.codeGraph.entryPoints;
  const yes = pinned(new Vec<[usize, u32]>());
  const no = pinned(new Vec<[usize, u32]>());
  for (let item = 0; item < all.length; item++) {
    const allItem = all[item];
    if (isGuess(item)) yes.push([item, allItem]);
    else no.push([item, allItem]);
  }
  if (yes.length === 0) return new Vec<u32>();
  const reachedFrom = (entryPoints: Pinned<Vec<[usize, FileId]>>): Pinned<Vec<boolean>> => {
    const isReached = pinned(vecOf(filled(files.modules.length, false)));
    const all = entryPoints.all();
    const left = pinned(new Vec<u32>());
    left.reserve(all.length);
    for (const item of all) left.push(item[1]);
    while (left.length > 0) {
      const file = left.pop();
      const old = isReached.room[file];
      isReached.room[file] = true;
      if (old) continue;
      const compiledModule = filesCompiled(files, file);
      const answers: Lasting<CodeAnswer[]> = compiledModule !== null ? compiledModule.codeAnswers : [];
      const compiled2 = filesCompiled(files, file);
      const implied: Lasting<CodeAnswer[]> = compiled2 !== null ? compiled2.impliedAnswers : [];
      for (const answer of answers) {
        if (answer.kind === CodeAnswerKind.File) {
          const target = answer.value;
          left.push(target);
        } else if (answer.kind === CodeAnswerKind.Computed && answer.value.kind === ComputedTargetsKind.Modules) {
          const files = answer.value.files;
          left.add(files);
        }
      }
      for (const answer of implied) {
        if (answer.kind === CodeAnswerKind.File) {
          const target = answer.value;
          left.push(target);
        } else if (answer.kind === CodeAnswerKind.Computed && answer.value.kind === ComputedTargetsKind.Modules) {
          const files = answer.value.files;
          left.add(files);
        }
      }
    }
    return isReached;
  };
  const ofGuesses = reachedFrom(yes);
  const ofProgram = reachedFrom(no);
  const alone = pinned(vecOf(files.codeGraph.compiledFiles.slice()));
  alone.retain(file => ofGuesses.room[file] && !ofProgram.room[file]);
  sortPart(alone.room, 0, alone.length, (x, y) => fileIdCmp(x, y));
  return alone.moved();
}

function findFileNamed(files: Files, name: Bytes): FileId | null {
  return files.codeGraph.compiledFiles.find(item => isSame(filesFileName(files, item), name)) ?? null;
}

function describePlace(view: ProgramView, projectRoot: Bytes, file: FileId, at: ExprId): Buf {
  const files = view.files();
  const span = Span.ofNode(files.hir(file), file, { kind: NodeDataKind.Expr, value: at });
  const unplaced = newDriverDiagnostic(0, Category.Message, new Buf(), []);
  const placed = SpanLocator.new(view).locate(span, unplaced);
  const path = computeDisplayPath(projectRoot, toNative(filesFileName(files, file)));
  return concat(path, bytesOf(`:${placed.line}:${placed.column}`));
}

export function describeExcludedNames(view: ProgramView, projectRoot: Bytes, names: Lasting<Pinned<NameLeftOut>[]>): Buf {
  const reasons: [[LeftOutBecause, Bytes, Bytes], [LeftOutBecause, Bytes, Bytes]] = [
    [LeftOutBecause.LiesOutsideRoot, THE_BUILD_DOESN, letters(". If a Worker starts from one, add it as an entry point")],
    [LeftOutBecause.KeptOutByPlugin, letters(". A plugin keeps out files that the program names: "), NOTHING],
  ];
  const said = pinned(new Buf());
  const all: Lasting<[LeftOutBecause, Bytes, Bytes][]> = [reasons[0], reasons[1]];
  for (const [because, begin2, end] of all) {
    const listed = pinned(new Vec<Pinned<Buf>>());
    for (const name of names) {
      if (!(name.because === because && findFileNamed(view.files(), name.leadsTo.bytes()) === null)) continue;
      const f = (name: Pinned<NameLeftOut>): Pinned<Buf> | null => {
        const file = findFileNamed(view.files(), name.writtenIn.bytes());
        if (file === null) return null;
        const place = pinned(describePlace(view, projectRoot, file, name.writtenAt));
        const leadsTo = computeDisplayPath(projectRoot, toNative(name.leadsTo.bytes()));
        return concat(leadsTo, letters(' (named "'), name.name.bytes(), letters('" at '), place.bytes(), letters(")"));
      };
      const buf = f(name);
      if (buf === null) continue;
      listed.push(buf);
    }
    if (listed.length !== 0) {
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const item of listed.all()) {
        if (!isFirst) buf.addShort(0x202cn, 2);
        isFirst = false;
        buf.add(item.bytes());
      }
      said.add(concat(begin2, buf.bytes(), end).bytes());
    }
  }
  return said.moved();
}

export function findGuessedNames(
  files: Files,
  writtenEntryPointCount: usize,
  foundEntryPoints: Lasting<Pinned<FoundEntryPoint>[]>,
  filesOfGuesses: Lasting<FileId[]>,
): Pinned<BTreeMap<FileId, Pinned<Vec<[FileId, ExprId]>>>> {
  const all = files.codeGraph.entryPoints;
  const count = Math.min(all.length - writtenEntryPointCount, foundEntryPoints.length);
  const names = pinned(
    new BTreeMap<FileId, Pinned<Vec<[FileId, ExprId]>>>(new Vec<Pinned<Vec<u32>>>(), new Vec<Pinned<Vec<Pinned<Vec<[u32, u32]>>>>>(), 0),
  );
  for (let i = 0; i < count; i++) {
    const file = all[writtenEntryPointCount + i];
    const found = foundEntryPoints[i];
    if (!found.isGuess || searchBy(filesOfGuesses, x => fileIdCmp(x, file)) instanceof ThrownUsize) continue;
    const first = found.startedAt;
    let first2: [FileId, u32] | null;
    if (first !== null) {
      const f = ([name, at]: [Pinned<Buf>, u32]): [FileId, u32] | null => {
        const fileNamed = findFileNamed(files, name.bytes());
        if (fileNamed === null) return null;
        return [fileNamed, at];
      };
      first2 = f(first);
    } else {
      first2 = null;
    }
    const foundAll = found.starts.all();
    const all2: Lasting<[u32, u32][]> = first2 !== null ? [first2] : [];
    const places = pinned(new Vec<[u32, u32]>());
    for (const item of foundAll) places.push([item[0], item[1]]);
    for (const item of all2) places.push([item[0], item[1]]);
    sortPart(places.room, 0, places.length, (x, y) => {
      const x2 = x[1];
      const x3 = y[1];
      return fileIdCmp(x[0], y[0]) || orderOf(x2, x3);
    });
    places.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
    if (places.length !== 0) names.insert(file, places, u32Cmp);
  }
  return names;
}

export function describeSilentFailure(view: ProgramView, failure: Pinned<ModuleFailure>): Pinned<Buf> | null {
  const files = view.files();
  const kind = failure.kind;
  if (kind.kind === ModuleFailureKindTag.ExportMayBeAbsent) {
    const { exporter, name } = kind;
    const arguments_ = moduleName(view, exporter);
    const filesArguments = files.atoms.bytes(name);
    return codeMessage(CodesCode.ExportNotFound, [arguments_, filesArguments]);
  }
  if (kind.kind === ModuleFailureKindTag.NotAProgram && kind.isSilent) {
    const source = parsedSource(files, failure.importer);
    const reason2 = source !== null ? (source.parseFailure !== null ? source.parseFailure.bytes() : null) : null;
    const reason: Pinned<Buf> | null = reason2 !== null ? Buf.of(reason2) : null;
    return reason ?? describeFirstFoldError(view, failure.importer);
  }
  return null;
}

export function refuseGuessedFile(view: ProgramView, projectRoot: Bytes, file: FileId, reason: Bytes): Pinned<DiagnosticsDiagnostic> {
  const path = computeDisplayPath(projectRoot, toNative(filesFileName(view.files(), file)));
  return DiagnosticsDiagnostic.new(CodesCode.WorkerFileIsRefused, null, [path, reason]);
}

export function describeGuessedFiles(
  view: ProgramView,
  projectRoot: Bytes,
  names: Pinned<BTreeMap<FileId, Pinned<Vec<[FileId, ExprId]>>>>,
  listsPlaces: boolean,
): Vec<Pinned<DiagnosticsDiagnostic>> {
  const files = view.files();
  const displayPath = (file: FileId): Bytes => computeDisplayPath(projectRoot, toNative(filesFileName(files, file)));
  if (listsPlaces) {
    const iterator: Pinned<Iter<FileId, Pinned<Vec<[FileId, ExprId]>>>> = names.iter();
    const all = pinned(new Vec<Pinned<DiagnosticsDiagnostic>>());
    for (;;) {
      const x = iterator.range.from[0];
      const iteratorX = iterator.range.to[0];
      const x2 = iterator.range.from[1];
      const x3 = iterator.range.to[1];
      if (!((orderOf(x, iteratorX) || orderOf(x2, x3)) < 0)) break;
      const [part, at] = iterator.range.from;
      iterator.range.from = mapAfter(iterator.range.keys, iterator.range.from);
      const fileIds: [FileId, Pinned<Vec<[FileId, ExprId]>>] | null = [
        iterator.range.keys[part].room[at],
        iterator.range.values[part].room[at],
      ];
      if (fileIds === null) break;
      const [file, places] = fileIds;
      const name = displayPath(file);
      for (const place of places.all()) {
        const writtenIn = place[0];
        const span = Span.ofNode(files.hir(writtenIn), writtenIn, { kind: NodeDataKind.Expr, value: place[1] });
        all.push(DiagnosticsDiagnostic.new(CodesCode.WorkerFileFoundByName, span, [name]));
      }
    }
    return all.moved();
  }
  const iterator: Pinned<Iter<FileId, Pinned<Vec<[FileId, ExprId]>>>> = names.iter();
  const listed = pinned(new Vec<Pinned<Buf>>());
  for (;;) {
    const x = iterator.range.from[0];
    const iteratorX = iterator.range.to[0];
    const x2 = iterator.range.from[1];
    const x3 = iterator.range.to[1];
    if (!((orderOf(x, iteratorX) || orderOf(x2, x3)) < 0)) break;
    const [part, at] = iterator.range.from;
    iterator.range.from = mapAfter(iterator.range.keys, iterator.range.from);
    const fileIds: [FileId, Pinned<Vec<[FileId, ExprId]>>] | null = [
      iterator.range.keys[part].room[at],
      iterator.range.values[part].room[at],
    ];
    if (fileIds === null) break;
    const fileIdsX = fileIds[1].room[0];
    const writtenIn = fileIdsX[0];
    const place = pinned(describePlace(view, projectRoot, writtenIn, fileIdsX[1]));
    listed.push(concat(displayPath(fileIds[0]), letters(" (named at "), place.bytes(), letters(")")));
  }
  sortPart(listed.room, 0, listed.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
  if (listed.length === 0) return new Vec<Pinned<DiagnosticsDiagnostic>>();
  const listed2 = pinned(new Buf());
  let isFirst = true;
  for (const item of listed.all()) {
    if (!isFirst) listed2.addShort(0x202cn, 2);
    isFirst = false;
    listed2.add(item.bytes());
  }
  return vecOf<Pinned<DiagnosticsDiagnostic>>([DiagnosticsDiagnostic.new(CodesCode.WorkerFilesFoundByName, null, [listed2.bytes()])]);
}
