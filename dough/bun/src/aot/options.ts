"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, isText } from "../../rust/bytes.ts";
import { Vec, pinned, vecOf } from "../../rust/vec.ts";
import type { Loader } from "../ast/loader.ts";
import type { ReactCompilerMode } from "../ast/runtime.ts";
import { getTotalMemorySize } from "../model/core.ts";
import { getThreadCount } from "../model/core/util.ts";
import type { AotOptions } from "../options-types/aot-options.ts";
import type { Libs } from "../sema/driver/index.ts";
import type { CodeOptions } from "../sema/resolve/code/options.ts";

export class Options implements Value {
  constructor(
    readonly aot: Pinned<AotOptions>,
    readonly entryPoints: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly code: Inline<Pinned<CodeOptions>>,
    readonly typescriptLibs: Libs,
    readonly load: Inline<Pinned<LoadOptions>>,
    readonly paths: PathOptions,
    readonly removable: RemovableOptions,
    readonly listsModules: boolean,
  ) {}

  canLoadCodeAtRunTime(this: Pinned<Options>): boolean {
    return this.aot.admitsInspector || !this.load.externals.isEmpty();
  }

  readsBackWhatItWrites(this: Pinned<Options>): boolean {
    "use inline";
    return this.aot.optionWords.all().some(x => isText(x, "check=Validate"));
  }

  codeFromDiskNamesFiles(this: Pinned<Options>): boolean {
    return this.aot.loadsCodeFromDisk && !this.aot.isolatesCodeFromDisk;
  }

  threadCount(this: Pinned<Options>): usize {
    return threadCountOf(this.aot);
  }

  debugAssertValid(this: Pinned<Options>): void {
    "use inline";
  }
}

export class RemovableOptions implements Value {
  constructor(
    readonly ignoresPureAnnotations: boolean,
    readonly jsxHasSideEffects: boolean,
    readonly hasNoBundle: boolean,
    readonly isToldToMinifySyntax: boolean,
  ) {}

  minifiesSyntax(): boolean {
    return this.hasNoBundle || this.isToldToMinifySyntax;
  }
}

export class LoadOptions implements Value {
  constructor(
    readonly projectRoot: Inline<Pinned<Buf>>,
    readonly loaders: Inline<Pinned<Vec<[Pinned<Buf>, Loader]>>>,
    readonly externals: Externals,
    readonly reactCompiler: ReactCompilerMode,
    readonly reactCompilerFilter: ((a: Bytes) => boolean) | null,
    readonly inMemoryFiles: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>>,
    readonly inMemoryFileKeys: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>>,
    readonly entryTexts: Inline<Pinned<Vec<EntryText>>>,
    readonly omitsBuiltinModules: boolean,
    readonly runsTests: boolean,
    readonly hasGlobalsOfVitest: boolean,
    readonly entryPointImportsVitest: boolean,
    readonly replacedBuiltins: Inline<Pinned<Vec<u32>>>,
    readonly testFiles: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly pathsOfPreloads: Inline<Pinned<Vec<Pinned<Buf>>>>,
  ) {}
}

export class EntryText implements Value {
  constructor(
    readonly name: Pinned<Buf>,
    readonly contents: Pinned<Buf>,
    readonly loader: Loader,
  ) {}
}

export class Externals implements Value {
  constructor(
    readonly areAllPackages: boolean,
    readonly packages: Pinned<Vec<Pinned<Buf>>>,
    readonly paths: Pinned<Vec<Pinned<Buf>>>,
    readonly patterns: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>,
  ) {}

  isEmpty(): boolean {
    "use inline";
    const { areAllPackages, packages, paths, patterns } = this;
    return !areAllPackages && packages.length === 0 && paths.length === 0 && patterns.length === 0;
  }
}

export class PathOptions implements Value {
  constructor(
    readonly modulePrefix: Pinned<Buf>,
    readonly rootDirectory: Pinned<Buf>,
    readonly entryPointNames: Pinned<Vec<Pinned<Buf>>>,
    readonly entryPointFileNames: Pinned<Vec<Pinned<Buf>>>,
  ) {}

  clone(): PathOptions {
    return new PathOptions(
      this.modulePrefix.clone(),
      this.rootDirectory.clone(),
      vecOf(this.entryPointNames.all().map(x => pinned(x.clone()))),
      vecOf(this.entryPointFileNames.all().map(x => pinned(x.clone()))),
    );
  }
}

function defaultThreadCount(processors: usize, memory: usize): usize {
  "use inline";
  const fitIntoMemory = Math.max(Math.trunc(memory / MEMORY_PER_THREAD), THREADS_WHATEVER_THE_MEMORY);
  return Math.min(processors, fitIntoMemory);
}

const THREADS_WHATEVER_THE_MEMORY: usize = 16;
const MEMORY_PER_THREAD: usize = 0x100 << 20;

function threadCountOf(options: Pinned<AotOptions>): usize {
  const threadCount = options.threadCount;
  const count = threadCount !== null ? threadCount : defaultThreadCount(getThreadCount(), getTotalMemorySize());
  return count !== 0 ? count : 1;
}
