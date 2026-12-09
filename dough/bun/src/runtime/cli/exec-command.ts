"use on demand";
import { kept } from "../../../rust/bytes.ts";
import { caught, unreachable } from "../../../rust/core.ts";
import { pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { err as outputErr, errSys } from "../../bun-core/output.ts";
import { ThrownBundlerErrorError } from "../../bundler/error.ts";
import { Transpiler } from "../../bundler/transpiler.ts";
import { initGlobal } from "../../event-loop/event-loop-timer.ts";
import { exit } from "../../model/core.ts";
import type { ContextData } from "../../options-types/context.ts";
import { TARGET_Bun } from "../../options-types/schema.ts";
import { GenericPath } from "../../paths/path.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { ThrownRuntimeErrorError, errorErrNameName, errorFromBundlerErrorError } from "../error.ts";
import { interpreterInitAndRunFromSource } from "../shell/interpreter.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { getcwd } from "../../sys/index.ts";
import { asUtf8 } from "../../../rust/highway.ts";

export function execCommandExec(ctx: ContextData): void {
  "use tool";
  // Clone the positional so `ctx` can be reborrowed `&mut` for
  // `init_and_run_from_source` below.
  const script = kept(ctx.positionals.room[1]);
  // this is a hack: make dummy bundler so we can use its `.runEnvLoader()` function to populate environment variables probably should split out the functionality
  let bundle: Transpiler;
  try {
    const log = ctx.log;
    const args = pinned(ctx.args.clone());
    args.target = TARGET_Bun;
    bundle = Transpiler.init(log, args, undefined);
  } catch (e) {
    if (!(e instanceof ThrownBundlerErrorError)) throw e;
    throw new ThrownRuntimeErrorError(errorFromBundlerErrorError(e.error));
  }
  const disableDefaultEnvFiles = bundle.options.env.disableDefaultEnvFiles;
  try {
    bundle.runEnvLoader(disableDefaultEnvFiles);
  } catch (e) {
    if (!(e instanceof ThrownBundlerErrorError)) throw e;
    throw new ThrownRuntimeErrorError(errorFromBundlerErrorError(e.error));
  }
  const buf = pinned(pathBufferPoolGet());
  try {
    const result = caught(() => getcwd(buf.buf), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      errSys(result.error, "failed to run script <b>{}<r>", [asUtf8(script)]);
      exit(1);
    }
    const n = result as usize;
    const cwd = buf.buf.subarray(0, n);
    const env = bundle.env!;
    const mini = initGlobal(env);
    const self = pinned(GenericPath.join([cwd, letters("[eval]")]));
    const scriptPath = self.asSlice();
    const result2 = caught(() => interpreterInitAndRunFromSource(ctx, mini, scriptPath, script, null), ThrownRuntimeErrorError);
    if (result2 instanceof ThrownRuntimeErrorError) {
      const err = result2.error;
      outputErr(errorErrNameName(err), "failed to run script <b>{}<r>", [asUtf8(scriptPath)]);
      exit(1);
    }
    const c = result2;
    const code: u16 = c;
    exit(code);
  } finally {
    buf.drop();
  }
  unreachable();
}
