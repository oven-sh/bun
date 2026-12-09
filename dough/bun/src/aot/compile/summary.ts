"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, endsWithText, isSame, isText } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { ThrownUsize, lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { Vec, pinned, searchBy } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import type { LoadedProject } from "../compile.ts";
import { EntryPointPaths, FolderPaths, FollowedName, followedNameCmp } from "./paths.ts";
import { encodeCodeForm, encodePrefixedForm, isCode, pathWithoutForm } from "../module-keys.ts";
import { collectFromEach } from "../ir/parallel.ts";
import type { NameOfLoad } from "../load/contents/entry-points.ts";
import { sourcePathOf } from "../load/contents/worker-entries.ts";
import { isHostPath } from "../load/index.ts";
import { EntryPointKind, type FileWithQuery, SourceKindTag, type Sources } from "../load/sources.ts";
import { SiteAnswerKind, type SpelledModule, candidatesSpelledModules } from "../modules/bindings.ts";
import { type FileRow, StoredSiteAnswerKind, moduleGraphFindRow, moduleGraphFindSiteAnswer, spelledIn } from "../modules/graph.ts";
import { type ModuleGraph, ModuleRefKind } from "../modules/plan.ts";
import { containsChar, immutableLastIndexOfChar, split } from "../../bun-core/string/immutable.ts";
import { isSep } from "../../paths/index.ts";
import { toNative } from "../../sema/driver/host.ts";
import { ExprKindTag } from "../../sema/hir.ts";
import {
  type ImportSiteKind,
  ImportSiteKindTag,
  ImportSpecifierKind,
  ResolvedFromKind,
  equalsImportSiteKind,
} from "../../sema/import-sites.ts";
import { isLoadFoundLate } from "../../sema/import-sites/call-sites.ts";
import { type FileId, type Files, fileIdCmp } from "../../sema/program.ts";
import { type CodeAnswer, CodeAnswerKind, filesAnalysis, filesCompiled } from "../../sema/program/code-graph.ts";
import { sharedSortUnstable, sharedSortUnstable_U8sAndU8s } from "../../sema/util.ts";
import { OfFileId, parsedSource } from "../../ahead.ts";
import type { Loader } from "../../ast/loader.ts";
import { HostLoaderKindTag, hostLoaderKind, loaderByPath, toHostLoader } from "../load/loaders.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { IS_DATA_THAT_ONLY_AN_ATTRIBUTE_ASKS_FOR_TABLE } from "../load/module-paths.ts";
import { findTypeAttribute } from "../modules/requests.ts";

export function collectEntryPointPaths(project: Pinned<LoadedProject>, leftOut: Lasting<FileId[]>): Vec<Pinned<EntryPointPaths>> {
  const files = project.loaded.files;
  const sources = project.sources;
  const all = sources.getEntryPoints();
  const vec = pinned(new Vec<Pinned<EntryPointPaths>>());
  for (const item of all) {
    const kind = item.kind;
    if (!(
      (kind === EntryPointKind.Main || kind === EntryPointKind.Additional || kind === EntryPointKind.LoadedByTestRunner) &&
      searchBy(leftOut, x => fileIdCmp(x, item.file)) instanceof ThrownUsize
    ))
      continue;
    const publicPath = pinned(Buf.of(sources.publicPath(item.file)));
    const fileName = files.module(item.file).path.pretty;
    const sourcePath = isHostPath(fileName) ? pinned(publicPath.clone()) : pinned(sourcePathOf(fileName));
    vec.push(new EntryPointPaths(publicPath.moved(), sourcePath.moved()));
  }
  return vec.moved();
}

function folderOf(path: Bytes): Bytes {
  const end = lastPositionFrom(0, path.length, i => isSep(path[i]));
  return path.subarray(0, end ?? 0);
}

