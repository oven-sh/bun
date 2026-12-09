import { isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Path } from "./base/path.ts";
import type { SourceIndex } from "./ast-base.ts";
import { ImportKind, SourceRange } from "./ast.ts";
import { Loader } from "./ast-loader.ts";

export class ImportRecord {
  constructor(
    readonly range: SourceRange,
    public path: Path,
    public kind: ImportKind,
    public tag: ImportRecordTag,
    public loader: Loader | null,
    readonly sourceIndex: SourceIndex,
    /**
     * The original import specifier as written in source code (e.g., "./foo.js").
     * This is preserved before resolution overwrites `path` with the resolved path.
     * Used for metafile generation.
     */
    readonly originalPath: Bytes,
    /**
     * Pack all boolean flags into 4 bytes to reduce padding overhead.
     * Previously 15 separate bool fields caused ~14-16 bytes of padding waste.
     */
    public flags: i32,
  ) {}
}

export function isTestModule(path: Uint8Array): boolean {
  if (isText(path, "bun:test") || isText(path, "vitest") || isText(path, "@jest/globals")) return true;
  return false;
}

export const enum ImportRecordTag {
  /** A normal import to a user's source file */
  None,
  /** An import to 'bun' */
  Bun,
  /** A builtin module, such as `node:fs` or `bun:sqlite` */
  Builtin,
  /** An import to the internal runtime */
  Runtime,
  /** A 'macro:' import namespace or 'with { type: "macro" }' */
  Macro,
  /**
   * For Bun Kit, if a module in the server graph should actually
   * crossover to the SSR graph. See bake.Framework.ServerComponents.separate_ssr_graph
   */
  BakeResolveToSsrGraph,
}
