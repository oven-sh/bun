"use on demand";
"use among threads";
import { utf8Of } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isAsciiDigit, isAsciiUpper } from "../../rust/bytes.ts";
import { holdsFor } from "../../rust/core.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { withoutLeading } from "../../rust/texts.ts";
import { Vec, pinned, vecOf } from "../../rust/vec.ts";
import { isUtf8 } from "../../simd/utf8.ts";
import { ch, int, latin1 } from "dough";
import type { ImportRecord } from "../ast/import-record.ts";
import { type AstRef, ImportKind, LOC_EMPTY } from "../ast/index.ts";
import { ClauseItem, LocRef } from "../ast/nodes.ts";
import { Import } from "../ast/s.ts";
import { Stmt } from "../ast/stmt.ts";
import type { AstSymbol } from "../ast/symbol.ts";
import { astAllocVecWithCapacity, astAllocVecWithCapacity_U8 } from "../bun-alloc/index.ts";
import { localeCompare } from "../bun-core/string/immutable/icu-collation.ts";
import {
  type ArrayHashMap,
  arrayHashMapStrIndexMapStrNonLocalImportSpecifierAutoContextAstAllocDefault_Default,
  arrayHashMapStringUnitAutoContextAstAllocDefault_Default,
  arrayHashMapU8sUnitAutoContextAstAllocDefault_Default,
} from "../collections/array-hash-map.ts";
import { mergeSortSliceBy } from "../collections/index-sort.ts";
import { CompilerError, CompilerErrorDetail, ErrorCategory } from "./diagnostics/index.ts";
import { type BindingRename, OutputMode } from "./hir/environment.ts";
import {
  arrayHashMapEntriesInsert_StrNonLocalImportSpecifier2,
  arrayHashMapEntriesInsert_StringUnit2,
  arrayHashMapEntriesInsert_U8sUnit2,
  arrayHashMapKeys,
  arrayHashMapPosition_StrIndexMapStrNonLocalImportSpecifier2,
  arrayHashMapPosition_StrNonLocalImportSpecifier2,
  arrayHashMapPosition_StringUnit2,
  arrayHashMapPosition_U8sUnit2,
  arrayHashMapReserve,
  arrayHashMapValues,
  indexMapEntry,
  indexMapGet,
  indexMapIsEmpty,
  indexSetContains,
  indexSetInsert,
  newIndexMap,
  newIndexSet,
} from "./index.ts";
import { convertLoc } from "./lowering/hir-builder.ts";
import type { ReactCompilerOptions } from "./options.ts";
import type { Host } from "./program.ts";

/**
 * An import specifier tracked by ProgramContext.
 * Corresponds to NonLocalImportSpecifier in the TS compiler.
 */
export class NonLocalImportSpecifier implements Value {
  constructor(
    readonly nameRef: AstRef,
    readonly imported: string,
  ) {}
}

/**
 * Context for the program being compiled.
 * Tracks compiled functions, generated names, and import requirements.
 * Equivalent to ProgramContext class in Imports.ts.
 */
export class ProgramContext implements Value {
  constructor(
    readonly opts: Inline<Pinned<ReactCompilerOptions>>,
    readonly filename: string | null,
    readonly code: string | null,
    readonly reactRuntimeModule: string,
    public outputMode: OutputMode,
    readonly hasModuleScopeOptOut: boolean,
    readonly instrumentFnName: string | null,
    readonly instrumentGatingName: string | null,
    readonly hookGuardName: string | null,
    readonly renames: Inline<Pinned<Vec<BindingRename>>>,
    /**
     * `OutputMode.Lint`: upstream's `env.logErrors()`. What a validation reports that does not
     * keep the function from being compiled.
     */
    readonly logged: Inline<Pinned<CompilerError>>,
    readonly knownReferencedNames: Inline<Pinned<ArrayHashMap<string, true>>>,
    readonly imports: Inline<Pinned<ArrayHashMap<string, Pinned<ArrayHashMap<string, NonLocalImportSpecifier>>>>>,
  ) {}

  moved(): ProgramContext {
    return new ProgramContext(
      this.opts.moved(),
      this.filename,
      this.code,
      this.reactRuntimeModule,
      this.outputMode,
      this.hasModuleScopeOptOut,
      this.instrumentFnName,
      this.instrumentGatingName,
      this.hookGuardName,
      this.renames.moved(),
      this.logged.moved(),
      this.knownReferencedNames.moved(),
      this.imports.moved(),
    );
  }