export function collectProgramFilePaths(files: Files, sources: Pinned<Sources>): Vec<[FileId, Pinned<EntryPointPaths>]> {
  const all = files.codeGraph.compiledFiles;
  const vec = pinned(new Vec<[u32, Pinned<EntryPointPaths>]>());
  for (const item of all) {
    const kind = sources.kind(item);
    if (!(kind.kind === SourceKindTag.Program || kind.kind === SourceKindTag.Data)) continue;
    if (!!isHostPath(files.module(item).path.pretty)) continue;
    const paths = pinned(new EntryPointPaths(Buf.of(sources.publicPath(item)), sourcePathOf(files.module(item).path.pretty)));
    vec.push([item, paths]);
  }
  return vec.moved();
}

function listFolders(pathOfFile: Bytes): Vec<Bytes> {
  const folders = pinned(new Vec<Bytes>());
  const iterator = split(pathOfFile, letters("/"));
  for (let part = iterator.iteratorNext(); part !== null; part = iterator.iteratorNext()) {
    if (part.length === 0 && folders.length === 0) {
      folders.push(part);
    } else if (!(part.length === 0 || (part.length === 1 && part[0] === ch(".")))) {
      if (isText(part, "..") && folders.length > 1) {
        if (folders.length > 0) folders.pop();
      } else {
        folders.push(part);
      }
    }
  }
  if (folders.length > 0) folders.pop();
  return folders.moved();
}

function collectFilesImportedWithTypes(files: Files): Pinned<HashSet<FileId, typeof OfFileId>> {
  const found = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
  for (const importer of files.codeGraph.compiledFiles) {
    const compiledModule = filesCompiled(files, importer);
    const answers: Lasting<CodeAnswer[]> = compiledModule !== null ? compiledModule.codeAnswers : [];
    const importSites = filesAnalysis(files, importer).importSites;
    const count = Math.min(importSites.length, answers.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const answer = answers[i];
      if (answer.kind === CodeAnswerKind.File) {
        const file = answer.value;
        if (findTypeAttribute(files, files.hir(importer), site) !== null) found.insert(file);
      }
    }
  }
  return found;
}

function findPublicFolder(lookedFrom: Bytes, found: Bytes, foundPublic: Bytes): Pinned<Buf> | null {
  const from = pinned(listFolders(lookedFrom));
  const found2 = pinned(listFolders(found));
  const public_ = pinned(listFolders(foundPublic));
  const all = from.all();
  const bytess = found2.all();
  const count = Math.min(all.length, bytess.length);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    const a = all[i];
    const b = bytess[i];
    if (!isSame(a, b)) break;
    count2++;
  }
  for (let i = found2.length - 1; i >= count2; i--) {
    const folder = found2.room[i];
    const bytes = public_.length > 0 ? public_.pop() : null;
    if (!(bytes !== null && isSame(bytes, folder))) return null;
  }
  public_.add(subarray(from.room, count2, from.length));
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const item of public_.all()) {
    if (!isFirst) buf.push(ch("/"));
    isFirst = false;
    buf.add(item);
  }
  return buf;
}

function findLoaderOfCodeForm(
  files: Files,
  sources: Pinned<Sources>,
  loaders: Lasting<[Pinned<Buf>, Loader][]>,
  importedWithTypes: Gc<Ref<Pinned<HashSet<FileId, typeof OfFileId>> | null>>,
  file: FileId,
): Loader | null {
  const compiledModule = filesCompiled(files, file);
  if (compiledModule === null) return null;
  const askedFor = compiledModule.loader;
  const loaderKind = hostLoaderKind(askedFor);
  if (loaderKind === null) return null;
  if (loaderKind.kind !== HostLoaderKindTag.Loader) return null;
  const loader = loaderKind.value;
  if (!isCode(loader) || sources.kind(file).kind !== SourceKindTag.Program) return null;
  const source = parsedSource(files, file);
  if (source === null) return null;
  const withQuery = source.fileWithQuery;
  const name = withQuery !== null ? withQuery.file : files.module(file).path.pretty;
  const hasSameLoaderWithoutAttribute = IS_DATA_THAT_ONLY_AN_ATTRIBUTE_ASKS_FOR_TABLE.some(x => {
    const byPath = loaderByPath(loaders, name, x);
    return toHostLoader(byPath, name) === askedFor;
  });
  let isForm: boolean = source.pluginModule === null;
  if (isForm) {
    isForm = !hasSameLoaderWithoutAttribute;
    if (!isForm) {
      if (importedWithTypes.value === null) {
        importedWithTypes.value = null as Pinned<HashSet<FileId, typeof OfFileId>> | null;
        importedWithTypes.value = collectFilesImportedWithTypes(files);
      }
      isForm = importedWithTypes.value!.has(file);
    }
  }
  return isForm ? loader : null;
}

