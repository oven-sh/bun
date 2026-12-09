"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripSuffixBytes } from "../../../rust/buf.ts";
import { type Bytes, endsWith, endsWithText, isSame, startsWith } from "../../../rust/bytes.ts";
import { Vec, mappedList, partitionPoint, pinned } from "../../../rust/vec.ts";
import { ch, int, letters } from "dough";
import { containsChar, immutableLastIndexOfChar, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { u32Cmp } from "../../common/answers.ts";
import type { SemaAtom } from "../../sema/atom.ts";
import { fromArgument } from "../../sema/driver/host.ts";
import { exprIdSome } from "../../sema/hir.ts";
import { type ImportSite, ImportSiteKindTag, ImportSpecifierKind, importSiteKindCall } from "../../sema/import-sites.ts";
import { type FileInInArena, type NodeData, NodeDataKind } from "../../sema/node.ts";
import type { FileId, Files } from "../../sema/program.ts";
import { byteRangeOfNode } from "../../sema/program/code-file.ts";
import { filesAnalysis } from "../../sema/program/code-graph.ts";
import { parentDirectory } from "../../sema/resolve.ts";
import type { FinishedFile } from "../../sema/resolve/code-host.ts";
import { sharedSortUnstable, sharedSortUnstable_U8sAndFileId } from "../../sema/util.ts";
import type { OfBuf } from "../../common/manuals.ts";
import type { HashSet } from "../../model/std/collections/hash/set.ts";

const WRITTEN_FOR_TABLE: Lasting<Bytes[]> = [letters(".ts"), letters(".tsx"), letters(".jsx")];

function nodeOfSite(hir: Pinned<FileInInArena>, site: ImportSite): NodeData {
  const expression = exprIdSome(site.specifierNode) ?? importSiteKindCall(site.kind);
  const kind = site.kind;
  if (expression !== null) return { kind: NodeDataKind.Expr, value: expression };
  if (expression === null && kind.kind === ImportSiteKindTag.Import) {
    const import_ = kind.value;
    return { kind: NodeDataKind.Stmt, value: hir.imports[import_].stmt };
  }
  if (expression === null && kind.kind === ImportSiteKindTag.ExportFrom) {
    const export_ = kind.value;
    return { kind: NodeDataKind.Stmt, value: hir.exports[export_].stmt };
  }
  if (expression === null && kind.kind === ImportSiteKindTag.ExportStar) {
    const statement = kind.value;
    return { kind: NodeDataKind.Stmt, value: statement };
  }
  if (expression === null && kind.kind === ImportSiteKindTag.ImportEquals) {
    const import_ = kind.value;
    const list = hir.importEquals;
    return { kind: NodeDataKind.Stmt, value: (list !== null ? list.all() : [])[import_].stmt };
  }
  return { kind: NodeDataKind.None };
}

export function namesFileWithQuery(request: Pinned<FinishedFile>): Pinned<FilesNamedWithQueries> {
  const { hir, analysis, atoms } = request;
  const hasQuery = (text: SemaAtom): boolean => containsChar(atoms.bytes(text), ch("?"));
  const found = FilesNamedWithQueries.default();
  for (const site of analysis.importSites) {
    const exprId = importSiteKindCall(site.kind);
    if (exprId !== null && analysis.decisions.isDeadExpr(exprId)) continue;
    for (const name of analysis.alternativesOf(site.specifier)) {
      let textWithPath: SemaAtom | null;
      switch (name.kind) {
        case ImportSpecifierKind.Constant: {
          const text = name.value;
          if (hasQuery(text)) {
            textWithPath = text;
            break;
          }
          continue;
        }
        case ImportSpecifierKind.Pattern: {
          const prefix = name.prefix;
          if (hasQuery(prefix)) {
            textWithPath = prefix;
            break;
          }
          if (hasQuery(name.suffix)) {
            textWithPath = null;
            break;
          }
          continue;
        }
        default:
          continue;
      }
      const at = byteRangeOfNode(hir, nodeOfSite(hir, site))[0];
      if (textWithPath !== null) {
        found.spelled.push([textWithPath, at]);
      } else {
        const unspelledAt = found.unspelledAt;
        found.unspelledAt = unspelledAt !== null ? Math.min(unspelledAt, at) : at;
      }
    }
  }
  return found;
}

class FilesNamedWithQueries implements Value {
  constructor(
    readonly spelled: Inline<Pinned<Vec<[SemaAtom, u32]>>>,
    public unspelledAt: u32 | null,
  ) {}

  static default(): Pinned<FilesNamedWithQueries> {
    return new FilesNamedWithQueries(new Vec<[u32, u32]>(), null);
  }
}

function splitWholePathFromQuery(files: Files, importer: FileId, text: SemaAtom): [Pinned<Buf>, Bytes] | null {
  const filesText = files.atoms.bytes(text);
  const index = indexOfCharUsize(filesText, ch("?"));
  if (index === null) return null;
  const path = filesText.subarray(0, index);
  const query = filesText.subarray(index);
  if (!(
    (path.length >= 1 && path[0] === ch("/")) ||
    (path.length >= 2 && path[0] === ch(".") && path[1] === ch("/")) ||
    (path.length >= 3 && path[0] === ch(".") && path[1] === ch(".") && path[2] === ch("/"))
  ))
    return null;
  const folder = parentDirectory(files.module(importer).path.pretty);
  return [fromArgument(folder, path), query];
}

export function addPathsWithQuery(files: Files, importer: FileId, text: SemaAtom, paths: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>): void {
  const parts: [Pinned<Buf>, Bytes] | null = splitWholePathFromQuery(files, importer, text);
  if (parts === null) return;
  const whole = parts[0];
  const query = parts[1];
  const file = findFileInFrontOfQuery(files, importer, text);
  if (file !== null) paths.insert(concat(files.module(file).path.pretty, query));
  paths.insert(concat(whole.bytes(), query));
}

export function findFileInFrontOfQuery(files: Files, importer: FileId, text: SemaAtom): FileId | null {
  const parts: [Pinned<Buf>, Bytes] | null = splitWholePathFromQuery(files, importer, text);
  if (parts === null) return null;
  const whole = parts[0];
  const withEnd = (stem: Bytes, end: Bytes): FileId | null => files.byPath.get(concat(stem, end).bytes());
  const file = files.byPath.get(whole.bytes());
  if (file !== null) return file;
  const all: Lasting<[Bytes, Lasting<Bytes[]>][]> = [WRITTEN_FOR[0], WRITTEN_FOR[1], WRITTEN_FOR[2], WRITTEN_FOR[3]];
  for (const item of all) {
    const written = item[0];
    const ends = item[1];
    const stem = stripSuffixBytes(whole.bytes(), written);
    if (stem !== null) {
      let found: u32 | null = null;
      for (const end of ends) {
        const fileId = withEnd(stem, end);
        if (fileId !== null) {
          found = fileId;
          break;
        }
      }
      const asFile = found;
      return asFile;
    }
  }
  let found: u32 | null = null;
  for (const item of ENDS) {
    const end = withEnd(whole.bytes(), item);
    if (end !== null) {
      found = end;
      break;
    }
  }
  const asFile = found;
  if (asFile !== null) {
    return asFile;
  }
  const index = pinned(concat(whole.bytes(), letters("/index")));
  let found2: u32 | null = null;
  for (const item of ENDS) {
    const end = withEnd(index.bytes(), item);
    if (end !== null) {
      found2 = end;
      break;
    }
  }
  return found2;
}

const WRITTEN_FOR: [[Bytes, Lasting<Bytes[]>], [Bytes, Lasting<Bytes[]>], [Bytes, Lasting<Bytes[]>], [Bytes, Lasting<Bytes[]>]] = [
  [letters(".js"), WRITTEN_FOR_TABLE],
  [letters(".jsx"), [letters(".tsx")]],
  [letters(".mjs"), [letters(".mts")]],
  [letters(".cjs"), [letters(".cts")]],
];

const ENDS: Lasting<Bytes[]> = [
  letters(".ts"),
  letters(".tsx"),
  letters(".mts"),
  letters(".cts"),
  letters(".js"),
  letters(".jsx"),
  letters(".mjs"),
  letters(".cjs"),
];

function changedPathsCmp(self: ChangedPaths, other: ChangedPaths): int {
  "use inline";
  const cmp = orderOfBytes(self.start.bytes(), other.start.bytes());
  if (cmp === 0) return orderOfBytes(self.end.bytes(), other.end.bytes());
  return cmp;
}

class ChangedPaths implements Value {
  constructor(
    readonly start: Pinned<Buf>,
    readonly end: Pinned<Buf>,
  ) {}

  equals(changedPaths: ChangedPaths): boolean {
    return isSame(this.start.bytes(), changedPaths.start.bytes()) && isSame(this.end.bytes(), changedPaths.end.bytes());
  }
}

function endWithSlash(path: Pinned<Buf>): void {
  "use inline";
  if (!endsWithText(path.bytes(), "/")) path.push(ch("/"));
}

export function writeWholeStart(folder: Bytes, start: Bytes): Buf {
  const slash = immutableLastIndexOfChar(start, ch("/"));
  let head: Bytes;
  let name: Bytes;
  if (slash !== null) {
    head = start.subarray(0, Math.max(slash, 1));
    name = start.subarray(slash + 1);
  } else {
    head = letters(".");
    name = start;
  }
  const whole = pinned(fromArgument(folder, head));
  endWithSlash(whole);
  whole.add(name);
  return whole.moved();
}

function findFilesAt(files: Files, whole: Lasting<Pinned<Buf>[]>, inPart: Pinned<Vec<ChangedPaths>>): Vec<FileId> {
  const atPaths = pinned(new Vec<u32>());
  for (const item of whole) {
    const fileId = files.byPath.get(item.bytes());
    if (fileId === null) continue;
    atPaths.push(fileId);
  }
  if (atPaths.length === 0 && inPart.length === 0) return new Vec<u32>();
  sharedSortUnstable(inPart.all(), changedPathsCmp);
  inPart.dedup((x, y) => x.equals(y));
  const compiledFiles = files.codeGraph.compiledFiles;
  const names = mappedList<u32, [Bytes, u32]>(compiledFiles, item => [files.module(item).path.pretty, item]);
  sharedSortUnstable_U8sAndFileId(names.all());
  const found = pinned(new Vec<u32>());
  for (const file of atPaths.all()) {
    const path = files.module(file).path.pretty;
    const first = partitionPoint(names.room, 0, names.length, ([name]) => {
      return orderOfBytes(name, path) < 0;
    });
    for (let i = first; i < names.length; i++) {
      const namesName = names.room[i];
      const name = namesName[0];
      if (!isSame(name, path)) break;
      found.push(namesName[1]);
    }
  }
  for (const paths of inPart.all()) {
    const start = paths.start.bytes();
    const end = paths.end.bytes();
    const first = partitionPoint(names.room, 0, names.length, ([name]) => {
      return orderOfBytes(name, start) < 0;
    });
    for (let i = first; i < names.length; i++) {
      const namesName = names.room[i];
      const name = namesName[0];
      if (!startsWith(name, start)) break;
      const namesNameName = namesName[0];
      if (!(namesNameName.length >= start.length + end.length && endsWith(namesNameName, end))) continue;
      found.push(namesName[1]);
    }
  }
  return found.moved();
}

export class ChangedOnDisk implements Value {
  constructor(
    readonly wholePaths: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly pathsInPart: Inline<Pinned<Vec<ChangedPaths>>>,
  ) {}

  static default(): Pinned<ChangedOnDisk> {
    "use inline";
    return new ChangedOnDisk(new Vec<Pinned<Buf>>(), new Vec<ChangedPaths>());
  }

  lookAtChangedPaths(this: Pinned<ChangedOnDisk>, files: Files, workingDirectory: Bytes, file: FileId): void {
    const analysis = filesAnalysis(files, file);
    const textOf2 = (atom: SemaAtom): Bytes => files.atoms.bytes(atom);
    for (const changed of analysis.pathsOfChangedFiles) {
      if (analysis.decisions.isDeadExpr(changed.operand)) continue;
      const startsAtOwnFolder = analysis.isPathFromOwnDirectory(changed.operand) || analysis.findResolvedForm(changed.operand) !== null;
      const folder = startsAtOwnFolder ? parentDirectory(files.module(file).path.pretty) : workingDirectory;
      for (const alternative of analysis.alternativesOf(changed.path)) {
        switch (alternative.kind) {
          case ImportSpecifierKind.Constant: {
            const path = alternative.value;
            if (textOf2(path).length === 0) continue;
            const whole = pinned(fromArgument(folder, textOf2(path)));
            if (changed.reachesBelow) {
              const start = pinned(whole.clone());
              endWithSlash(start);
              const end = pinned(new Buf());
              this.pathsInPart.push(new ChangedPaths(start, end));
            }
            this.wholePaths.push(whole);
            break;
          }
          case ImportSpecifierKind.Pattern: {
            const { prefix, suffix } = alternative;
            const start = pinned(writeWholeStart(folder, textOf2(prefix)));
            const end = changed.reachesBelow ? pinned(new Buf()) : pinned(Buf.of(textOf2(suffix)));
            this.pathsInPart.push(new ChangedPaths(start, end));
            break;
          }
          case ImportSpecifierKind.OneOf:
          case ImportSpecifierKind.Unknown:
            break;
        }
      }
    }
  }

  findFiles(this: Pinned<ChangedOnDisk>, files: Files): Vec<FileId> {
    const found = pinned(findFilesAt(files, this.wholePaths.all(), this.pathsInPart));
    sharedSortUnstable<FileId>(found.all(), u32Cmp);
    found.dedup((x, y) => x === y);
    return found.moved();
  }
}