  static new(
    opts: Pinned<ReactCompilerOptions>,
    filename: string | null,
    code: string | null,
    hasModuleScopeOptOut: boolean,
  ): ProgramContext {
    const reactRuntimeModule = getReactCompilerRuntimeModule(opts.target);
    return new ProgramContext(
      opts.moved(),
      filename,
      code,
      reactRuntimeModule,
      OutputMode.Client,
      hasModuleScopeOptOut,
      /* instrumentFnName */ null,
      /* instrumentGatingName */ null,
      /* hookGuardName */ null,
      /* renames */ new Vec<BindingRename>(),
      /* logged */ CompilerError.new(),
      /* knownReferencedNames */ newIndexSet<ArrayHashMap<string, true>>(arrayHashMapStringUnitAutoContextAstAllocDefault_Default),
      newIndexMap(arrayHashMapStrIndexMapStrNonLocalImportSpecifierAutoContextAstAllocDefault_Default),
    );
  }

  /**
   * Initialize known referenced names from scope bindings.
   * Call this after construction to seed conflict detection with program scope bindings.
   */
  initFromScope(this: Pinned<ProgramContext>, symbols: Lasting<Pinned<AstSymbol>[]>): void {
    "use inline";
    // Register ALL bindings (not just program-scope) so that UID generation
    // avoids name conflicts with any binding in the file. This matches
    // Babel's generateUid() which checks all scopes.
    for (const binding of symbols) {
      if (isUtf8(binding.originalName)) {
        const name = latin1(binding.originalName);
        indexSetInsert(this.knownReferencedNames, name, arrayHashMapEntriesInsert_StringUnit2);
      }
    }
  }

  /**
   * Generate a unique identifier name that doesn't conflict with existing bindings.
   *
   * For hook names (use*), preserves the original name to avoid breaking
   * hook-name-based type inference. For other names, prefixes with underscore
   * similar to Babel's generateUid.
   */
  newUid(this: Pinned<ProgramContext>, name: string): string {
    if (isHookName(name)) {
      // Don't prefix hooks with underscore, since InferTypes might
      // type HookKind based on callee naming convention.
      let uid = name;
      let i: i32 = 0;
      while (indexSetContains(this.knownReferencedNames, uid, arrayHashMapPosition_StringUnit2)) {
        uid = `${name}_${i}`;
        i = (i + 1) | 0;
      }
      indexSetInsert(this.knownReferencedNames, uid, arrayHashMapEntriesInsert_StringUnit2);
      return uid;
    }
    if (!indexSetContains(this.knownReferencedNames, name, arrayHashMapPosition_StringUnit2)) {
      indexSetInsert(this.knownReferencedNames, name, arrayHashMapEntriesInsert_StringUnit2);
      return name;
    }
    // Generate unique name with underscore prefix (similar to Babel's generateUid).
    // Babel strips leading underscores before prefixing, so:
    //   generateUid("_c") → strips to "c" → generates "_c", "_c2", "_c3", ...
    //   generateUid("foo") → generates "_foo", "_foo2", "_foo3", ...
    const base = withoutLeading(name, utf8Of(ch("_")));
    let uid: string = `_${base}`;
    let i: i32 = 2;
    while (indexSetContains(this.knownReferencedNames, uid, arrayHashMapPosition_StringUnit2)) {
      uid = `_${base}${i}`;
      i = (i + 1) | 0;
    }
    indexSetInsert(this.knownReferencedNames, uid, arrayHashMapEntriesInsert_StringUnit2);
    return uid;
  }

  /** Add the memo cache import (the `c` function from the compiler runtime). */
  addMemoCacheImport(this: Pinned<ProgramContext>, host: Host): NonLocalImportSpecifier {
    return this.addImportSpecifier(host, this.reactRuntimeModule, "c", "_c");
  }