function findFolderLookedFrom(
  files: Files,
  sources: Pinned<Sources>,
  file: FileId,
  site: ImportSiteKind,
  found: FileId,
): Pinned<Buf> | null {
  const analysis = filesAnalysis(files, file);
  const all = analysis.importSites;
  const index = positionFrom(0, all.length, i => equalsImportSiteKind(all[i].kind, site));
  if (index === null) return null;
  const ownName = files.module(file).path.pretty;
  const pathToResolveFrom = analysis.pathToResolveFrom(index);
  let lookedFrom: Pinned<Buf>;
  if (pathToResolveFrom === null) {
    lookedFrom = Buf.of(ownName);
  } else if (pathToResolveFrom !== null && pathToResolveFrom.kind === ResolvedFromKind.File) {
    const path = pathToResolveFrom.value;
    lookedFrom = Buf.of(files.atoms.bytes(path));
  } else {
    if (!(pathToResolveFrom !== null && pathToResolveFrom.kind === ResolvedFromKind.PathFromOwnFolder)) unreachable();
    const path = pathToResolveFrom.value;
    const filesPath = files.atoms.bytes(path);
    const end = immutableLastIndexOfChar(ownName, ch("/")) ?? 0;
    if (filesPath.length === 0) lookedFrom = Buf.of(ownName.subarray(0, end));
    else if (endsWithText(filesPath, "/")) lookedFrom = concat(ownName.subarray(0, end), letters("/"), filesPath, letters("noop.js"));
    else lookedFrom = concat(ownName.subarray(0, end), letters("/"), filesPath);
  }
  const lookedFrom2 = lookedFrom;
  const fromFile = (known: FileId): Pinned<Buf> | null => {
    const name = files.module(known).path.pretty;
    return findPublicFolder(lookedFrom2.bytes(), name, sources.publicPath(known));
  };
  return fromFile(file) ?? fromFile(found);
}

export function encodeForms(files: Files, sources: Pinned<Sources>, loaders: Lasting<[Pinned<Buf>, Loader][]>): Buf {
  const importedWithTypes: Gc<Ref<Pinned<HashSet<FileId, typeof OfFileId>> | null>> = new Ref<Pinned<
    HashSet<FileId, typeof OfFileId>
  > | null>(null);
  const all = files.codeGraph.compiledFiles;
  const buf = pinned(new Buf());
  for (const part of all) {
    const source = parsedSource(files, part);
    const withQuery: FileWithQuery | null = source !== null ? source.fileWithQuery : null;
    const query = withQuery !== null ? withQuery.query : NOTHING;
    const publicPath = sources.publicPath(part);
    const loader: Loader | null = findLoaderOfCodeForm(files, sources, loaders, importedWithTypes, part);
    let buf2: Pinned<Buf> | null;
    if (loader !== null) {
      const fileName = files.module(part).path.pretty;
      buf2 = encodeCodeForm(publicPath, fileName, query, loader);
    } else {
      buf2 = encodePrefixedForm(publicPath, query);
    }
    if (buf2 === null) continue;
    for (const item of buf2.bytes()) {
      buf.push(item);
    }
  }
  return buf.moved();
}

/** The path under which require.resolve() gives a file, whatever form of the file the program has. */
function pathOfFileItself(files: Files, sources: Pinned<Sources>, file: FileId): Bytes {
  const path = sources.publicPath(file);
  const isQueryItsOwn = containsChar(files.module(file).path.pretty, ch("?"));
  const withoutForm = pathWithoutForm(path);
  return withoutForm !== null && !isQueryItsOwn ? withoutForm : path;
}

