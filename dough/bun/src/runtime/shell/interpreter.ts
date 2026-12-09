"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import type { MiniEventLoop } from "../../model/event-loop.ts";
import { initAndRunImpl } from "../../model/runtime/shell/interpreter.ts";
import type { ContextData } from "../../options-types/context.ts";
import { basename } from "../../paths/index.ts";

/**
 * Standalone-shell entrypoint for `bun <file>.sh`: parse `src` (already
 * read by the caller), construct an interpreter on a `MiniEventLoop`,
 * drive it to completion, and return the exit code. Differs from
 * `init_and_run_from_source` only in the parse-error diagnostic wording
 * ("Failed to run <basename>" vs "Failed to run script <name>") and in
 * not bumping `standalone_shell` analytics.
 */
export function interpreterInitAndRunFromFile(ctx: ContextData, mini: Pinned<MiniEventLoop>, path: Bytes, src: Bytes): u16 {
  return initAndRunImpl(ctx, mini, basename(path), src, null, false);
}

/**
 * Standalone-shell entrypoint for `bun run <script>` / `bun exec` when
 * `--shell=bun`: parse `src`, construct an interpreter on a
 * `MiniEventLoop`, drive it to completion via `mini.tick()`, and return
 * the script's exit code. `pathForErrors` is only used in diagnostics.
 *
 * On any init/parse/run error this prints to stderr and `exit(1)`s
 * directly; the `Result` only carries lexer/parser errors that escaped
 * without a diagnostic.
 */
export function interpreterInitAndRunFromSource(
  ctx: ContextData,
  mini: Pinned<MiniEventLoop>,
  pathForErrors: Bytes,
  src: Bytes,
  cwd: Bytes | null,
): u16 {
  return initAndRunImpl(ctx, mini, pathForErrors, src, cwd, true);
}
