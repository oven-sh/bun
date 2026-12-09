"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { caught, unreachable } from "../../rust/core.ts";
import { displayed, formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { pinned } from "../../rust/vec.ts";
import { ThrownJsError } from "../bun-core/global.ts";
import { fdCwd, zBoxAsBytes, zBoxAsZstr, zBoxFromBytes } from "../bun-core/util.ts";
import { ThrownBindgenError, ThrownVecU8 } from "../common/records.ts";
import { jsHeapError } from "../jsc/bindgen.ts";
import { errorToJs } from "../jsc/index.ts";
import { jsGlobalObjectThrow, jsGlobalObjectThrowError, jsGlobalObjectThrowValue } from "../jsc/jsglobal-object.ts";
import {
  type ApplyError,
  ApplyErrorKind,
  ThrownApplyError,
  ThrownPatchErrorError,
  applyErrorFmt,
  errorErrNameName,
  errorFromParseErr,
} from "../patch/error.ts";
import { ThrownParseErrAt, gitDiffInternal, parseErrFmt, parsePatchFile } from "../patch/index.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import { DIRECTORY, RDONLY, open } from "../sys/index.ts";

export function makeDiff(oldFolder: Bytes, newFolder: Bytes): Buf {
  const d = gitDiffInternal(oldFolder, newFolder);
  if (d instanceof ThrownPatchErrorError) {
    throw new ThrownJsError(jsGlobalObjectThrowError(d.error, "failed to create the diff", errorErrNameName));
  }
  const diff = d;
  let buf: Pinned<Buf>;
  try {
    if (diff instanceof ThrownVecU8) throw diff;
    buf = diff;
  } catch (e) {
    if (!(e instanceof ThrownVecU8)) throw e;
    throw new ThrownJsError(jsGlobalObjectThrow(`failed to create the diff: ${asUtf8(e.error.bytes())}`));
  }
  return buf.moved();
}

export function apply(patchfile: Bytes, dir: Bytes | null): boolean {
  let dir2: Pinned<File> | null;
  if (dir !== null) {
    const path = zBoxFromBytes(dir);
    const result = caught(() => open(zBoxAsZstr(path), DIRECTORY | RDONLY, 0), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const jsErr = errorToJs(result.error.withPath(zBoxAsBytes(path)));
      throw new ThrownJsError(jsGlobalObjectThrowValue(jsErr));
    }
    const fd = result as i32;
    dir2 = File.fromFd(fd);
  } else {
    dir2 = null;
  }
  try {
    const patchfile2 = parsePatchFile(patchfile);
    if (patchfile2 instanceof ThrownParseErrAt) {
      throw new ThrownJsError(
        jsGlobalObjectThrowError(errorFromParseErr(patchfile2.error.err), "failed to parse patchfile", errorErrNameName),
      );
    }
    let result2: true | ThrownApplyError;
    try {
      patchfile2.withApply(dir2 !== null ? dir2.handle : fdCwd());
      result2 = true;
    } catch (e) {
      if (!(e instanceof ThrownApplyError)) throw e;
      result2 = e;
    }
    if (!!(result2 instanceof ThrownApplyError)) {
      if (result2 instanceof ThrownApplyError && result2.error.kind === ApplyErrorKind.Sys) {
        const err = result2.error.value;
        throw new ThrownJsError(jsGlobalObjectThrowValue(errorToJs(err)));
      }
      if (!(result2 instanceof ThrownApplyError && result2.error.kind === ApplyErrorKind.HunkDoesNotApply)) unreachable();
      const err: ApplyError = result2.error;
      throw new ThrownJsError(jsGlobalObjectThrow(formatted(f => applyErrorFmt(err, f))));
    }
    return true;
  } finally {
    if (dir2 !== null) dir2.drop();
  }
}

/** Used in JS tests, see `internal-for-testing.ts` and patch tests. */
export function parse(patchfileSrc: Bytes): Buf {
  const patchFile = parsePatchFile(patchfileSrc);
  let e: ThrownParseErrAt;
  if (patchFile instanceof ThrownParseErrAt) {
    e = patchFile;
    const error2 = e.error;
    throw new ThrownBindgenError(jsHeapError(`failed to parse patch file: ${formatted(f => parseErrFmt(error2.err, f))}`));
  }
  const str = pinned(new Buf());
  str.addText(displayed(patchFile));
  return str.moved();
}
