/**
 * Terminal output helpers. All ANSI escapes go through here — callers
 * never check `isatty` or splice `\x1b[` themselves.
 *
 * Computed once at import. stderr is the reference fd since all our
 * progress/status output goes there (stdout is reserved for the
 * program's actual output in `bd` mode).
 */

import { isatty } from "node:tty";

/**
 * True when stderr is a terminal a human is watching — enables ANSI
 * colors and cursor control. False for pipes,
 * files, and CI log capture.
 */
const interactive: boolean = isatty(2);

export const useColor: boolean =
  interactive && (globalThis.Bun?.enableANSIColors ?? (!process.env.NO_COLOR && process.env.TERM !== "dumb"));

export const bold = (s: string): string => (useColor ? `\x1b[1m${s}\x1b[22m` : s);
export const dim = (s: string): string => (useColor ? `\x1b[2m${s}\x1b[22m` : s);
export const cyan = (s: string): string => (useColor ? `\x1b[36m${s}\x1b[39m` : s);
export const green = (s: string): string => (useColor ? `\x1b[32m${s}\x1b[39m` : s);
export const red = (s: string): string => (useColor ? `\x1b[31m${s}\x1b[39m` : s);

/**
 * An elapsed time: "412ms" under a second, then seconds to a tenth, with minutes in front from a minute on: "3.2s",
 * "1m 55.4s". The timings page runs this same function (timings.ts puts its source in the page), so it is plain
 * JavaScript that needs nothing from this module.
 */
export function formatElapsed(ms: number): string {
  if (Math.round(ms) < 1000) return `${Math.round(ms)}ms`;
  const tenths = Math.round(ms / 100);
  const seconds = `${((tenths % 600) / 10).toFixed(1)}s`;
  return tenths < 600 ? seconds : `${Math.floor(tenths / 600)}m ${seconds}`;
}

/**
 * Hash a name to a stable 256-color. Same name → same color across runs,
 * so `[tinycc]` in stream output and `tinycc` in the done line match.
 * zig overridden to brand orange.
 */
export function nameColor(name: string, text: string = name): string {
  if (!useColor) return text;
  const overrides: Record<string, number> = { zig: 214 };
  const palette = [220, 184, 154, 120, 114, 86, 87, 81, 111, 147, 141, 183];
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const c = overrides[name] ?? palette[(h >>> 0) % palette.length];
  return `\x1b[38;5;${c}m${text}\x1b[39m`;
}

/**
 * Write a status line to stderr. In a terminal, clears the current line
 * first. In a pipe, just writes.
 */
export function status(line: string): void {
  process.stderr.write(interactive ? `\r\x1b[K${line}\n` : `${line}\n`);
}
