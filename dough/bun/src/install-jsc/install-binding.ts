"use on demand";
"use among threads";
import type { Bytes } from "../../rust/bytes.ts";
import { caught, unreachable } from "../../rust/core.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { pinned } from "../../rust/vec.ts";
import { letters } from "dough";
import {
  FileFile as File,
  ThrownInstallErrorError,
  ThrownSysErrorError,
  installErrorErrorName as errorName,
  openDirAbsoluteNotForDeletingOrRenaming,
} from "../ahead.ts";
import { Log } from "../ast/index.ts";
import { ThrownJsError } from "../bun-core/global.ts";
import { stringViewBorrowUtf8 } from "../bun-core/string/index.ts";
import type { Fd } from "../bun-core/util.ts";
import { type LoadResult, LoadResultKind, Lockfile } from "../install/lockfile.ts";
import { WriteStream, WriteStreamOptions, jsonStringify } from "../install/lockfile/lockfile-json-stringify-for-debugging.ts";
import { stringToJsByParseJson } from "../jsc/bun-string-jsc.ts";
import { jsGlobalObjectThrow } from "../jsc/jsglobal-object.ts";
import { bunVm } from "../model/jsc/js-global-object.ts";
import type { JSValue } from "../model/jsc/js-value.ts";
import { GenericPath } from "../paths/path.ts";

export function parseLockfile(cwd: Bytes): JSValue {
  "use tool";
  const log = Log.init();
  const result = caught((): Fd => openDirAbsoluteNotForDeletingOrRenaming(cwd), ThrownSysErrorError);
  if (result instanceof ThrownSysErrorError) {
    const err = result.error;
    throw new ThrownJsError(jsGlobalObjectThrow(`failed to open: ${asUtf8(err.getName())}, '${asUtf8(cwd)}'`));
  }
  const d = result as i32;
  const dir: Pinned<File> = File.fromFd(d);
  using dir2: Pinned<File> = dir;
  const lockfilePath = pinned(GenericPath.resolve([cwd, letters("bun.lockb")]));
  const lockfile_ = Lockfile.default();
  const vm = bunVm();
  const t = vm.transpiler;
  if (t.resolver.envLoader === null) t.resolver.envLoader = t.env;
  const manager = vm.packageManager()!;
  const loadResult: LoadResult = lockfile_.loadFromDir(dir.handle, cwd, manager, log, true);
  switch (loadResult.kind) {
    case LoadResultKind.Err: {
      const err = loadResult.value;
      throw new ThrownJsError(jsGlobalObjectThrow(`failed to load lockfile: ${errorName(err.value)}, '${asUtf8(lockfilePath.asSlice())}'`));
    }
    case LoadResultKind.NotFound:
      throw new ThrownJsError(jsGlobalObjectThrow(`lockfile not found: '${asUtf8(lockfilePath.asSlice())}'`));
    case LoadResultKind.Ok:
      break;
  }
  // Feed the lockfile through the in-crate
  // `WriteStream` (lockfile_json_stringify_for_debugging.rs) into a
  // `Vec<u8>`.
  const w = pinned(WriteStream.new(new WriteStreamOptions(2, true)));
  // `jsonStringify` only surfaces the underlying writer's error; the
  // `Vec<u8>` writer is infallible, so `expect` rather than swallowing.
  let e: ThrownInstallErrorError;
  const stringify = jsonStringify(lockfile_, w);
  if (stringify instanceof ThrownInstallErrorError) {
    e = stringify;
    unreachable();
  } else {
  }
  const stringified = w.out;
  return stringToJsByParseJson(stringViewBorrowUtf8(stringified.bytes()));
}
