"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { Vec } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { u64 } from "dough";
import type { ReportMessage } from "../../aot/report/message.ts";
import type { Log } from "../../ast/index.ts";
import type { Fd } from "../../bun-core/util.ts";
import type { PluginSetup } from "../../bundler/aot/index.ts";
import type { FileMap } from "../../bundler/bundle-v2.ts";
import type { OutputFile } from "../../bundler/output-file.ts";
import type { Transpiler } from "../../bundler/transpiler.ts";
import type { Loader } from "../../dotenv/env-loader.ts";
import type { Duration } from "../../model/core/time.ts";
import type { AnyEventLoop } from "../../model/event-loop/any-event-loop.ts";
import type { AotOptions } from "../../options-types/aot-options.ts";
import type { WindowsOptions } from "../../options-types/bundle-enums.ts";
import type { CompileTarget } from "../../options-types/compile-target.ts";
import type { WrittenProgram } from "./run-compiled.ts";
import type { ExecutableDetails } from "../../standalone-graph/executable-request.ts";
import type { Flags, RuntimeOptions } from "../../standalone-graph/standalone-module-graph.ts";
import type { SysErrorError } from "../../sys/error.ts";

export const enum RequestOrigin {
  CompileCommand,
  BuildFlag,
  BuildApi,
}

export function requestOriginSubject(self: RequestOrigin): string {
  "use inline";
  switch (self) {
    case RequestOrigin.CompileCommand:
      return "bun compile";
    case RequestOrigin.BuildFlag:
      return "--aot";
    default:
      return "compile.aot";
  }
}

export const enum CompileProductKind {
  Executable,
  GraphBytes,
  /** The same bytes in a file without a name, written while the image lies where the engine left it. */
  UnnamedFile,
  ReportsOnly,
}
export type CompileProduct =
  | { readonly kind: CompileProductKind.Executable; readonly outfile: Bytes }
  | { readonly kind: CompileProductKind.GraphBytes }
  | { readonly kind: CompileProductKind.UnnamedFile }
  | { readonly kind: CompileProductKind.ReportsOnly };

export class BundlerInputs implements Value {
  constructor(
    readonly transpiler: Transpiler,
    readonly eventLoop: Gc<Ref<AnyEventLoop>> | null,
    readonly workerPool: true | null,
    readonly plugins: PluginSetup | null,
    public fileMap: Pinned<FileMap> | null,
  ) {}
}

export class ExecutableSettings implements Value {
  constructor(
    public target: Pinned<CompileTarget>,
    readonly executablePath: Bytes | null,
    readonly rootDir: Fd,
    /**
     * The transpiler holds the same pointer and reads through it while the build runs. As with
     * `CompileRequest.log`, whoever needs the loader makes a reference for that use alone.
     */
    readonly env: Pinned<Loader> | null,
    readonly windows: Pinned<WindowsOptions>,
    readonly execArgv: Bytes,
    public flags: Flags,
    readonly runtimeOptions: RuntimeOptions,
    readonly assets: Lasting<Bytes[]>,
    /** Where the caller writes the metafiles behind the build, seen from the working directory. An empty path: no such file. */
    readonly metafiles: [Bytes, Bytes],
    readonly embedsSourceMaps: boolean,
  ) {}
}

export class CompileRequest implements Value {
  constructor(
    readonly origin: RequestOrigin,
    readonly product: CompileProduct,
    public options: Pinned<AotOptions>,
    readonly entryPoints: Lasting<Bytes[]>,
    public bundler: Pinned<BundlerInputs> | null,
    readonly executable: Inline<Pinned<ExecutableSettings>>,
    /**
     * The transpiler holds the same pointer, and its resolver and bundler write through it while
     * the build runs. Whoever writes here makes a reference for that write alone.
     */
    readonly log: Log | null,
  ) {}
}

export class CompileOutcome implements Value {
  constructor(
    readonly outputFiles: Inline<Pinned<Vec<Pinned<OutputFile>>>>,
    public graphBytes: Pinned<Buf> | null,
    public unnamedFile: WrittenProgram | null,
    public metafile: Pinned<Buf> | null,
    readonly summary: Inline<Pinned<Buf>>,
    /** The line of `summary` that names them, or nothing. */
    readonly developerOptions: Inline<Pinned<Buf>>,
    readonly reportMessages: Inline<Pinned<Vec<Pinned<ReportMessage>>>>,
    readonly trimLogLines: Inline<Pinned<Vec<Pinned<Buf>>>>,
    public executable: Pinned<ExecutableDetails> | null,
    readonly moduleCount: u32,
    readonly lineCount: u64,
    readonly untypedFileCount: u64,
    /** `bun check --aot`: dependency files with unlisted type errors, or that it can't check. */
    readonly unverifiedDependencyFileCount: u64,
    /** `Compilation.namesAddedToBuiltins` */
    readonly namesAddedToBuiltins: Inline<Pinned<Vec<[u32, Pinned<Buf>]>>>,
    /** `nanoTimestamp()` at the call of the compiler. */
    readonly compilerCalledAt: Wide,
    readonly loadTime: Duration,
    readonly checkTime: Duration,
  ) {}

  moved(): CompileOutcome {
    return new CompileOutcome(
      this.outputFiles.moved(),
      this.graphBytes,
      this.unnamedFile,
      this.metafile,
      this.summary.moved(),
      this.developerOptions.moved(),
      this.reportMessages.moved(),
      this.trimLogLines.moved(),
      this.executable,
      this.moduleCount,
      this.lineCount,
      this.untypedFileCount,
      this.unverifiedDependencyFileCount,
      this.namesAddedToBuiltins.moved(),
      this.compilerCalledAt,
      this.loadTime,
      this.checkTime,
    );
  }
}

export const enum AssetErrorKind {
  WorkingDirectoryUnreadable,
  Unreadable,
  EmbedsAtEntryPoint,
  Collides,
  NotCollected,
}
export type AssetError =
  | { readonly kind: AssetErrorKind.WorkingDirectoryUnreadable; readonly value: Pinned<SysErrorError> }
  | { readonly kind: AssetErrorKind.Unreadable; readonly asset: Bytes; readonly error: Pinned<SysErrorError> }
  | { readonly kind: AssetErrorKind.EmbedsAtEntryPoint; readonly asset: Bytes }
  | { readonly kind: AssetErrorKind.Collides; readonly asset: Bytes; readonly path: Bytes }
  | { readonly kind: AssetErrorKind.NotCollected; readonly value: string };

export class ThrownAssetError {
  constructor(readonly error: AssetError) {}
}
