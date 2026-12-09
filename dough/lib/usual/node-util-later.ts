import { AbortSignal } from "./abort.ts";

export function aborted(signal: AbortSignal, resource?): Promise<unknown> {
  return signal.aborted ? Promise.resolve<unknown>(undefined) : new Promise<unknown>(resolve => signal.addEventListener("abort", (event: Event) => resolve(event), { once: true }));
}

export function debuglog(section: string, callback?): (...given: unknown[]) => void {
  if (callback !== undefined || $mentions("enabled")) $leaveClosed("This is there for programs without types");
  check(!(process.env.NODE_DEBUG ?? "").split(",").some(it => asciiUpper(it) === asciiUpper(section) || it.includes("*")));
  return function debuglog(...given: unknown[]): void {};
}

export { debuglog as debug };