export function collectNamesFollowed(
  files: Files,
  sources: Pinned<Sources>,
  graph: ModuleGraph,
  ofLoads: Lasting<NameOfLoad[]>,
  leftOut: Lasting<FileId[]>,
  inParallel: (a: usize, b: (a: usize) => void) => void,
): Vec<Pinned<FollowedName>> {
  const collect = (file: FileId, names: Pinned<Vec<Pinned<FollowedName>>>): void => {
    const writeDown = (site: ImportSiteKind, name: Bytes, target: FileId): void => {
      const isRequired = !(site.kind === ImportSiteKindTag.ImportCall || site.kind === ImportSiteKindTag.ImportMetaResolve);
      if (!(searchBy(leftOut, x => fileIdCmp(x, target)) instanceof ThrownUsize)) return;
      const folder = findFolderLookedFrom(files, sources, file, site, target);
      if (folder === null) return;
      const path = site.kind === ImportSiteKindTag.RequireResolve ? pathOfFileItself(files, sources, target) : sources.publicPath(target);
      const found = (): Pinned<Buf> | null => Buf.of(path);
      const concat2 = pinned(concat(folder.bytes(), letters("//"), name));
      const buf = isRequired ? found() : undefined;
      const publicPathForRequire = buf !== undefined ? buf : null;
      const buf2 = !isRequired ? found() : undefined;
      names.push(new FollowedName(concat2.moved(), publicPathForRequire, buf2 !== undefined ? buf2 : null));
    };
    const row = moduleGraphFindRow(graph, file);
    const all: Lasting<Pinned<FileRow>[]> = row !== null ? [row] : [];
    for (const part of all) {
      for (const [kind, answer] of part.sites.all()) {
        const importSiteKinds: [ImportSiteKind, Lasting<Pinned<SpelledModule>[]>] | null =
          answer.kind === StoredSiteAnswerKind.Candidates ? [kind, spelledIn(part, answer.value)] : null;
        if (importSiteKinds === null) continue;
        const [importSiteKindsKind, spelled] = importSiteKinds;
        for (const item of spelled) {
          if (!item.isLeftToLoader) continue;
          const spelled2 = pinned(item.copy());
          const module = spelled2.module;
          if (module.kind === ModuleRefKind.File) {
            const target = module.value;
            writeDown(importSiteKindsKind, files.atoms.bytes(spelled2.spelling), target);
          }
        }
      }
    }
    const hir = files.hir(file);
    const decisions = filesAnalysis(files, file).decisions;
    for (const site of filesAnalysis(files, file).importSites) {
      const kind = site.kind;
      let namesParent: boolean;
      switch (kind.kind) {
        case ImportSiteKindTag.RequireResolve:
          namesParent = false;
          break;
        case ImportSiteKindTag.Require: {
          const call = kind.value;
          const asks = filesAnalysis(files, file);
          const at = asks.importSiteOfCall(call);
          if (isLoadFoundLate(hir, files.bound(file), decisions, call) || (at !== null && asks.pathToResolveFrom(at) !== null)) {
            namesParent = false;
            break;
          }
          continue;
        }
        case ImportSiteKindTag.ImportMetaResolve: {
          const call = kind.value;
          const kind2 = hir.exprs[call].kind;
          namesParent = !(kind2.kind === ExprKindTag.Call && hir.calls[kind2.value].args.len === 1);
          break;
        }
        default:
          continue;
      }
      const namesParent2 = namesParent;
      const specifier = site.specifier;
      const siteAnswer = moduleGraphFindSiteAnswer(graph, file, site.kind);
      if (
        specifier.kind === ImportSpecifierKind.Constant &&
        siteAnswer !== null &&
        siteAnswer.kind === SiteAnswerKind.Module &&
        siteAnswer.value.kind === ModuleRefKind.File &&
        !namesParent2
      ) {
        const written = specifier.value;
        const target = siteAnswer.value.value;
        writeDown(site.kind, files.atoms.bytes(written), target);
      } else if (siteAnswer !== null && siteAnswer.kind === SiteAnswerKind.Computed) {
        const candidates = siteAnswer.value;
        if (site.kind.kind === ImportSiteKindTag.RequireResolve) {
          for (const spelled of candidatesSpelledModules(candidates)) {
            const module = spelled.module;
            if (module.kind === ModuleRefKind.File) {
              const target = module.value;
              writeDown(site.kind, files.atoms.bytes(spelled.spelling), target);
            }
          }
        }
      }
    }
  };
  const names = pinned(collectFromEach(files.codeGraph.compiledFiles, inParallel, collect));
  for (const load of ofLoads) {
    const all: Lasting<u32[]> = [load.askedIn, load.leadsTo];
    if (all.some(x => !(searchBy(leftOut, x2 => fileIdCmp(x2, x)) instanceof ThrownUsize))) continue;
    const list = pinned(listFolders(sources.publicPath(load.askedIn)));
    const folder = pinned(new Buf());
    let isFirst = true;
    for (const item of list.all()) {
      if (!isFirst) folder.push(ch("/"));
      isFirst = false;
      folder.add(item);
    }
    const found = (): Pinned<Buf> | null => Buf.of(sources.publicPath(load.leadsTo));
    const concat2 = pinned(concat(folder.bytes(), letters("//"), load.name.bytes()));
    const buf: Pinned<Buf> | null | undefined = load.isRequire ? found() : undefined;
    const publicPathForRequire: Pinned<Buf> | null = buf !== undefined ? buf : null;
    const buf2: Pinned<Buf> | null | undefined = !load.isRequire ? found() : undefined;
    names.push(new FollowedName(concat2.moved(), publicPathForRequire, buf2 !== undefined ? buf2 : null));
  }
  sharedSortUnstable(names.all(), followedNameCmp);
  names.dedupAt((i, k) => {
    const later = names.room[i];
    const earlier = names.room[k];
    const same = isSame(later.folderAndNameAsWritten.bytes(), earlier.folderAndNameAsWritten.bytes());
    if (same) {
      const forRequire = earlier.publicPathForRequire;
      earlier.publicPathForRequire = null as Pinned<Buf> | null;
      let buf: Pinned<Buf> | null;
      if (forRequire !== null) {
        buf = forRequire;
      } else {
        const old = later.publicPathForRequire;
        later.publicPathForRequire = null;
        buf = old;
      }
      earlier.publicPathForRequire = buf;
      const forImport = earlier.publicPathForImport;
      earlier.publicPathForImport = null as Pinned<Buf> | null;
      let buf2: Pinned<Buf> | null;
      if (forImport !== null) {
        buf2 = forImport;
      } else {
        const old = later.publicPathForImport;
        later.publicPathForImport = null;
        buf2 = old;
      }
      earlier.publicPathForImport = buf2;
    }
    return same;
  });
  return names.moved();
}

export function collectFolderPaths(project: Pinned<LoadedProject>, leftOut: Lasting<FileId[]>): Vec<FolderPaths> {
  const files = project.loaded.files;
  const sources = project.sources;
  const all = files.codeGraph.compiledFiles;
  const folders = pinned(new Vec<[Bytes, Bytes]>());
  for (const item of all) {
    if (!(searchBy(leftOut, x => fileIdCmp(x, item)) instanceof ThrownUsize)) continue;
    folders.push([folderOf(sources.publicPath(item)), folderOf(toNative(files.module(item).path.pretty))]);
  }
  folders.dedup((x, y) => isSame(x[0], y[0]) && isSame(x[1], y[1]));
  sharedSortUnstable_U8sAndU8s(folders.all());
  folders.dedup((x, y) => isSame(x[0], y[0]) && isSame(x[1], y[1]));
  const bytess = folders.all();
  const vec = pinned(new Vec<FolderPaths>());
  vec.reserve(bytess.length);
  for (const item of bytess) vec.push(new FolderPaths(Buf.of(item[0]), Buf.of(item[1])));
  return vec.moved();
}
