"use on demand";
"use among threads";
import { Buf, concat, stripPrefixBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, isText, kept } from "../../../rust/bytes.ts";
import { allFrom } from "../../../rust/lists.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { letters, subarray } from "dough";
import type { EntryPointPaths } from "../../aot/compile/paths.ts";
import type { Compilation } from "../../aot/interface/compile.ts";
import { Loader } from "../../ast/loader.ts";
import { split } from "../../bun-core/string/immutable.ts";
import { AotBuild } from "./index.ts";
import { FilesForFileSystem } from "./services.ts";
import { Side } from "../bundle-v2.ts";
import { OutputKind } from "../index.ts";
import { BakeExtra, Options, OptionsDataKind, OutputFile } from "../output-file.ts";
import { OfBuf } from "../../common/manuals.ts";
import { type Cow, CowKind, OfCowU8s, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { repeat } from "../../model/alloc/slice.ts";
import { fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { withoutLeadingDotSlash } from "../../paths/index.ts";
import { isSep, toPortableInPlace } from "../../paths/portable.ts";
import { nameInPlainExecutable } from "../../resolver/compiled-program.ts";
import type { FurtherPackageName, PackageName, PathAlias } from "../../resolver/package-names.ts";

/** Entry point `i` is shown as `shown[i]`, the path of its source, and is a file of the executable under `embedded[i]`, the name that `bun build --compile` gives it. */
export class EntryPointNames implements Value {
  constructor(
    readonly modulePrefix: Bytes,
    /** `Compilation.levelsAboveRoot` */
    readonly levelsAboveRoot: usize,
    readonly shown: Lasting<Pinned<Buf>[]>,
    readonly embedded: Lasting<Pinned<Buf>[]>,
  ) {}

  /** `embedded[i]` by the name that `bun build --compile` gives the source `shown[i]`: a `_.._` for each folder above the root directory of the build. */
  embeddedBySourceName(): HashMap<Pinned<Buf>, Bytes, typeof OfBuf> {
    const names = pinned(HashMap.default2<Pinned<Buf>, Bytes, typeof OfBuf>(OfBuf));
    const all = this.shown;
    const embedded = this.embedded;
    const count = Math.min(all.length, embedded.length);
    for (let i = 0; i < count; i++) {
      const shown = all[i];
      const embedded2 = embedded[i];
      const folders = split(shown.bytes(), letters("/"));
      let count2 = 0;
      for (let next = folders.iteratorNext(); next !== null; next = folders.iteratorNext()) {
        if (!isText(next, "..")) break;
        count2++;
      }
      const below = shown.room.subarray(Math.min(shown.length, 3 * count2), shown.length);
      const buffer = pinned(repeat(letters("_.._/"), count2));
      const sourceName = pinned(concat(buffer.bytes(), below));
      names.findOrInsertWith(sourceName, () => embedded2.bytes());
    }
    return names.moved();
  }

  /** The files of an executable lie below `/$bunfs/root/`, and a program may write the path of one out. So the file of a module above the root directory has the name of the source in a plain executable, whatever the path of the module. */
  sourceName(publicPath: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    const root = this.modulePrefix;
    const belowRoot = stripPrefixBytes(publicPath, root);
    if (belowRoot !== null) return { kind: CowKind.Borrowed, value: belowRoot };
    const name = nameInPlainExecutable(root, this.levelsAboveRoot, publicPath);
    return name !== null ? { kind: CowKind.Owned, value: name } : null;
  }

  /** A program that runs in place has the paths of its files on disk, and no other names. */
  fileName(embeddedBySourceName: Pinned<HashMap<Pinned<Buf>, Bytes, typeof OfBuf>>, publicPath: Bytes): Cow<Bytes, Pinned<Buf>> {
    const shown = this.sourceName(publicPath);
    if (shown === null) return { kind: CowKind.Borrowed, value: publicPath };
    const all = cowDeref_U8s(shown);
    const embedded = embeddedBySourceName.lookUpBytes(all);
    if (embedded !== undefined) {
      return { kind: CowKind.Borrowed, value: embedded };
    }
    return shown;
  }

  /** The name of each entry point's file. Below the root a path names the source there first, so an entry point whose embedded name is the path of another's source is a file under the path of its own. */
  fileNames(publicPaths: Lasting<Pinned<Buf>[]>): Vec<Cow<Bytes, Pinned<Buf>>> {
    const set = pinned(HashSet.default2<Cow<Bytes, Pinned<Buf>>, typeof OfCowU8s>(OfCowU8s));
    for (const publicPath of publicPaths) {
      const path = publicPath.bytes();
      const value = this.sourceName(path) ?? { kind: CowKind.Borrowed, value: path };
      set.insert(value);
    }
    const embedded = pinned(this.embeddedBySourceName());
    const all = pinned(new Vec<Cow<Bytes, Pinned<Buf>>>());
    all.reserve(publicPaths.length);
    for (const publicPath of publicPaths) {
      const path = publicPath.bytes();
      const own = this.sourceName(path) ?? { kind: CowKind.Borrowed, value: path };
      const name = this.fileName(embedded, publicPath.bytes());
      let isSame2 = !isSame(cowDeref_U8s(name), cowDeref_U8s(own));
      if (isSame2) {
        const state = fxBuildHasherBuildHasher();
        const all = cowDeref_U8s(name);
        state.writeUsize(all.length);
        state.write(all);
        isSame2 = set.places.find(state.finish(), i => isSame(cowDeref_U8s(set.all.room[i]), cowDeref_U8s(name))) !== null;
      }
      all.push(isSame2 ? own : name);
    }
    return all.moved();
  }
}

export class AotEntryPoint implements Value {
  constructor(
    readonly sourcePath: Pinned<Buf>,
    readonly modulePath: Pinned<Buf>,
  ) {}

  /** The path of an entry point has the separators of the host, `C:\a\b.ts`. That of an embedded file is as the compiler writes it, `C:/a/b.ts`. */
  isSourceOf(embedded: Pinned<OutputFile>, isWindows: boolean): boolean {
    const entry = this.sourcePath.bytes();
    const copy_ = cowDeref_U8s(embedded.srcPath);
    let holds = entry.length === copy_.length;
    if (holds) {
      const count = Math.min(entry.length, copy_.length);
      holds = allFrom(0, count, i => {
        const left = entry[i];
        const right = copy_[i];
        return left === right || (isWindows && isSep(left) && isSep(right));
      });
    }
    return holds;
  }
}

export function finishBuild(
  compilation: Pinned<Compilation>,
  namesOfEntryPoints: EntryPointNames,
  embedded: Pinned<Vec<Pinned<OutputFile>>>,
): AotBuild {
  const {
    engine,
    summary,
    startsWorkersFromUnseenCode,
    namesPlugin: namesPlugin2,
    rootFoldersSpelled,
    levelsAboveRoot,
    holdsSourcePaths,
    namesAddedToBuiltins,
  } = compilation;
  const { entryPoints: entryPaths, texts, statistics, modules } = summary;
  const [outputFiles, entryPoints]: [Pinned<Vec<Pinned<OutputFile>>>, Pinned<Vec<AotEntryPoint>>] = collectOutputFiles(
    entryPaths,
    namesOfEntryPoints,
    embedded,
  );
  return new AotBuild(
    rootFoldersSpelled.moved(),
    levelsAboveRoot,
    holdsSourcePaths,
    namesPlugin2,
    namesAddedToBuiltins.moved(),
    new Vec<Pinned<FurtherPackageName>>(),
    /* refusedData */ new Buf(),
    FilesForFileSystem.default(),
    /* isSourceReplaced */ false,
    /* loadersGivenToBuild */ new Buf(),
    outputFiles.moved(),
    engine,
    startsWorkersFromUnseenCode,
    entryPoints.moved(),
    /* rootDirectory */ new Buf(),
    new Vec<Pinned<PackageName>>(),
    new Vec<PathAlias>(),
    texts,
    statistics,
    modules,
  );
}

function collectOutputFiles(
  entryPaths: Pinned<Vec<Pinned<EntryPointPaths>>>,
  names: EntryPointNames,
  embedded: Pinned<Vec<Pinned<OutputFile>>>,
): [Pinned<Vec<Pinned<OutputFile>>>, Pinned<Vec<AotEntryPoint>>] {
  const outputFiles = pinned(roomy<Pinned<OutputFile>>(entryPaths.length + embedded.length));
  const entryPoints = pinned(roomy<AotEntryPoint>(entryPaths.length));
  for (const file of embedded.all()) file.entryPointIndex = null;
  // The files of an executable are named with forward slashes on every host.
  const entryPointPathss = entryPaths.all();
  const graphPaths = pinned(new Vec<Pinned<Buf>>());
  graphPaths.reserve(entryPointPathss.length);
  for (const item of entryPointPathss) {
    const graphPath = pinned(item.publicPath.clone());
    toPortableInPlace(graphPath.bytes());
    graphPaths.push(graphPath);
  }
  const fileNames = pinned(names.fileNames(graphPaths.all()));
  const entryPathsEntryPointPathss = entryPaths.all();
  const cows = fileNames.all();
  const count = Math.min(entryPathsEntryPointPathss.length, cows.length);
  for (let i = 0; i < count; i++) {
    const entry = entryPathsEntryPointPathss[i];
    const destPath = cows[i];
    // An entry point that has the path of an embedded copy of its source: the copy is its file.
    const embeddedOutputFiles = embedded.all();
    let copy_: Pinned<OutputFile> | null = null;
    for (const embeddedOutputFile of embeddedOutputFiles) {
      if (
        names.modulePrefix.length !== 0 &&
        embeddedOutputFile.outputKind === OutputKind.Asset &&
        embeddedOutputFile.entryPointIndex === null &&
        isSame(withoutLeadingDotSlash(embeddedOutputFile.destPath), cowDeref_U8s(destPath))
      ) {
        copy_ = embeddedOutputFile;
        break;
      }
    }
    if (copy_ !== null) copy_.entryPointIndex = i >>> 0;
    else outputFiles.push(createEntryFile(cowDeref_U8s(destPath), entry.sourcePath.bytes(), i >>> 0));
    entryPoints.push(new AotEntryPoint(entry.sourcePath, entry.publicPath));
  }
  const entryCount = outputFiles.length;
  for (const file of embedded.all()) {
    if (file.sourceMapIndex !== 0xffffffff) file.sourceMapIndex = (file.sourceMapIndex + entryCount) >>> 0;
    // In place, an entry point that is embedded, a native addon, has one name for its file and for its bytes, and of two files with one name the executable keeps the first.
    const entryFiles = subarray(outputFiles.room, 0, entryCount);
    const copy_ = entryFiles.find(item => isSame(item.destPath, file.destPath)) ?? null;
    if (copy_ !== null) {
      const old = copy_.value;
      copy_.value = file.value;
      file.value = old;
      const oldLoader = copy_.loader;
      copy_.loader = file.loader;
      file.loader = oldLoader;
      const oldSize = copy_.size;
      copy_.size = file.size;
      file.size = oldSize;
      const oldSizeWithoutSourcemap = copy_.sizeWithoutSourcemap;
      copy_.sizeWithoutSourcemap = file.sizeWithoutSourcemap;
      file.sizeWithoutSourcemap = oldSizeWithoutSourcemap;
    }
    outputFiles.push(file);
  }
  return [outputFiles, entryPoints];
}

function createEntryFile(destPath: Bytes, sourcePath: Bytes, index: u32): OutputFile {
  return OutputFile.init(
    new Options(
      Loader.Js,
      Loader.Js,
      /* hash */ null,
      /* sourceMapIndex */ null,
      /* bytecodeIndex */ null,
      /* moduleInfoIndex */ null,
      /* outputPath */ kept(destPath),
      /* sourceIndex */ 0xffffffff,
      /* size */ null,
      /* inputPath */ kept(sourcePath),
      /* displaySize */ 0,
      OutputKind.EntryPoint,
      /* isExecutable */ false,
      { kind: OptionsDataKind.Buffer, data: NOTHING },
      Side.Server,
      index,
      /* referencedCssChunks */ [],
      BakeExtra.default(),
    ),
  );
}
