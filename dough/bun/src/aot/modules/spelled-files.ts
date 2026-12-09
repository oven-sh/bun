"use on demand";
"use among threads";
import { stripPrefix, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, endsWithText, isText, startsWithText } from "../../../rust/bytes.ts";
import { Vec, pinned, sortPart } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { forEachMut } from "../ir/parallel.ts";
import { SourceKindTag, parsedSource } from "../load/sources.ts";
import type { BindInput } from "./index.ts";
import type { ModuleSet } from "./module-set.ts";
import { immutableLastIndexOfChar, split } from "../../bun-core/string/immutable.ts";
import { OfBytes4 } from "../../common/manuals.ts";
import "../../model/rustc-hash.ts";
import { EntryKind, HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import type { SemaAtom } from "../../sema/atom.ts";
import { BindingTag, CommonJsVariable, equalsBinding } from "../../sema/bind/runtime.ts";
import { ConstantKind, DecisionKind } from "../../sema/fold.ts";
import { type ExprId, ExprKindTag, OfExprId } from "../../sema/hir.ts";
import { ImportSiteKindTag, ImportSpecifierKind } from "../../sema/import-sites.ts";
import { type FileId, type Files, fileIdCmp } from "../../sema/program.ts";
import { CodeAnswerKind, filesAnalysis, filesCompiled } from "../../sema/program/code-graph.ts";
import { join } from "../../sema/resolve.ts";

function withoutExtension(path: Bytes): Bytes {
  const lastIndex = immutableLastIndexOfChar(path, ch("/"));
  const name = lastIndex !== null ? lastIndex + 1 : 0;
  const dot = immutableLastIndexOfChar(path.subarray(name), ch("."));
  if (dot !== null && dot > 0) return path.subarray(0, name + dot);
  return path;
}

export function directoryOf(path: Bytes): Bytes {
  "use inline";
  return path.subarray(0, immutableLastIndexOfChar(path, ch("/")) ?? 0);
}

export class TextThatSpellsFile implements Value {
  constructor(
    readonly writtenIn: FileId,
    readonly text: ExprId,
    readonly spelled: FileId,
  ) {}
}

function indexBySpelling(files: Files, isCode: (a: FileId) => boolean): Pinned<HashMap<Bytes, Pinned<Vec<FileId>>, typeof OfBytes4>> {
  const filesBySpelling = pinned(HashMap.default2<Bytes, Pinned<Vec<FileId>>, typeof OfBytes4>(OfBytes4));
  for (const file of files.codeGraph.compiledFiles) {
    if (!isCode(file)) continue;
    const spelling = withoutExtension(files.module(file).path.pretty);
    const entry = filesBySpelling.entry(spelling);
    const fileIds = entry.kind === EntryKind.Occupied ? entry.value.rows.values.room[entry.value.at] : entry.value.insert(new Vec<u32>(64));
    fileIds.push(file);
    if (endsWithText(spelling, "/index")) {
      const folder = directoryOf(spelling);
      const fileIds = filesBySpelling.getOrInsertWith(folder, () => new Vec<u32>(64));
      fileIds.push(file);
    }
  }
  return filesBySpelling;
}

function loadsByUnknownName(files: Files, file: FileId, counts: (a: u32) => boolean): boolean {
  const source = parsedSource(files, file);
  if (source === null) return true;
  const names = source.contents.names;
  const all = names.unknownNamesAt.all();
  return (
    names.loadsByUnknownName ||
    all.some(x => counts(x)) ||
    names.filesMissingAtBuildAt.length !== 0 ||
    source.builtins.getLoadsUnknownModules()
  );
}

function requiresByUnknownName(files: Files, file: FileId): boolean {
  const sites = filesAnalysis(files, file).importSites;
  const isImport = (given: u32): boolean => {
    if (sites[given].kind.kind === ImportSiteKindTag.ImportCall) return true;
    return false;
  };
  const source = parsedSource(files, file);
  if (source === null) return false;
  const names = source.contents.names;
  return (
    source.builtins.getLoadsUnknownModules() ||
    !names.unknownNamesAt.all().every(x => isImport(x)) ||
    (names.loadsByUnknownName && names.unknownNamesAt.length === 0)
  );
}

export function findFilesThatUnknownNamesMayRequire(files: Files): Vec<FileId> {
  const all = files.codeGraph.compiledFiles;
  if (!all.some(x => requiresByUnknownName(files, x))) return new Vec<u32>();
  const filesBySpelling = indexBySpelling(files, given => true);
  const vec = pinned(new Vec<u32>());
  for (const part of all) {
    for (const item of findFilesSpelledBy(files, filesBySpelling, part).all()) vec.push(item.spelled);
  }
  return vec.moved();
}

function isHeldByNoPattern(files: Files, file: FileId, site: u32): boolean {
  const analysis = filesAnalysis(files, file);
  const specifier = analysis.importSites[site].specifier;
  return analysis.alternativesOf(specifier).some(x => x.kind === ImportSpecifierKind.OneOf || x.kind === ImportSpecifierKind.Unknown);
}

export function programLoadsByNameThatNoPatternHolds(input: Pinned<BindInput>): boolean {
  const files = input.files;
  const isCode = (given: FileId): boolean => input.sources.kind(given).kind === SourceKindTag.Program;
  const found = files.codeGraph.compiledFiles.some(item => {
    if (!isCode(item)) return false;
    return loadsByUnknownName(files, item, site => isHeldByNoPattern(files, item, site));
  });
  return found;
}

function findFilesSpelledBy(
  files: Files,
  filesBySpelling: Pinned<HashMap<Bytes, Pinned<Vec<FileId>>, typeof OfBytes4>>,
  file: FileId,
): Vec<TextThatSpellsFile> {
  const found = pinned(new Vec<TextThatSpellsFile>());
  const directory = directoryOf(files.module(file).path.pretty);
  const decisions = filesAnalysis(files, file).decisions;
  const bound = files.bound(file);
  const storesRequire = bound.runtime.unboundNameStores().some(([target]) => {
    return (
      equalsBinding(bound.binding(target), { kind: BindingTag.CommonJs, value: CommonJsVariable.Require }) && !decisions.isDeadExpr(target)
    );
  });
  const importSites = filesAnalysis(files, file).importSites;
  const set = pinned(HashSet.default2<ExprId, typeof OfExprId>(OfExprId));
  for (const value of importSites) {
    if (!(!storesRequire || value.kind.kind !== ImportSiteKindTag.Require)) continue;
    set.insert(value.specifierNode);
  }
  const exprs = files.hir(file).exprs;
  for (let index = 0; index < exprs.length; index++) {
    const expression = exprs[index];
    const kind = expression.kind;
    let text: SemaAtom;
    if (kind.kind === ExprKindTag.String) {
      text = kind.value;
    } else if (kind.kind === ExprKindTag.Call) {
      const decision = decisions.decision(index >>> 0);
      switch (decision.kind) {
        case DecisionKind.Constant:
          if (decision.value.kind === ConstantKind.String) {
            text = decision.value.value;
            break;
          }
          continue;
        case DecisionKind.Unknown:
        case DecisionKind.GlobalPath:
        case DecisionKind.Data:
        case DecisionKind.DeferredData:
          continue;
      }
    } else {
      continue;
    }
    if (decisions.isDeadExpr(index >>> 0)) continue;
    const filesText = files.atoms.bytes(text);
    const iterator = split(filesText, letters("/"));
    let holds: boolean = false;
    for (let part = iterator.iteratorNext(); part !== null; part = iterator.iteratorNext()) {
      if (!(part.length === 0 || (part.length === 1 && part[0] === ch(".")) || isText(part, ".."))) {
        holds = true;
        break;
      }
    }
    if (!(startsWithText(filesText, "./") || startsWithText(filesText, "../") || startsWithText(filesText, "/")) || !holds) continue;
    if (set.has(index >>> 0)) continue;
    const path = pinned(join(directory, stripPrefix(filesText, "/") ?? filesText));
    const path2 = stripSuffix(path.bytes(), "/") ?? path.bytes();
    const bytess: Lasting<Bytes[]> = [path2, withoutExtension(path2)];
    for (const spelling of bytess) {
      const filesBySpellingIsSame = filesBySpelling.lookUp(spelling);
      const all: Lasting<Pinned<Vec<u32>>[]> = filesBySpellingIsSame !== undefined ? [filesBySpellingIsSame] : [];
      for (const part of all) {
        for (const item of part.all()) found.push(new TextThatSpellsFile(file, index >>> 0, item));
      }
    }
  }
  const compiled = filesCompiled(files, file);
  if (compiled === null) return found.moved();
  const importSites2 = filesAnalysis(files, file).importSites;
  const codeAnswers = compiled.codeAnswers;
  const count = Math.min(importSites2.length, codeAnswers.length);
  for (let i = 0; i < count; i++) {
    const site = importSites2[i];
    const answer = codeAnswers[i];
    const kind = site.kind;
    if (kind.kind === ImportSiteKindTag.RequireResolve || kind.kind === ImportSiteKindTag.ImportMetaResolve) {
      const call = kind.value;
      if (answer.kind === CodeAnswerKind.File) {
        const resolved = answer.value;
        if (filesCompiled(files, resolved) !== null && !decisions.isDeadExpr(call))
          found.push(new TextThatSpellsFile(file, site.specifierNode, resolved));
      }
    }
  }
  return found.moved();
}

export function isEveryFileFoundByName(input: Pinned<BindInput>, modules: Pinned<ModuleSet>): boolean {
  "use inline";
  if (input.runsTests) return input.helpersOfTestsNameFiles;
  return (input.runsInPlace || input.filesAreNamedOutOfSight) && modules.runsCodeOutOfSight;
}

export function findTextsThatSpellFiles(input: Pinned<BindInput>, modules: Pinned<ModuleSet>): Pinned<Vec<TextThatSpellsFile>> | null {
  if (isEveryFileFoundByName(input, modules)) return null;
  return takeOrListTextsThatSpellFiles(input, modules);
}

export function takeOrListTextsThatSpellFiles(
  input: Pinned<BindInput>,
  modules: Pinned<ModuleSet>,
): Pinned<Vec<TextThatSpellsFile>> | null {
  "use inline";
  const listed = modules.textsListedAhead;
  if (listed !== undefined) return listed !== null ? listed.clone() : null;
  return listTextsThatSpellFiles(input);
}

export function listTextsThatSpellFiles(input: Pinned<BindInput>): Pinned<Vec<TextThatSpellsFile>> | null {
  const files = input.files;
  if (!files.codeGraph.compiledFiles.some(x => loadsByUnknownName(files, x, given => true))) return null;
  const isCode = (file: FileId): boolean => input.sources.kind(file).kind === SourceKindTag.Program;
  const filesBySpelling = indexBySpelling(files, isCode);
  const compiledFiles = files.codeGraph.compiledFiles;
  const found = pinned(new Vec<[u32, Pinned<Vec<TextThatSpellsFile>>]>());
  for (const compiledFile of compiledFiles) {
    if (!isCode(compiledFile)) continue;
    found.push([compiledFile, new Vec<TextThatSpellsFile>()]);
  }
  sortPart(found.room, 0, found.length, (x, y) => fileIdCmp(x[0], y[0]));
  forEachMut<[FileId, Pinned<Vec<TextThatSpellsFile>>]>(found.all(), input.inParallel, given => {
    const texts = given.value[1];
    texts.become(findFilesSpelledBy(files, filesBySpelling, given.value[0]));
  });
  const textThatSpellsFiles = found.all();
  const vec = pinned(new Vec<TextThatSpellsFile>());
  for (const part of textThatSpellsFiles) {
    for (const item of part[1].all()) vec.push(item);
  }
  return vec;
}
