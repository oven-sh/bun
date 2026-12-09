"use on demand";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf, kept } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { errSys } from "../../../bun-core/output.ts";
import { ThrownVecU8 } from "../../../common/records.ts";
import { type EnvLoaderMap, Loader } from "../../../dotenv/env-loader.ts";
import { exit } from "../../core.ts";
import { isRealm } from "./lint-js.ts";
import { directoryOfCwd } from "../../../runtime/cli/script-or-command.ts";
import { ThrownSpawnErrorError, errorName } from "../../../spawn/error.ts";
import { Options, type Result, SyncStdioKind, spawn } from "../../../spawn/process.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { File } from "../../../sys/file.ts";
import { MemfdFlags, chdir, memfdCreate } from "../../../sys/index.ts";
import { asUtf8 } from "../../../../rust/highway.ts";

export function changeDirectory(cwd: Bytes): void {
  if (isRealm()) return;
  let result: true | ThrownSysErrorError;
  try {
    const self = directoryOfCwd(cwd);
    chdir(self.asSlice());
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    result = e;
  }
  if (result instanceof ThrownSysErrorError) {
    const err = result.error;
    errSys(err, 'Could not change directory to "{}"', [asUtf8(cwd)]);
    exit(1);
  }
}

export function runToEnd(
  argv: Pinned<Vec<Bytes>>,
  cwd: Bytes,
  adapt: (a: Pinned<EnvLoaderMap>) => boolean,
  input: Lasting<Bytes[]>,
): Result {
  const failed = (why: Bytes): Pinned<Buf> => concat(letters("Could not start a process: "), why);
  const variables = pinned(Loader.init());
  variables.loadProcess();
  if (!adapt(variables.map)) throw new ThrownVecU8(failed(letters("out of memory")));
  const envp = variables.map.toEnvp();
  let given2: Pinned<File>;
  try {
    given2 = File.fromFd(memfdCreate(letters("input"), MemfdFlags.NonExecutable));
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownVecU8(failed(e.error.getName()));
  }
  using given: Pinned<File> = given2;
  try {
    const all = pinned(new Buf());
    for (const item of input) all.add(item);
    given2.pwriteAll(all.bytes(), 0n);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownVecU8(failed(e.error.getName()));
  }
  const options = pinned(
    new Options(
      /* stdin */ { kind: SyncStdioKind.Pipe, value: given2.handle },
      /* stdout */ { kind: SyncStdioKind.Buffer },
      /* stderr */ { kind: SyncStdioKind.Buffer },
      /* ipc */ null,
      kept(cwd),
      /* detached */ false,
      argv.moved(),
      envp.asList(),
      /* argv0 */ null,
    ),
  );
  let result: Pinned<Result>;
  try {
    let result2: Pinned<Result> | ThrownSysErrorError;
    try {
      result2 = spawn(options);
    } catch (e) {
      if (!(e instanceof ThrownSpawnErrorError)) throw e;
      throw new ThrownVecU8(failed(bytesOf(errorName(e.error))));
    }
    if (result2 instanceof ThrownSysErrorError) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownVecU8(failed(e.error.getName()));
  }
  return result.moved();
}
