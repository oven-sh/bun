"use on demand";
import { repeated } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { only } from "../../rust/vec.ts";
import { Ordered } from "dough";
import type { SignalCode } from "../bun-core/global.ts";
import { Bun__installWatchModeSignalHandler, Bun__onSignalForJS } from "../model/runtime/test-runner.ts";

/**
 * Nonzero only for `bun run --watch` (RunCommand): the `--watch-kill-signal`
 * PLATFORM number (default SIGTERM) whose JS handlers are emitted before an
 * execve reload. Never set for `--hot`, the dev server, or `bun test --watch`.
 */
export const WATCH_MODE_KILL_SIGNAL: Bytes = repeated(0, 1);

function isUncatchableSignal(number: i32): boolean {
  "use inline";
  return number === 9 || number === 19;
}

/**
 * True while the pre-reload kill-signal handlers run: `process.exit` inside
 * one must not stop the reload (node restarts the watched child regardless).
 */
const IS_EMITTING_WATCH_KILL_SIGNAL: Lasting<boolean[]> = only<boolean>(false);

const IS_RESTARTING: Lasting<boolean[]> = only<boolean>(false);

/**
 * `bun run --watch` startup: record the kill signal for pre-reload emission
 * and install a SIGINT handler so the watcher terminates like node's does
 * (exit 0; works even when SIGINT was inherited as SIG_IGN).
 */
export function enableWatchModeSignals(killSignal: SignalCode): void {
  "use inline";
  WATCH_MODE_KILL_SIGNAL[0] = killSignal;
  Bun__installWatchModeSignalHandler(2);
}

/**
 * Records the signal whose JS handlers `emitWatchKillSignalBeforeReload` runs before a
 * restart, without the watch-mode SIGINT handler: for a process that reloads in place and only
 * sometimes starts again (`bun bake`).
 */
export function setWatchKillSignal(killSignal: SignalCode): void {
  WATCH_MODE_KILL_SIGNAL[0] = killSignal;
}

export function isEmittingWatchKillSignal(): boolean {
  return IS_EMITTING_WATCH_KILL_SIGNAL[0];
}

/**
 * Runs the JS handlers of the configured `--watch-kill-signal` synchronously,
 * mirroring node delivering that signal to the watched child before restart.
 * SIGKILL/SIGSTOP are uncatchable in node, so nothing is emitted for them.
 */
export function emitWatchKillSignalBeforeReload(): void {
  "use inline";
  const sig = WATCH_MODE_KILL_SIGNAL[0];
  if (sig === 0 || isUncatchableSignal(sig)) return;
  // Set once and left set: the caller proceeds straight into reload_process() without yielding,
  // and the grace-timer thread treats this flag as "JS thread is doing watch-reload work" for
  // its deadline extension. execve replaces the image, so nothing needs to clear it.
  IS_EMITTING_WATCH_KILL_SIGNAL[0] = true;
  Bun__onSignalForJS(sig);
}

export function didNotRestart(): void {
  Ordered.store(IS_RESTARTING, 0, false);
}
