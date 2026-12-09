"use on demand";
import { type Bytes, bytesOf, kept } from "../../../../rust/bytes.ts";
import { Vec, mappedList, only } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Utf8Bytes, utf8BytesSlice } from "../../../bun-core/string/index.ts";
import { zStrAsPtr, zStrFromSliceWithNul } from "../../../bun-core/util.ts";
import { isEmittingWatchKillSignal } from "../../../jsc/posix-signal-handle.ts";
import { Optional } from "../../../jsc/strong.ts";
import { exit } from "../../../model/core.ts";
import { flush } from "../../../model/core/output.ts";
import { getenvZ } from "../../../model/core/util.ts";
import { bunVm } from "../../../model/jsc/js-global-object.ts";
import type { JSValue } from "../../../model/jsc/js-value.ts";
import { setenv } from "../../../model/libc/unix.ts";
import { SplitBundlerOptions } from "./bundler.ts";
import { Framework } from "./framework.ts";

/**
 * `setConfigPlugins(plugins, names)`: `plugins` is an array of Bun plugin objects and `names` is
 * an array of their names.
 */
export function setConfigPlugins(plugins: JSValue, names: Pinned<Vec<Utf8Bytes>>): void {
  const vm = bunVm();
  // With none, the server sets up no plugins, unless bunfig.toml has some.
  if (names.length === 0) {
    const value = Optional.default2();
    vm.bakeConfigPlugins.swapWith(value);
  } else {
    vm.bakeConfigPlugins.set(plugins);
  }
  vm.bakeConfigPluginNames = mappedList<Utf8Bytes, Bytes>(names.all(), item => kept(utf8BytesSlice(item))).all();
}

/**
 * Set in the environment by the first start of `bun bake --check`, so that the process that a
 * change starts again (`execve` keeps the environment) knows it is a restart.
 */
const RESTART_ENV_VAR: Bytes = zStrFromSliceWithNul(letters("BUN_INTERNAL_BAKE_RESTART\u0000"));

const RESTARTED: Lasting<boolean[]> = only<boolean>(false);

/**
 * `bun bake --check`, before the type check: records whether this process is a restart after a
 * change, and marks the environment for the next restart. On Windows, a manager process starts
 * every run with the same environment, so no run is seen as a restart there.
 */
export function markRestart(): void {
  if (getenvZ(RESTART_ENV_VAR) !== null) {
    RESTARTED[0] = true;
    return;
  }
  const all = "1";
  setenv(zStrAsPtr(RESTART_ENV_VAR), bytesOf(all), 1);
}

/** `isRestart()`: whether this process is `bun bake --check` started again after a change. */
export function isRestart(): boolean {
  return RESTARTED[0];
}

/**
 * `restartProcess()`: starts `bun bake` again with the same arguments, after a change to
 * `bake.config.ts`. The server loads plugins once, so only a new process gets the new ones.
 * When the restart fails, `reloadProcess` prints why and this exits 1: the kill signal handlers
 * have run and the signal dispositions are reset, so the server cannot go on.
 */
export function restartProcess(): void {
  bunVm().restartProcess(true);
  // Not `process.exit()`: during a restart it tries the restart again, and panics when it fails.
  flush();
  exit(1);
}

/**
 * `isRestarting()`: whether a restart is running the kill signal listeners. The process is then
 * about to start again, so a listener must not end it.
 */
export function isRestarting(): boolean {
  return isEmittingWatchKillSignal();
}

/**
 * `setPages(framework?)`: the next `Bun.serve()` adds the routers of `framework` (the `framework`
 * object of a plugin), or of the default React framework when it is undefined.
 */
export function setPages(framework: JSValue): void {
  const vm = bunVm();
  if (framework.isUndefinedOrNull()) {
    const value = Optional.default2();
    vm.bakeFramework.swapWith(value);
  } else {
    vm.bakeFramework.set(framework);
  }
  vm.bakePages = true;
}

/**
 * `checkFramework(framework)`: throws the error that `Bun.serve()` would throw for this `framework`
 * object of a plugin, so that `bun bake` reports it as an error of `bake.config.ts`.
 */
export function checkFramework(framework: JSValue): void {
  using bundlerOptions = SplitBundlerOptions.default();
  Framework.fromJs(framework, bundlerOptions);
}
