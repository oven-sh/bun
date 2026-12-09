"use on demand";
import { callInternal, isTrue } from "../../../rust/script.ts";
import { WATCH_MODE_KILL_SIGNAL } from "../../jsc/posix-signal-handle.ts";

export function watchKillSignalHasListeners(): boolean {
  "use inline";
  const signal = WATCH_MODE_KILL_SIGNAL[0];
  return isTrue(callInternal("hasSignalListeners", [signal]));
}
