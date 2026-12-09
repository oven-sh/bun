"use on demand";
import { Buf } from "../../../../../rust/buf.ts";
import { type Bytes, bytesOf, endsWithText, kept } from "../../../../../rust/bytes.ts";
import { failsWith, orNull, unreachable } from "../../../../../rust/core.ts";
import { type Aim, aim, aimed } from "../../../../../rust/pointers.ts";
import { Vec, mappedList, pinned } from "../../../../../rust/vec.ts";
import { ch } from "dough";
import type { Log } from "../../../../ast/index.ts";
import { Loader, loaderIsJavascriptLike } from "../../../../ast/loader.ts";
import { ContentHash } from "../../../../bun-core/fmt.ts";
import { containsChar, immutableCountChar, lastIndexOf } from "../../../../bun-core/string/immutable.ts";
import { fdCwd } from "../../../../bun-core/util.ts";
import { OutputKind } from "../../../../bundler/index.ts";
import {
  BakeExtra,
  OutputFile,
  type OutputFileValue,
  ToBytecodeIndexOfOutputFile,
  ToModuleInfoIndexOfOutputFile,
  ToSourceMapIndexOfOutputFile,
  ValueKind,
  getBytesOfValue,
} from "../../../../bundler/output-file.ts";
import type { StringArrayHashMap } from "../../../../collections/array-hash-map.ts";
import { vecExprFlagsDefault } from "../../../../common/answers.ts";
import { cowDefault_739, cowDeref_U8s } from "../../../../model/alloc/borrow.ts";
import { GenericPath } from "../../../../paths/path.ts";
import type { HeapBackend } from "../../../../paths/path-backend.ts";
import { takeModuleTypes } from "../../check-command/declarations.ts";
import { TypedFilesRequest, WrittenJavaScript, typedFilesForBuild, warnUnlessPackageStates } from "../../check-command/typed-files.ts";
import { javascriptPathBeside } from "../../../../sema/driver/typed-files.ts";
import type { Json } from "../../../../sema/json.ts";
import { ThrownSysErrorError } from "../../../../sys/error.ts";
import { File } from "../../../../sys/file.ts";
import { unlink } from "../../../../sys/index.ts";

export class TypedOutputs implements Value {
  constructor(
    public workingDirectory: Bytes,
    readonly outdir: Bytes,
    readonly tsconfig: Bytes | null,
    readonly conditions: Lasting<Bytes[]>,
    readonly loaders: Pinned<StringArrayHashMap<Loader>>,
    /** The build only made source maps for this. They are not part of its output. */
    readonly dropsSourceMaps: boolean,
    readonly writesPackageJson: boolean,
  ) {}
}

/** `index.aot.ts`: `index.js` with its types, which `--aot` compiles. */
export function isTypedFile(file: Pinned<OutputFile>): boolean {
  "use inline";
  return file.outputKind === OutputKind.Asset && file.loader === Loader.Ts && javascriptPathBeside(file.destPath) !== null;
}

export function addTypedFiles(
  request: Pinned<TypedOutputs>,
  log: Log,
  outputFiles: Pinned<Vec<Pinned<OutputFile>>>,
): Vec<[Pinned<Buf>, Json]> {
  "use tool";
  const outdir = pinned(GenericPath.resolve([request.workingDirectory, request.outdir]));
  // Makes `fromNative` convert the last name as a directory, like in the paths below it.
  outdir.pushTrailingSepHeapBackend();
  const pathOf2 = (file: Pinned<OutputFile>): Pinned<Buf> => {
    const self = pinned(GenericPath.resolve([outdir.asSlice(), file.destPath]));
    return Buf.of(self.asSlice());
  };
  const textOf2 = (file: Pinned<OutputFile>): Pinned<Buf> | null => {
    const x = file.value;
    switch (x.kind) {
      case ValueKind.Buffer:
        return Buf.of(x.bytes);
      case ValueKind.Saved:
        return orNull(() => File.readFromFd(fdCwd(), pathOf2(file).bytes()), ThrownSysErrorError);
      case ValueKind.Copy:
      case ValueKind.Noop:
        return null;
    }
    unreachable();
  };
  const written = pinned(new Vec<Written>());
  for (const file of outputFiles.all()) {
    const outputKind = file.outputKind;
    const isCode = outputKind === OutputKind.EntryPoint || outputKind === OutputKind.Chunk;
    if (!isCode || !loaderIsJavascriptLike(file.loader)) continue;
    // The type checker reads `\` as a separator.
    if (containsChar(file.destPath, ch("\\"))) continue;
    const at = file.sourceMapIndex;
    const sourceMap = at < outputFiles.length ? outputFiles.room[at] : null;
    const text = textOf2(file);
    const sourceMap2: Pinned<Buf> | null = sourceMap !== null ? textOf2(sourceMap) : null;
    if (!(text !== null && sourceMap2 !== null)) continue;
    const rest = withoutDebugId(text.bytes());
    if (rest !== null) {
      const length = rest.length;
      if (request.dropsSourceMaps) text.truncate(length);
    }
    const isEntryPoint = file.outputKind === OutputKind.EntryPoint;
    written.push(new Written(pathOf2(file), text, sourceMap2, isEntryPoint ? cowDeref_U8s(file.srcPath) : null));
  }
  const writtens = written.all();
  const javascript = mappedList<Written, Pinned<WrittenJavaScript>>(
    writtens,
    item => new WrittenJavaScript(item.path.bytes(), item.text.bytes(), item.sourceMap.bytes(), item.entryPoint),
  );
  const modules = pinned(takeModuleTypes());
  const typedFiles = typedFilesForBuild(
    new TypedFilesRequest(
      /* cwd */ request.workingDirectory,
      request.tsconfig,
      request.conditions,
      request.loaders,
      outdir.asSlice(),
      /* written */ javascript.all(),
      modules.all(),
    ),
    log,
  );
  if (request.dropsSourceMaps) dropSourceMaps(outdir.asSlice(), outputFiles);
  if (!request.writesPackageJson && typedFiles.files.length !== 0)
    warnUnlessPackageStates(outdir.asSlice(), typedFiles.compilerOptions, log);
  for (const typed of typedFiles.files.all()) {
    const self = pinned(GenericPath.relative(outdir.asSlice(), typed.path.bytes()).intoPortable());
    const destPath = kept(self.asSlice());
    const { length: size, length: sizeWithoutSourcemap } = typed.text;
    const value: OutputFileValue = { kind: ValueKind.Buffer, bytes: typed.text.bytes() };
    outputFiles.push(
      new OutputFile(
        Loader.Ts,
        Loader.Ts,
        /* srcPath */ cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault),
        value,
        size,
        sizeWithoutSourcemap,
        ContentHash.short(0n),
        /* isExecutable */ false,
        /* sourceMapIndex */ 0xffffffff,
        /* bytecodeIndex */ 0xffffffff,
        /* moduleInfoIndex */ 0xffffffff,
        OutputKind.Asset,
        destPath,
        /* side */ null,
        /* entryPointIndex */ null,
        /* referencedCssChunks */ [],
        /* sourceIndex */ 0xffffffff,
        BakeExtra.default(),
        /* loadOrder */ 0xffffffff,
        /* loadsAtStartup */ false,
        /* prelinkedModuleIndex */ 0xffffffff,
        /* bytecodeEntryOffset */ 0,
      ),
    );
  }
  return typedFiles.compilerOptions.moved();
}