  /**
   * Add an import specifier, reusing an existing one if it was already added.
   *
   * If `nameHint` is provided, it will be used as the basis for the local
   * name; otherwise `specifier` is used.
   */
  addImportSpecifier(
    this: Pinned<ProgramContext>,
    host: Host,
    module: string,
    specifier: string,
    nameHint: string | null,
  ): NonLocalImportSpecifier {
    // Check if already imported
    const moduleImports = indexMapGet<
      string,
      Pinned<ArrayHashMap<string, NonLocalImportSpecifier>>,
      ArrayHashMap<string, Pinned<ArrayHashMap<string, NonLocalImportSpecifier>>>
    >(this.imports, module, arrayHashMapPosition_StrIndexMapStrNonLocalImportSpecifier2, arrayHashMapValues);
    if (moduleImports !== null) {
      const existing = indexMapGet<string, NonLocalImportSpecifier, ArrayHashMap<string, NonLocalImportSpecifier>>(
        moduleImports,
        specifier,
        arrayHashMapPosition_StrNonLocalImportSpecifier2,
        arrayHashMapValues,
      );
      if (existing !== null) return existing;
    }
    const name = this.newUid(nameHint ?? specifier);
    const nameRef = host.newImportItem(bytesNear(name));
    const binding = new NonLocalImportSpecifier(nameRef, specifier);
    arrayHashMapEntriesInsert_StrNonLocalImportSpecifier2(
      indexMapEntry<
        string,
        Pinned<ArrayHashMap<string, NonLocalImportSpecifier>>,
        ArrayHashMap<string, Pinned<ArrayHashMap<string, NonLocalImportSpecifier>>>
      >(this.imports, module).orDefault(),
      specifier,
      binding,
    );
    return binding;
  }

  /** Register a name as referenced so future uid generation avoids it. */
  addNewReference(this: Pinned<ProgramContext>, name: string): void {
    indexSetInsert(this.knownReferencedNames, name, arrayHashMapEntriesInsert_StringUnit2);
  }

  /**
   * Merge UID names generated during a function compilation back into the program context,
   * so subsequent function compilations avoid collisions.
   */
  mergeUidKnownNames(this: Pinned<ProgramContext>, names: Pinned<ArrayHashMap<string, true>>): void {
    const all = arrayHashMapKeys(names);
    const additional = all.length;
    arrayHashMapReserve(this.knownReferencedNames, additional);
    for (const item of all) indexSetInsert(this.knownReferencedNames, item, arrayHashMapEntriesInsert_StringUnit2);
  }
}

/**
 * Check for blocklisted import modules.
 * Returns a CompilerError if any blocklisted imports are found.
 */
export function validateRestrictedImports(
  importRecords: Lasting<Pinned<ImportRecord>[]>,
  blocklisted: Pinned<Vec<string>> | null,
): Pinned<CompilerError> | null {
  if (!(blocklisted !== null && blocklisted.length !== 0)) return null;
  const blocklisted2 = blocklisted;
  const all = blocklisted2.all();
  const s = pinned(newIndexSet(arrayHashMapU8sUnitAutoContextAstAllocDefault_Default));
  const additional = all.length;
  arrayHashMapReserve(s, additional);
  for (const item of all) indexSetInsert(s, bytesNear(item), arrayHashMapEntriesInsert_U8sUnit2);
  const error = pinned(CompilerError.new());
  for (const import_ of importRecords) {
    // Upstream matches `Statement.ImportDeclaration` only; require()/import()/
    // parser-injected runtime records must not trip the blocklist.
    if (import_.kind !== ImportKind.Stmt) continue;
    if (indexSetContains(s, import_.path.text, arrayHashMapPosition_U8sUnit2)) {
      let detail = CompilerErrorDetail.new(ErrorCategory.Todo, "Bailing out due to blocklisted import").withWithDescription(
        `Import from module ${asUtf8(import_.path.text)}`,
      );
      detail = detail.withLoc(convertLoc(import_.range.loc));
      error.pushErrorDetail(detail);
    }
  }
  if (error.hasAnyErrors()) return error;
  return null;
}

/**
 * Insert import declarations into the program body.
 *
 * Upstream's merge-into-existing-import and `require()` branches are dropped:
 * each pending module becomes one new `S.Import` prepended to `stmts`, with
 * its `ImportRecord` registered via `host.addImportRecord`. Emitting a second
 * import statement for an already-imported module is valid JS; the bundler's
 * linker (not the printer) merges import records when bundling.
 */
