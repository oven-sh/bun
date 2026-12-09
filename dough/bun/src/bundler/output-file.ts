"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isText } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { Ptr } from "../../rust/pointers.ts";
import { pinned } from "../../rust/vec.ts";
import { Loader } from "../ast/loader.ts";
import { ContentHash } from "../bun-core/fmt.ts";
import { type Fd, fdCwd } from "../bun-core/util.ts";
import type { Side } from "./bundle-v2.ts";
import { ThrownBundlerErrorError, errorFromSysErrorError, viaSysError } from "./error.ts";
import { OutputKind } from "./index.ts";
import { vecExprFlagsDefault } from "../common/answers.ts";
import { type Cow, CowKind, cowDefault_739, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { borrow } from "../model/sys/dir.ts";
import { dirnameOrRoot } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import {
  CREAT,
  PathOrFileDescriptorKind,
  RDONLY,
  TRUNC,
  WRONLY,
  WriteFileArgs,
  WriteFileDataKind,
  copyFile,
  openat,
  writeFile,
} from "../sys/index.ts";

export class ToBytecodeIndexOfOutputFile extends Ptr<u32> {
  constructor(private readonly it: Pinned<OutputFile>) {
    super();
  }

  get(): u32 {
    return this.it.bytecodeIndex;
  }

  set(x: u32): void {
    this.it.bytecodeIndex = x;
  }
}

export class ToModuleInfoIndexOfOutputFile extends Ptr<u32> {
  constructor(private readonly it: Pinned<OutputFile>) {
    super();
  }

  get(): u32 {
    return this.it.moduleInfoIndex;
  }

  set(x: u32): void {
    this.it.moduleInfoIndex = x;
  }
}

export class ToSourceMapIndexOfOutputFile extends Ptr<u32> {
  constructor(private readonly it: Pinned<OutputFile>) {
    super();
  }

  get(): u32 {
    return this.it.sourceMapIndex;
  }

  set(x: u32): void {
    this.it.sourceMapIndex = x;
  }
}

export function getBytesOfValue(value: OutputFileValue): Bytes {
  switch (value.kind) {
    case ValueKind.Buffer:
      return value.bytes;
    default:
      unreachable();
  }
}

export class OutputFile implements Value {
  constructor(
    public loader: Loader,
    public inputLoader: Loader,
    public srcPath: Cow<Bytes, Pinned<Buf>>,
    public value: OutputFileValue,
    public size: usize,
    public sizeWithoutSourcemap: usize,
    public hash: ContentHash,
    public isExecutable: boolean,
    public sourceMapIndex: u32,
    public bytecodeIndex: u32,
    public moduleInfoIndex: u32,
    public outputKind: OutputKind,
    /** Relative */
    public destPath: Bytes,
    public side: Side | null,
    /**
     * This is only set for the JS bundle, and not files associated with an
     * entrypoint like sourcemaps and bytecode
     */
    public entryPointIndex: u32 | null,
    public referencedCssChunks: Lasting<u32[]>,
    public sourceIndex: u32,
    public bakeExtra: BakeExtra,
    /**
     * Position of this chunk in the order the runtime is expected to load it
     * (see `chunkLoadOrder`); `u32::MAX` for anything that is not a chunk.
     */
    public loadOrder: u32,
    /**
     * The chunk is in the entry point's static import closure, i.e. it loads
     * before the first `import()`.
     */
    public loadsAtStartup: boolean,
    /**
     * This chunk's module index in the `OutputKind.PrelinkedModuleGraph` blob (see
     * `prelinkedModuleGraph::build`); `u32::MAX` when it is not an ES module of that graph.
     */
    public prelinkedModuleIndex: u32,
    /**
     * Of a `Bytecode` or `BuiltinBytecode` file of a link with an order file, which has no bytes of its own: where its
     * cache entry starts in the `BytecodePayload`.
     */
    public bytecodeEntryOffset: u32,
  ) {}

  moved(): OutputFile {
    return new OutputFile(
      this.loader,
      this.inputLoader,
      this.srcPath,
      this.value,
      this.size,
      this.sizeWithoutSourcemap,
      this.hash,
      this.isExecutable,
      this.sourceMapIndex,
      this.bytecodeIndex,
      this.moduleInfoIndex,
      this.outputKind,
      this.destPath,
      this.side,
      this.entryPointIndex,
      this.referencedCssChunks,
      this.sourceIndex,
      this.bakeExtra,
      this.loadOrder,
      this.loadsAtStartup,
      this.prelinkedModuleIndex,
      this.bytecodeEntryOffset,
    );
  }

  become(this: Pinned<OutputFile>, other: OutputFile): void {
    this.loader = other.loader;
    this.inputLoader = other.inputLoader;
    this.srcPath = other.srcPath;
    this.value = other.value;
    this.size = other.size;
    this.sizeWithoutSourcemap = other.sizeWithoutSourcemap;
    this.hash = other.hash;
    this.isExecutable = other.isExecutable;
    this.sourceMapIndex = other.sourceMapIndex;
    this.bytecodeIndex = other.bytecodeIndex;
    this.moduleInfoIndex = other.moduleInfoIndex;
    this.outputKind = other.outputKind;
    this.destPath = other.destPath;
    this.side = other.side;
    this.entryPointIndex = other.entryPointIndex;
    this.referencedCssChunks = other.referencedCssChunks;
    this.sourceIndex = other.sourceIndex;
    this.bakeExtra = other.bakeExtra;
    this.loadOrder = other.loadOrder;
    this.loadsAtStartup = other.loadsAtStartup;
    this.prelinkedModuleIndex = other.prelinkedModuleIndex;
    this.bytecodeEntryOffset = other.bytecodeEntryOffset;
  }

  static zeroValue(): OutputFile {
    "use inline";
    return new OutputFile(
      Loader.File,
      Loader.Js,
      /* srcPath */ cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault),
      { kind: ValueKind.Noop },
      /* size */ 0,
      /* sizeWithoutSourcemap */ 0,
      ContentHash.short(0n),
      /* isExecutable */ false,
      /* sourceMapIndex */ 0xffffffff,
      /* bytecodeIndex */ 0xffffffff,
      /* moduleInfoIndex */ 0xffffffff,
      OutputKind.Chunk,
      /* destPath */ NOTHING,
      /* side */ null,
      /* entryPointIndex */ null,
      /* referencedCssChunks */ [],
      /* sourceIndex */ 0xffffffff,
      BakeExtra.default(),
      /* loadOrder */ 0xffffffff,
      /* loadsAtStartup */ false,
      /* prelinkedModuleIndex */ 0xffffffff,
      /* bytecodeEntryOffset */ 0,
    );
  }

  static init(options: Pinned<Options>): OutputFile {
    const optionsSize = options.size;
    const data = options.data;
    const x = data.kind === OptionsDataKind.Buffer ? data.data.length : 0;
    const size = optionsSize ?? x;
    const { loader: x2, inputLoader: x3 } = options;
    const srcPath: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Owned, value: pinned(Buf.of(options.inputPath)) };
    const destPath = options.outputPath;
    const { sourceIndex: x4, displaySize: x5 } = options;
    const hash = options.hash ?? ContentHash.short(0n);
    const outputKind = options.outputKind;
    const bytecodeIndex = options.bytecodeIndex ?? 0xffffffff;
    const moduleInfoIndex = options.moduleInfoIndex ?? 0xffffffff;
    const sourceMapIndex = options.sourceMapIndex ?? 0xffffffff;
    const isExecutable = options.isExecutable;
    const optionsData = options.data;
    const value: OutputFileValue =
      optionsData.kind === OptionsDataKind.Buffer ? { kind: ValueKind.Buffer, bytes: optionsData.data } : { kind: ValueKind.Saved };
    return new OutputFile(
      /* loader */ x2,
      /* inputLoader */ x3,
      srcPath,
      value,
      size,
      /* sizeWithoutSourcemap */ x5,
      hash,
      isExecutable,
      sourceMapIndex,
      bytecodeIndex,
      moduleInfoIndex,
      outputKind,
      destPath,
      options.side,
      options.entryPointIndex,
      options.referencedCssChunks,
      /* sourceIndex */ x4,
      options.bakeExtra,
      /* loadOrder */ 0xffffffff,
      /* loadsAtStartup */ false,
      /* prelinkedModuleIndex */ 0xffffffff,
      /* bytecodeEntryOffset */ 0,
    );
  }

  /** `destPath` is relative to `rootDir`. */
  writeToDisk(this: Pinned<OutputFile>, rootDir: Fd): void {
    const x = this.value;
    switch (x.kind) {
      case ValueKind.Noop:
      case ValueKind.Saved:
        break;
      case ValueKind.Buffer: {
        const bytes = x.bytes;
        // already written to disk
        const parent = dirnameOrRoot(this.destPath);
        if (parent.length !== 0 && !isText(parent, ".")) {
          try {
            borrow(rootDir).makePath(parent);
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            throw new ThrownBundlerErrorError(errorFromSysErrorError(e.error));
          }
        }
        viaSysError(() =>
          writeFile(
            new WriteFileArgs(
              { kind: WriteFileDataKind.Buffer, buffer: bytes },
              /* dirfd */ rootDir,
              { kind: PathOrFileDescriptorKind.Path, value: this.destPath },
              /* mode */ this.isExecutable ? 493 : 420,
            ),
          ),
        );
        break;
      }
      case ValueKind.Copy:
        this.copyTo(x.value.pathname, rootDir);
        break;
    }
  }

  copyTo(this: Pinned<OutputFile>, relPath: Bytes, dir: Fd): void {
    let fdOut: Fd;
    try {
      const self = pinned(GenericPath.fromU8(relPath));
      fdOut = openat(dir, self.asSlice(), WRONLY | CREAT | TRUNC, 420);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownBundlerErrorError(errorFromSysErrorError(e.error));
    }
    let fdIn: Fd;
    // use paths instead of bun.getFdPathW()
    try {
      const dir = fdCwd();
      const self = pinned(GenericPath.fromU8(cowDeref_U8s(this.srcPath)));
      fdIn = openat(dir, self.asSlice(), RDONLY, 0);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownBundlerErrorError(errorFromSysErrorError(e.error));
    }
    try {
      copyFile(fdIn, fdOut);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownBundlerErrorError(errorFromSysErrorError(e.error));
    }
  }
}