class Written implements Value {
  constructor(
    readonly path: Pinned<Buf>,
    readonly text: Pinned<Buf>,
    readonly sourceMap: Pinned<Buf>,
    readonly entryPoint: Bytes | null,
  ) {}
}

function withoutDebugId(text: Bytes): Bytes | null {
  const at = lastIndexOf(text, COMMENT);
  if (at === null) return null;
  const isLastLine = immutableCountChar(text.subarray(at + 1), 10) === 1;
  return isLastLine && endsWithText(text, "\n") ? text.subarray(0, at) : null;
}

const COMMENT: Bytes = bytesOf("\n//# debugId=");

function dropSourceMaps(outdir: Bytes, outputFiles: Pinned<Vec<Pinned<OutputFile>>>): void {
  const pathOf2 = (file: Pinned<OutputFile>): Pinned<GenericPath<Pinned<HeapBackend>>> => GenericPath.resolve([outdir, file.destPath]);
  for (const file of outputFiles.all()) {
    if (file.sourceMapIndex === 0xffffffff) continue;
    const path = pathOf2(file);
    const x = file.value;
    let length: usize | null;
    switch (x.kind) {
      case ValueKind.Buffer: {
        const rest = withoutDebugId(getBytesOfValue(file.value));
        if (rest !== null) {
          const length = rest.length;
          file.value = { kind: ValueKind.Buffer, bytes: kept(getBytesOfValue(file.value).subarray(0, length)) } as OutputFileValue;
        }
        length = rest !== null ? rest.length : null;
        break;
      }
      case ValueKind.Saved: {
        const result: Pinned<Buf> | null = orNull(() => File.readFromFd(fdCwd(), path.asSlice()), ThrownSysErrorError);
        if (result !== null) {
          const f = (text: Pinned<Buf>): usize | null => {
            const text2 = withoutDebugId(text.bytes());
            if (text2 === null) return null;
            if (failsWith(() => File.writeFileFd(fdCwd(), path.asSlice(), text2), ThrownSysErrorError)) return null;
            return text2.length;
          };
          length = f(result);
        } else {
          length = null;
        }
        break;
      }
      case ValueKind.Copy:
      case ValueKind.Noop:
        length = null;
        break;
    }
    if (length !== null) {
      file.size = length;
      file.sizeWithoutSourcemap = length;
    }
  }
  let kept2: u32 = 0;
  const outputFiles2 = outputFiles.all();
  const moved = pinned(new Vec<u32>());
  moved.reserve(outputFiles2.length);
  for (const item of outputFiles2) {
    const outputKind = item.outputKind;
    let x: u32;
    if (outputKind === OutputKind.Sourcemap) {
      x = 0xffffffff;
    } else {
      kept2 = (kept2 + 1) >>> 0;
      x = (kept2 - 1) >>> 0;
    }
    moved.push(x);
  }
  for (const file of outputFiles.all()) {
    const all: Lasting<Aim<u32>[]> = [
      new ToSourceMapIndexOfOutputFile(file),
      new ToBytecodeIndexOfOutputFile(file),
      new ToModuleInfoIndexOfOutputFile(file),
    ];
    for (let i = 0; i < all.length; i++) {
      const index = all[i];
      const at = aimed<u32>(index);
      aim<u32>(index, at < moved.length ? moved.room[at] : 0xffffffff);
    }
  }
  for (const file of outputFiles.all()) {
    const isSaved = file.value.kind === ValueKind.Saved;
    if (file.outputKind === OutputKind.Sourcemap && isSaved) {
      let result: true | ThrownSysErrorError;
      try {
        const self = pathOf2(file);
        unlink(self.asSlice());
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
    }
  }
  outputFiles.retain(file => file.outputKind !== OutputKind.Sourcemap);
}
