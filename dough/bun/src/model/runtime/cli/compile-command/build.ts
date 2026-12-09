"use on demand";
import { Buf, repeated, zeros } from "../../../../../rust/buf.ts";
import { type Bytes, isSame, kept } from "../../../../../rust/bytes.ts";
import { finishExecutable } from "../../../../../rust/compiling.ts";
import { caught, failureOf, unreachable } from "../../../../../rust/core.ts";
import { systemProgram } from "../../../../../rust/system.ts";
import { pinned } from "../../../../../rust/vec.ts";
import { u64 } from "dough";
import { fdCwd, zBoxAsZstr, zBoxFromBytes } from "../../../../bun-core/util.ts";
import { writeHexadecimal } from "../../../../crash-handler/build-id.ts";
import { type CompileOutcome, CompileProductKind, type CompileRequest } from "../../../../runtime/cli/compile-command.ts";
import {
  Target,
  compileToExecutable as compileCommandBuildCompileToExecutable,
  executableLocation,
} from "../../../../runtime/cli/compile-command/build.ts";
import { CompileFailureKind, ThrownCompileFailure } from "../../../../runtime/cli/compile-command/failure.ts";
import { compileErrorFmt } from "../../../../standalone-graph/standalone-module-graph.ts";
import { ThrownSysErrorError } from "../../../../sys/error.ts";
import { File } from "../../../../sys/file.ts";
import { RDONLY, getFileSize, unlinkat } from "../../../../sys/index.ts";

export function checkRequest(request: Pinned<CompileRequest>): Pinned<Target> {
  if (!request.executable.target.isDefault()) throw new ThrownCompileFailure({ kind: CompileFailureKind.CrossCompilation });
  if (request.options.obfuscates && !request.options.checksOnly) {
    const why =
      "--obfuscate and --sourcemap=external aren't available with --aot in this build of Bun: its executables hold the text of the program";
    throw new ThrownCompileFailure({ kind: CompileFailureKind.Executable, value: compileErrorFmt(why) });
  }
  const product = request.product;
  const path = request.executable.executablePath;
  if (product.kind === CompileProductKind.Executable && path !== null) {
    let given: Bytes | ThrownSysErrorError;
    try {
      const head = zeros(64);
      const openat = pinned(File.openat(fdCwd(), path, RDONLY, 0));
      const f = (file: Pinned<File>): usize => {
        try {
          return file.preadAll(head, 0n);
        } finally {
          file.drop();
        }
      };
      f(openat);
      given = kept(head);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      given = e;
    }
    let own: Bytes | ThrownSysErrorError;
    try {
      const it = systemProgram();
      const head = zeros(64);
      const openat = pinned(File.openat(fdCwd(), it, RDONLY, 0));
      const f = (file: Pinned<File>): usize => {
        try {
          return file.preadAll(head, 0n);
        } finally {
          file.drop();
        }
      };
      f(openat);
      own = kept(head);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      own = e;
    }
    let bytes: Bytes;
    try {
      if (given instanceof ThrownSysErrorError) throw given;
      bytes = given;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownCompileFailure({ kind: CompileFailureKind.TemplateUnreadable, error: e.error });
    }
    let bytes2: Bytes;
    try {
      if (own instanceof ThrownSysErrorError) throw own;
      bytes2 = own;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      unreachable();
    }
    if (!isSame(bytes.subarray(16, 40), bytes2.subarray(16, 40))) {
      throw new ThrownCompileFailure({ kind: CompileFailureKind.TemplateIsNotBun, path: pinned(Buf.of(path)) });
    }
  }
  return new Target(repeated(1, 16).slice(), null, 0);
}

export function compileToExecutable(request: Pinned<CompileRequest>): CompileOutcome {
  const outcome = compileCommandBuildCompileToExecutable(request);
  const product = request.product;
  const details = outcome.executable;
  if (product.kind === CompileProductKind.Executable && details !== null) {
    const outfile = product.outfile;
    const [directory, path] = executableLocation(request.executable.rootDir, outfile);
    const id = writeHexadecimal(details.buildId ?? zeros(16));
    const fault = finishExecutable(directory, path, id);
    if (fault !== "") {
      failureOf(() => unlinkat(directory, zBoxAsZstr(zBoxFromBytes(path))), ThrownSysErrorError);
      throw new ThrownCompileFailure({
        kind: CompileFailureKind.Executable,
        value: compileErrorFmt(fault),
      });
    }
    const file = caught((): Pinned<File> => File.openat(directory, path, RDONLY, 0), ThrownSysErrorError);
    let resultLives = true;
    try {
      const size = details.size;
      let result: u64;
      try {
        resultLives = false;
        if (file instanceof ThrownSysErrorError) throw file;
        const f = (it: Pinned<File>): u64 => {
          try {
            return getFileSize(it.handle);
          } finally {
            it.drop();
          }
        };
        result = f(file);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = size;
      }
      details.size = result;
    } finally {
      if (resultLives && !(file instanceof ThrownSysErrorError)) file.drop();
    }
  }
  return outcome.moved();
}