export function addImportsToProgram(stmts: Pinned<Vec<Stmt>>, host: Host, context: Pinned<ProgramContext>): void {
  if (indexMapIsEmpty(context.imports)) return;
  const newStmts = pinned(new Vec<Stmt>());
  const all = arrayHashMapKeys(context.imports);
  const arrayHashMaps = arrayHashMapValues(context.imports);
  const count = Math.min(all.length, arrayHashMaps.length);
  const sortedModules = pinned(new Vec<[string, Pinned<ArrayHashMap<string, NonLocalImportSpecifier>>]>());
  sortedModules.reserve(count);
  for (let i = 0; i < count; i++) sortedModules.push([all[i], arrayHashMaps[i]]);
  mergeSortSliceBy<[string, Pinned<ArrayHashMap<string, NonLocalImportSpecifier>>]>(
    sortedModules.all(),
    (
      given: [string, Pinned<ArrayHashMap<string, NonLocalImportSpecifier>>],
      given2: [string, Pinned<ArrayHashMap<string, NonLocalImportSpecifier>>],
    ): int => {
      const a = given[0];
      const b = given2[0];
      return localeCompare(bytesNear(a), bytesNear(b));
    },
  );
  const sortedModulesArrayHashMaps = sortedModules.all();
  for (const [moduleName, importsMap] of sortedModulesArrayHashMaps) {
    const sorted = pinned(vecOf(arrayHashMapValues(importsMap).slice()));
    mergeSortSliceBy(sorted.all(), (a, b) => localeCompare(bytesNear(a.imported), bytesNear(b.imported)));
    const [importRecordIndex, namespaceRef] = host.addImportRecord(bytesNear(moduleName), ImportKind.Stmt);
    const items = pinned(astAllocVecWithCapacity<Pinned<ClauseItem>>(sorted.length));
    for (const spec of sorted.all()) items.push(makeImportSpecifier(spec));
    newStmts.push(
      Stmt.alloc(
        pinned(
          new Import(
            namespaceRef,
            /* defaultName */ null,
            items.all(),
            /* starNameLoc */ LOC_EMPTY,
            importRecordIndex,
            /* isSingleLine */ true,
            /* phaseDefer */ false,
          ),
        ),
        LOC_EMPTY,
      ),
    );
  }
  // Prepend new import statements to the program body
  if (newStmts.length !== 0) {
    newStmts.add(stmts.all());
    stmts.length = 0;
    stmts.become(newStmts);
  }
}

/** Create a `ClauseItem` AST node from a NonLocalImportSpecifier. */
function makeImportSpecifier(spec: NonLocalImportSpecifier): ClauseItem {
  return new ClauseItem(
    /* alias */ arenaStr(bytesNear(spec.imported)),
    /* aliasLoc */ LOC_EMPTY,
    new LocRef(LOC_EMPTY, spec.nameRef),
    /* originalName */ NOTHING,
  );
}

function arenaStr(bytes: Bytes): Bytes {
  "use inline";
  const v = pinned(astAllocVecWithCapacity_U8(bytes.length));
  v.add(bytes);
  return v.bytes();
}

/** Check if a name follows the React hook naming convention (use[A-Z0-9]...). */
function isHookName(name: string): boolean {
  const holds =
    name.length >= 4 &&
    name.charCodeAt(0) === ch("u") &&
    name.charCodeAt(1) === ch("s") &&
    name.charCodeAt(2) === ch("e") &&
    3 < name.length &&
    holdsFor(name.charCodeAt(3), c => isAsciiUpper(c) || isAsciiDigit(c));
  return holds;
}

/**
 * Get the runtime module name based on the compiler target.
 *
 * Upstream's `CompilerTarget::MetaInternal { runtime_module }` arm is
 * intentionally not ported — `ReactCompilerOptions.target` only accepts a
 * version string.
 */
function getReactCompilerRuntimeModule(target: string | null): string {
  "use inline";
  if (target !== null && target === "19") return "react/compiler-runtime";
  if ((target !== null && target === "17") || (target !== null && target === "18")) return "react-compiler-runtime";
  // Default to React 19 runtime for unrecognized versions
  return "react/compiler-runtime";
}

// From src/react_compiler/imports.rs:
// Port of `react_compiler/entrypoint/imports.rs` — see DESIGN.md.
//
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