export class BakeExtra implements Value {
  constructor(
    readonly route: BakeRouteKind,
    readonly bakeIsRuntime: boolean,
  ) {}

  withRoute(value: BakeRouteKind): BakeExtra {
    "use inline";
    return new BakeExtra(value, this.bakeIsRuntime);
  }

  static default(): BakeExtra {
    return new BakeExtra(BakeRouteKind.NotRoute, false);
  }
}

export const enum BakeRouteKind {
  NotRoute,
  Route,
  /** Route with no transitive `"use client"` boundary. */
  FullyStaticRoute,
}

export function bakeRouteKindIsFullyStatic(self: BakeRouteKind): boolean {
  "use inline";
  if (self === BakeRouteKind.FullyStaticRoute) return true;
  return false;
}

export class FileOperation implements Value {
  constructor(readonly pathname: Bytes) {}
}

export const enum ValueKind {
  Copy,
  Noop,
  Buffer,
  Saved,
}
export type OutputFileValue =
  | { readonly kind: ValueKind.Copy; readonly value: FileOperation }
  | { readonly kind: ValueKind.Noop }
  | { readonly kind: ValueKind.Buffer; readonly bytes: Bytes }
  | { readonly kind: ValueKind.Saved };

export function valueAsSlice(self: OutputFileValue): Bytes {
  "use inline";
  if (self.kind === ValueKind.Buffer) return self.bytes;
  return NOTHING;
}

export const enum OptionsDataKind {
  Buffer,
  Saved,
}
export type OptionsData =
  { readonly kind: OptionsDataKind.Buffer; readonly data: Bytes } | { readonly kind: OptionsDataKind.Saved; readonly value: usize };

export class Options implements Value {
  constructor(
    readonly loader: Loader,
    readonly inputLoader: Loader,
    readonly hash: ContentHash | null,
    public sourceMapIndex: u32 | null,
    readonly bytecodeIndex: u32 | null,
    readonly moduleInfoIndex: u32 | null,
    readonly outputPath: Bytes,
    readonly sourceIndex: u32,
    readonly size: usize | null,
    readonly inputPath: Bytes,
    readonly displaySize: u32,
    readonly outputKind: OutputKind,
    readonly isExecutable: boolean,
    readonly data: OptionsData,
    readonly side: Side | null,
    readonly entryPointIndex: u32 | null,
    readonly referencedCssChunks: Lasting<u32[]>,
    readonly bakeExtra: BakeExtra,
  ) {}
}
