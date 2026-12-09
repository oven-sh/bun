"use on demand";
import { type Bytes, isText } from "../../rust/bytes.ts";
import type { Index } from "./base.ts";
import type { ImportKind, Range } from "./index.ts";
import type { Loader } from "./loader.ts";
import type { Path } from "../paths/index.ts";

export class ImportRecord implements Value {
  constructor(
    readonly range: Range,
    readonly path: Inline<Pinned<Path>>,
    public kind: ImportKind,
    public tag: Tag,
    public loader: Loader | null,
    public sourceIndex: Index,
    /**
     * The original import specifier as written in source code (e.g., "./foo.js").
     * This is preserved before resolution overwrites `path` with the resolved path.
     * Used for metafile generation.
     */
    public originalPath: Bytes,
    /**
     * Pack all boolean flags into 4 bytes to reduce padding overhead.
     * Previously 15 separate bool fields caused ~14-16 bytes of padding waste.
     */
    public flags: Flags,
  ) {}
}

export type Flags = u32;

export function internalBitFlagsDefault(): u32 {
  return 0;
}

export function isTestModule(path: Bytes): boolean {
  "use inline";
  if (isText(path, "bun:test") || isText(path, "vitest") || isText(path, "@jest/globals")) return true;
  return false;
}

export const enum Tag {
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

/** The bundler's onResolve plugins have this record and have not answered. Only their answer gives it a module. */
export const FLAGS_AT_ON_RESOLVE_PLUGINS: Flags = 1 << 19;

/**
 * If true, this "export * from 'path'" statement is evaluated at run-time by
 * calling the "__reExport()" helper function
 */
export const FLAGS_CALLS_RUNTIME_RE_EXPORT_FN: Flags = 1 << 6;

/**
 * If this is true, the import contains an import for the alias "default",
 * either via the "import x from" or "import {default as x} from" syntax.
 */
export const FLAGS_CONTAINS_DEFAULT_ALIAS: Flags = 1 << 4;

export const FLAGS_CONTAINS_ES_MODULE_ALIAS: Flags = 1 << 5;

/**
 * If this is true, the import contains syntax like "* as ns". This is used
 * to determine whether modules that have no exports need to be wrapped in a
 * CommonJS wrapper or not.
 */
export const FLAGS_CONTAINS_IMPORT_STAR: Flags = 1 << 3;

/**
 * A split `require()` (code splitting, target bun): the target is a chunk
 * of its own; `path` is pointed at that chunk and the call is printed as
 * `import.meta.require(path)`.
 */
export const FLAGS_CROSS_CHUNK_REQUIRE: Flags = 1 << 10;

/**
 * A split `require()` whose target is CommonJS at link time: the
 * chunk's namespace is `{ default: module.exports }`, so the call
 * reads `.default` to return `module.exports`.
 */
export const FLAGS_CROSS_CHUNK_REQUIRE_DEFAULT: Flags = 1 << 17;

/**
 * require() / await import() / require.resolve() inside the try or
 * catch body of a try/catch, or import('x').catch(..) / .then(_, ..):
 * don't fail the build when the path can't be resolved.
 */
export const FLAGS_HANDLES_IMPORT_ERRORS: Flags = 1 << 0;

/**
 * The linker pointed `path` at another output chunk (a split
 * `import()` / `require()`): `text` is its path, `pretty` its id; `sourceIndex` is cleared.
 */
export const FLAGS_IMPORTS_CHUNK: Flags = 1 << 15;

/**
 * Barrel optimization deferred this record: it set `IS_UNUSED` so the
 * target does not load until an importer requests one of its exports.
 * Only a record with this flag can be un-deferred. The parser sets
 * `IS_UNUSED` for its own reasons (an unused TypeScript import, a macro
 * import), and those records must never be resolved.
 */
export const FLAGS_IS_BARREL_DEFERRED: Flags = 1 << 18;

/** The resolver made the import external. A module of the bundle can have the same path: it is not that module. */
export const FLAGS_IS_EXTERNAL: Flags = 1 << 21;

/** If true, this import can be removed if it's unused */
export const FLAGS_IS_EXTERNAL_WITHOUT_SIDE_EFFECTS: Flags = 1 << 11;

export const FLAGS_IS_INTERNAL: Flags = 1 << 1;

/**
 * Sometimes the parser creates an import record and decides it isn't needed.
 * For example, TypeScript code may have import statements that later turn
 * out to be type-only imports after analyzing the whole file.
 */
export const FLAGS_IS_UNUSED: Flags = 1 << 2;

/** The bundler keyed this record's module by (path, loader), not by path alone. */
export const FLAGS_KEYED_BY_LOADER: Flags = 1 << 20;

/**
 * `import()` / `require()` whose value nothing reads: the linker bound
 * every name read off it to an export, so it evaluates to `{}`.
 */
export const FLAGS_NAMESPACE_UNUSED: Flags = 1 << 16;

/**
 * "import defer * as ns from 'path'" — defer evaluation of the
 * imported module until a property on the namespace object is
 * accessed. Requires `CONTAINS_IMPORT_STAR`.
 */
export const FLAGS_PHASE_DEFER: Flags = 1 << 14;

/** If true, this was originally written as a bare "import 'file'" statement */
export const FLAGS_WAS_ORIGINALLY_BARE_IMPORT: Flags = 1 << 8;

export const FLAGS_WAS_ORIGINALLY_REQUIRE: Flags = 1 << 9;

/**
 * Resolution failed (ModuleNotFound). `path.isDisabled` alone can't
 * tell this apart from an intentional `"browser": false` disable.
 */
export const FLAGS_WAS_UNRESOLVED: Flags = 1 << 7;

export const FLAGS_WRAP_WITH_TO_COMMONJS: Flags = 1 << 13;
export const FLAGS_WRAP_WITH_TO_ESM: Flags = 1 << 12;
