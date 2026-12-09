import { fixedOf } from "dough";
import { NOTHING, Vec8, bytesOf, display, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Ref, append, exchanged, unreachable, wasIn } from "../rust/core.ts";
import { BytesMap, IntMap } from "../rust/maps.ts";
import { dedup, madeFixed, moveAll, prepend, removed, retain } from "../rust/rows.ts";
import { Failure, ThrownFailure, attemptFailure } from "./base/failure.ts";
import { innerIndex, isSameRef, isValidRef, keyOfRef } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { MsgData } from "./base/log.ts";
import { DeclaredSymbolList } from "./base/declared.ts";
import { RUNTIME_NAMES } from "./base/runtime-imports.ts";
import { quoted } from "./base/quoting.ts";
import { orderOf } from "./base/text.ts";
import { T } from "./ast-lexer-tables.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { SymbolKind, useCountEstimate, useSubtract } from "./ast-symbol.ts";
import type { Use } from "./ast-symbol.ts";
import { OpCode } from "./ast-op.ts";
import { ImportRecord, isTestModule } from "./ast-import-record.ts";
import { ModuleType } from "./options-types-bundle-enums.ts";
import {
  MockHoistOrder,
  appendHoistedMocks,
  hasGlobalsOfVitest,
  importsVitest,
  planMockHoisting,
  usesTestApi,
} from "./lower-hoist-test-mocks.ts";
import { LocalKind, LocalOrigin, SExportStar, SExpr, SImport, SLocal } from "./ast-s.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { Decl } from "./ast-g.ts";
import { JSXRuntime } from "./options-types-jsx.ts";
import { ENUM_SET_PROPERTY_NONE, ImportKind } from "./ast.ts";
import { Ast, DynamicImportItem, DynamicImportUse } from "./ast-result.ts";
import { CallUnwrap, EDot, NoTomlDateTimeKind } from "./ast-e.ts";
import { ERequireString, EString } from "./ast-e-2.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import { BIdentifier, BObject, BProperty } from "./ast-b.ts";
import { loc } from "./parser-lexer.ts";
import { next } from "./parser-lexer-3.ts";
import { DeferredImportNamespace, chaiImportsDefault } from "./parser-parser.ts";
import { JEST_GLOBALS, Jest, ParseStatementOptions, StatementScope, lexicalDeclDefault } from "./parser-parser-2.ts";
import { WrapMode } from "./parser-parser-3.ts";
import { parseStmtsUpTo } from "./parser-parse-2.ts";
import { loadNameFromRef, newExprEDot, newExprEImportMeta, newExprERequireString, newExprEString } from "./parser-p-3.ts";
import {
  deoptimizeCommonjsNamedExports,
  generateImportStmt,
  generateRuntimeRequireStmt,
  isDeoptimizedCommonjs,
  shouldUnwrapCommonjsToEsm,
} from "./parser-p-4.ts";
import { prepareForVisitPass } from "./parser-p-5.ts";
import { newSymbol } from "./parser-p-7.ts";
import { addImportRecord, appendPart, declareSymbol } from "./parser-p-8.ts";
import { shouldLowerUsingDeclarations } from "./parser-p-11.ts";
import { pInit, toAst } from "./parser-p-12.ts";
import { isRequireMarker } from "./parser-p-13.ts";
import { ParsedForCache, Parser, splitDirectivePrologue } from "./parse-entry.ts";
import { ModuleExportsOfNamespace, PerRecord, StmtAndPart, hasBunPragma } from "./parse-entry-3.ts";
import {
  ClauseItem,
  DeclaredSymbol,
  ExportsKind,
  LocRef,
  NamedExport,
  NamedImport,
  NoOptionalChain,
  Part,
  PartTag,
  StrictModeKind,
} from "./ast-nodes.ts";
import { ParseResultKind } from "./parser.ts";
import type { ParseResult } from "./parser.ts";
import { IMPORT_RECORD_FLAGS_IS_INTERNAL, IMPORT_RECORD_FLAGS_IS_UNUSED, NO_CLAUSE_ITEMS, NO_SCOPES, NO_STMTS } from "./tables.ts";

const BYTES_DIR = bytesOf("dir");
const BYTES_PATH = bytesOf("path");
const BYTES_BUN_TEST_IMPORT_NAMESPACE_FOR_INTERNAL_USE_ONLY = bytesOf("bun_test_import_namespace_for_internal_use_only");
const BYTES_BUN_COLON_WRAP = bytesOf("bun:wrap");
const BYTES_IMPORT_ = bytesOf("import_");
const BYTES_CHAI = bytesOf("chai");
const BYTES_THIS_SPACE_FILE_SPACE_IS_SPACE_COMMONJS_SPACE_BECAUSE_SPACE_27_MODULE_27_SPACE_WAS_SPACE_USED = bytesOf(
  "This file is CommonJS because 'module' was used",
);
const BYTES_THIS_SPACE_FILE_SPACE_IS_SPACE_COMMONJS_SPACE_BECAUSE_SPACE_27_EXPORTS_27_SPACE_WAS_SPACE_USED = bytesOf(
  "This file is CommonJS because 'exports' was used",
);
const BYTES_THIS_SPACE_FILE_SPACE_IS_SPACE_COMMONJS_SPACE_BECAUSE_SPACE_TOP_MINUS_LEVEL_SPACE_RETURN_SPACE_WAS_SPACE_USED = bytesOf(
  "This file is CommonJS because top-level return was used",
);
const BYTES_THIS_SPACE_FILE_SPACE_IS_SPACE_COMMONJS_SPACE_BECAUSE_SPACE_A_SPACE_22_WITH_22_SPACE_STATEMENT_SPACE_IS_SPACE_USED = bytesOf(
  'This file is CommonJS because a "with" statement is used',
);

export function parserParse(ts: boolean, parser: Own<Parser>): ParseResult {
  const { options, lexer, log, source, define, origErrorCount } = parser;
  // `P.log` and `Lexer.log` are both `NonNull<Log>` (see P.rs / lexer.rs
  // field docs), so handing the same raw pointer to both is defined —
  // no `&mut` is materialized.
  const p = pInit(ts, false, log, source, define, lexer, options);
  // Instead of doing "should_fold_typescript_constant_expressions or features.minify_syntax"
  // Let's enable this flag file-wide
  if (p.options.features.minifySyntax || p.options.features.inlining) p.shouldFoldTypescriptConstantExpressions = true;
  // Pre-sized to typical worst-case binary-expression nesting depth.
  p.binaryExpressionStack = [];
  p.binaryExpressionSimplifyStack = [];
  // Consume a leading hashbang comment
  let hashbang: Bytes = NOTHING;
  if (p.lexer.is(T.THashbang)) {
    hashbang = p.lexer.identifier;
    next(p.lexer);
  }
  // The first token may already have logged an error; halt before the early returns below.
  if (p.log.errors > origErrorCount) throw new ThrownFailure(Failure.SyntaxError);
  // Detect a leading "// @bun" pragma
  if (p.options.features.dontBundleTwice) {
    const pragma = hasBunPragma(source.contents, hashbang.length !== 0);
    if (pragma !== null) return { kind: ParseResultKind.AlreadyBundled, value: pragma };
  }
  let parsedForCache: View<Ref<ParsedForCache | null>> | undefined = undefined;
  // Parse the file in the first pass, but do not bind symbols
  const opts = new ParseStatementOptions(null, lexicalDeclDefault(), StatementScope.Module, false, false, false, false, false, true);
  // Parsing seems to take around 2x as much time as visiting.
  // Which makes sense.
  // June 4: "Parsing took: 18028000"
  // June 4: "Rest of this took: 8003000"
  let stmts: Fixed<Stmt>;
  const stmtsUpTo = attemptFailure(() => parseStmtsUpTo(p, T.TEndOfFile, opts));
  if (!(stmtsUpTo instanceof ThrownFailure)) {
    stmts = fixedOf(stmtsUpTo);
  } else {
    const e = stmtsUpTo.error;
    if (e === Failure.StackOverflow) {
      // The lexer location won't be totally accurate, but stmts's kind of helpful.
      p.log.errorAt(p.source, loc(p.lexer), "Maximum call stack size exceeded");
      // Return a SyntaxError so that we reuse existing code for handling errors.
      throw new ThrownFailure(Failure.SyntaxError);
    }
    throw new ThrownFailure(e);
  }
  // Halt parsing right here if there were any errors
  // This fixes various conditions that would cause crashes due to the AST being in an invalid state while visiting
  // In a number of situations, we continue to parsing despite errors so that we can report more errors to the user
  //   Example where NOT halting causes a crash: A TS enum with a number literal as a member name
  //     https://discord.com/channels/876711213126520882/876711213126520885/1039325382488371280
  if (p.log.errors > origErrorCount) throw new ThrownFailure(Failure.SyntaxError);
  // `keep_directives` leaves each directive where it is written.
  const [directives, stmts2]: [Fixed<Stmt>, Fixed<Stmt>] = p.options.keepDirectives ? [NO_STMTS, stmts] : splitDirectivePrologue(stmts);
  prepareForVisitPass(p);
  const before: Part[] = [];
  const after: Part[] = [];
  const parts: Part[] = [];
  const hoistedMocks: Part[] = [];
  const importsAfterHoistedMocks: Part[] = [];
  if (p.options.bundle) {
    // The bundler requires a part for generated module wrappers. This
    // part must be at the start as it is referred to by index.
    before.push(Part.initial());
  }
  // --inspect-brk
  // When "using" declarations appear at the top level, we change all TDZ
  // variables in the top-level scope into "var" so that they aren't harmed
  // when they are moved into the try/catch statement that lowering will
  // generate.
  //
  // This is necessary because exported function declarations must be hoisted
  // outside of the try/catch statement because they can be evaluated before
  // this module is evaluated due to ESM cross-file function hoisting. And
  // these function bodies might reference anything else in this scope, which
  // must still work when those things are moved inside a try/catch statement.
  //
  // Before:
  //
  //   using foo = get()
  //   export function fn() {
  //     return [foo, new Bar]
  //   }
  //   class Bar {}
  //
  // After ("fn" is hoisted, "Bar" is converted to "var"):
  //
  //   export function fn() {
  //     return [foo, new Bar]
  //   }
  //   try {
  //     var foo = get();
  //     var Bar = class {};
  //   } catch (_) {
  //     ...
  //   } finally {
  //     ...
  //   }
  //
  // This is also necessary because other code might be appended to the code
  // that we're processing and expect to be able to access top-level variables.
  p.willWrapModuleInTryCatchForUsing = shouldLowerUsingDeclarations(p, stmts2);
  // Bind symbols in a second pass over the AST. I started off doing this in a
  // single pass, but it turns out it's pretty much impossible to do this
  // correctly while handling arrow functions because of the grammar
  // ambiguities.
  //
  // Note that top-level lowered "using" declarations disable tree-shaking
  // because we only do tree-shaking on top-level statements and lowering
  // a top-level "using" declaration moves all top-level statements into a
  // nested scope.
  const asksUsesTestApi = parsedForCache !== undefined;
  if (!p.options.treeShaking || p.willWrapModuleInTryCatchForUsing) {
    // When tree shaking is disabled, everything comes in a single part
    appendPart(p, parts, stmts2);
  } else {
    const mockHoistOrder = p.options.features.injectJestGlobals || asksUsesTestApi ? planMockHoisting(p, stmts2) : null;
    // `Loc` lacks `Hash` (logger crate), so the
    // `scopes_in_order_for_enum` lookups linear-scan `keys()` —
    // fine at small N (one
    // entry per top-level `enum`). `scope_order_to_visit` is
    // `&'a [_]` (a `Copy` cursor) so save/restore is a plain value
    // copy.
    const preprocessedEnums: Part[][] = [];
    let preprocessedEnumI: usize = 0;
    if (p.scopesInOrderForEnum.size > 0) {
      for (let i = 0; i < stmts2.length; i++) {
        const data = stmts2[i].data;
        if (data.kind === StmtTag.SEnum) {
          const oldScopesInOrder = p.scopeOrderToVisit;
          const oldScopeOrderAt = p.scopeOrderAt;
          p.scopeOrderAt = 0;
          const idx = p.scopesInOrderForEnum.keys.findIndex(k => k === stmts2[i].loc);
          if (idx < 0) unreachable();
          // Map stores `&'a [ScopeOrder]`; shared borrow may freely alias the inner
          // re-lookup performed by `append_part → visit_stmts`.
          p.scopeOrderToVisit = p.scopesInOrderForEnum.values[idx];
          const enumParts: Part[] = [];
          const sliced = fixedOf<Stmt>([stmts2[i]]);
          appendPart(p, enumParts, sliced);
          preprocessedEnums.push(enumParts);
          p.scopeOrderToVisit = oldScopesInOrder;
          p.scopeOrderAt = oldScopeOrderAt;
        }
      }
    }
    // When tree shaking is enabled, each top-level statement is potentially a separate part.
    for (let i = 0; i < stmts2.length; i++) {
      const stmt = stmts2[i];
      const movedParts =
        mockHoistOrder !== null && mockHoistOrder[i] === MockHoistOrder.BeforeHoisted
          ? before
          : mockHoistOrder !== null && mockHoistOrder[i] === MockHoistOrder.Hoisted
            ? hoistedMocks
            : mockHoistOrder !== null && mockHoistOrder[i] === MockHoistOrder.LoweredImport
              ? importsAfterHoistedMocks
              : null;
      if (movedParts !== null) {
        const sliced = fixedOf<Stmt>([stmt]);
        appendPart(p, movedParts, sliced);
        continue;
      }
      const data = stmt.data;
      switch (data.kind) {
        case StmtTag.SLocal: {
          const local = data.value;
          if (local.decls.length > 1) {
            for (const decl of local.decls) {
              const local2 = new SLocal(local.kind, fixedOf([decl]), local.isExport, local.origin);
              const newStmt = new Stmt(stmt.loc, { kind: StmtTag.SLocal, value: local2 });
              const sliced = fixedOf<Stmt>([newStmt]);
              appendPart(p, parts, sliced);
            }
          } else {
            const sliced = fixedOf<Stmt>([stmt]);
            appendPart(p, parts, sliced);
          }
          break;
        }
        case StmtTag.SImport:
        case StmtTag.SExportFrom:
        case StmtTag.SExportStar: {
          const partsList = p.options.bundle ? before : parts;
          const sliced = fixedOf<Stmt>([stmt]);
          appendPart(p, partsList, sliced);
          break;
        }
        case StmtTag.SClass: {
          const class_ = data.value;
          // Move class export statements to the top of the file if we can
          // This automatically resolves some cyclical import issues
          // https://github.com/kysely-org/kysely/issues/412
          const shouldMove = !p.options.bundle && class_.class_.canBeMoved();
          const sliced = fixedOf<Stmt>([stmt]);
          const appended = appendPart(p, parts, sliced);
          if (shouldMove && appended) {
            // `Part` isn't `Copy`; pop+push instead of last+truncate.
            before.push(parts.pop()!);
          }
          break;
        }
        case StmtTag.SExportDefault: {
          const value = data.value;
          // We move export default statements when we can
          // This automatically resolves some cyclical import issues in packages like luxon
          // https://github.com/oven-sh/bun/issues/1961
          const shouldMove = !p.options.bundle && value.canBeMoved();
          const sliced = fixedOf<Stmt>([stmt]);
          const appended = appendPart(p, parts, sliced);
          if (shouldMove && appended) before.push(parts.pop()!);
          break;
        }
        case StmtTag.SEnum: {
          // `Part` isn't `Clone`; move out the
          // pre-visited parts instead of `appendSlice`.
          const at = preprocessedEnumI;
          const enumParts = exchanged(preprocessedEnums, at, []);
          for (const part of enumParts) parts.push(part);
          preprocessedEnumI++;
          const idx = p.scopesInOrderForEnum.keys.findIndex(k => k === stmt.loc);
          if (idx < 0) unreachable();
          const enumScopeCount = p.scopesInOrderForEnum.values[idx].length;
          // Advance the shared-slice cursor past this enum's scopes.
          p.scopeOrderAt += enumScopeCount;
          break;
        }
        default: {
          const sliced = fixedOf<Stmt>([stmt]);
          appendPart(p, parts, sliced);
        }
      }
    }
  }
  // If there were errors while visiting, also halt here
  if (p.log.errors > origErrorCount) throw new ThrownFailure(Failure.SyntaxError);
  // `perf::Ctx` ends the span in its `Drop` impl — bind it for the rest of `_parse`.
  let usesDirname: boolean = p.symbols[innerIndex(p.dirnameRef)].useCountEstimate > 0;
  let usesFilename: boolean = p.symbols[innerIndex(p.filenameRef)].useCountEstimate > 0;
  // Handle dirname and filename at bundle-time
  // We always inject it at the top of the module
  //
  // This inlines
  //
  //    var __dirname = "foo/bar"
  //    var __filename = "foo/bar/baz.js"
  //
  if (p.options.bundle || !p.options.features.commonjsAtRuntime) {
    if (usesDirname || usesFilename) {
      const count = (usesDirname ? 1 : 0) + (usesFilename ? 1 : 0);
      const declaredSymbols = new DeclaredSymbolList();
      const decls = madeFixed(count, (unused: usize): Decl => Decl.initial());
      if (usesDirname) {
        decls[0] = new Decl(
          new Binding(-1, { kind: BindingTag.BIdentifier, value: new BIdentifier(p.dirnameRef) }),
          newExprEString(p, new EString(p.source.path.name().dir, null, null, 0, false, false, NoTomlDateTimeKind.None), -1),
        );
        declaredSymbols.append(new DeclaredSymbol(p.dirnameRef, true));
      }
      if (usesFilename) {
        decls[usesDirname ? 1 : 0] = new Decl(
          new Binding(-1, { kind: BindingTag.BIdentifier, value: new BIdentifier(p.filenameRef) }),
          newExprEString(p, new EString(p.source.path.text, null, null, 0, false, false, NoTomlDateTimeKind.None), -1),
        );
        declaredSymbols.append(new DeclaredSymbol(p.filenameRef, true));
      }
      let dl: Decl[] = [];
      for (let i = 0; i < decls.length; i++) {
        const d = decls[i];
        const it4 = d;
        const old = it4.copy();
        it4.become(Decl.initial());
        dl.push(old);
      }
      const partStmts = fixedOf([
        new Stmt(-1, { kind: StmtTag.SLocal, value: new SLocal(LocalKind.KVar, fixedOf(dl), false, LocalOrigin.Normal) }),
      ]);
      before.push(new Part(partStmts, NO_SCOPES, [], declaredSymbols, new IntMap<Use>(), null, false, false, PartTag.DirnameFilename));
      usesDirname = false;
      usesFilename = false;
    }
  }
  // Finalize referenced-export tracking for `import("str")` /
  // `require("str")`. Several namespace refs may exist for one import
  // record (the synthetic ref from `transpose_import` plus a
  // `const ns = …` / `.then(ns => …)` / `{...rest}` local). A record is
  // fully tracked only when *every* such ref had all its uses accounted
  // for (`use_count_estimate == 0`); the alias set is the union across
  // them. Untracked records get no entry and keep every export.
  if (p.importsToConvertFromDynamicImport.length !== 0) {
    const byRecord = new IntMap<PerRecord>();
    // A namespace ref is listed once per registration and once per
    // destructure of it; its alias map only needs one walk.
    const seenNamespace = new Set<string>();
    for (let i = 0; i < p.importsToConvertFromDynamicImport.length; i++) {
      const d = p.importsToConvertFromDynamicImport[i];
      const nsRef = d.namespace.ref;
      const { importRecordId, scope } = d;
      const symbol = p.symbols[innerIndex(nsRef)];
      // `must_not_be_renamed` / `contains_direct_eval` cover
      // direct `eval()` (or `with`) in scope, which can read the
      // namespace by name without a tracked property access. A
      // linked symbol was merged with another declaration (a
      // hoisted `var`, a parameter), so its own use count says
      // nothing.
      const tracked = p.namespaceTrackedUses.get(keyOfRef(nsRef)) ?? 0;
      // A source-visible local escapes when it has uses nobody
      // accounted for; the synthetic per-`import()` ref (never
      // referenced in source) escapes when its one consumer did not.
      const escaped =
        (p.dynamicImportNamespaceLocals.has(keyOfRef(nsRef))
          ? symbol.useCountEstimate > tracked || tracked === 0xffffffff
          : tracked === 0) ||
        symbol.mustNotBeRenamed() ||
        symbol.hasLink() ||
        (scope !== null && scope.containsDirectEval) ||
        p.dynamicImportEscapedRecords.has(importRecordId);
      const entry = byRecord.entry(importRecordId, PerRecord.initial());
      if (!entry.found) byRecord.values[entry.index].become(PerRecord.initial());
      const rec = byRecord.values[entry.index];
      rec.escaped ||= escaped;
      if (rec.escaped || wasIn(seenNamespace, `${keyOfRef(nsRef)} ${importRecordId}`)) continue;
      const map = p.importItemsForNamespace.get(keyOfRef(nsRef));
      if (map === null) continue;
      for (let i2 = 0; i2 < Math.min(map.keys.length, map.values.length); i2++) {
        const key = map.keys[i2];
        const locRef = map.values[i2];
        const local = locRef.ref;
        // A destructured local that is never read does not keep
        // its export alive — unless it was merged with another
        // declaration or a direct `eval` can read it by name.
        if (isValidRef(local)) {
          const symbol2 = p.symbols[innerIndex(local)];
          if (symbol2.useCountEstimate === 0 && !symbol2.hasLink() && !symbol2.mustNotBeRenamed()) continue;
        }
        const alias = key;
        rec.aliases.push(alias);
        const isRequireMarker2 = importRecordId < p.importRecords.length && isRequireMarker(p.importRecords[importRecordId], key);
        // A read off `ns` (an item already), or a local a pattern
        // binds. Assigning to either, or reaching the local through
        // a hoisting merge or a direct `eval`, keeps the read as
        // written.
        let isItem = false;
        if (
          isValidRef(local) &&
          !isRequireMarker2 &&
          (p.isImportItem.has(keyOfRef(local)) || p.dynamicImportDestructuredLocals.has(keyOfRef(local))) &&
          !p.symbols[innerIndex(nsRef)].hasBeenAssignedTo()
        ) {
          const it3 = p.dynamicImportNamespaceLocals.get(keyOfRef(nsRef));
          if (it3 === null || it3.length === 1) {
            const symbol2 = p.symbols[innerIndex(local)];
            if (!symbol2.hasBeenAssignedTo() && !symbol2.hasLink() && !symbol2.mustNotBeRenamed() && !p.namedImports.has(keyOfRef(local)))
              isItem = true;
          }
        }
        if (isItem) {
          rec.items.push(new DynamicImportItem(local, alias, nsRef));
        } else {
          rec.needsValue = true;
        }
      }
    }
    const end = byRecord.size;
    for (let i = 0; i < end; i++) {
      const importRecordId = byRecord.keys[i];
      const rec = byRecord.values[i];
      if (rec.escaped) continue;
      rec.aliases.sort((a, b) => orderOf(a, b));
      dedup(rec.aliases, (a, b) => isSame(a, b));
      const aliases = fixedOf(rec.aliases);
      const items = fixedOf(rec.items);
      p.dynamicImportAliases.set(
        importRecordId,
        new DynamicImportUse(aliases, items, rec.needsValue || p.dynamicImportNeedsObject.has(importRecordId)),
      );
    }
  }
  // This is a workaround for broken module environment checks in packages like lodash-es
  // https://github.com/lodash/lodash/issues/5660
  let forceEsm: boolean = false;
  if (shouldUnwrapCommonjsToEsm(p)) {
    if (p.importsToConvertFromRequire.length !== 0) {
      for (let i = 0; i < p.importsToConvertFromRequire.length; i++) {
        const deferredImport = p.importsToConvertFromRequire[i];
        const { ref: nsRef, loc: nsLoc } = deferredImport.namespace;
        const importRecordId = deferredImport.importRecordId;
        p.moduleScope.generated.push(nsRef);
        const stmt = new Stmt(nsLoc, {
          kind: StmtTag.SImport,
          value: new SImport(nsRef, null, NO_CLAUSE_ITEMS, nsLoc, importRecordId, false, false),
        });
        const declaredSymbols = new DeclaredSymbolList();
        declaredSymbols.append(new DeclaredSymbol(nsRef, true));
        before.push(
          new Part(
            fixedOf([stmt]),
            NO_SCOPES,
            [],
            declaredSymbols,
            new IntMap<Use>(),
            null,
            true,
            false,
            PartTag.ImportToConvertFromRequire,
          ),
        );
      }
    }
    if (p.commonjsNamedExports.size > 0) {
      const exportNamesLen = p.commonjsNamedExports.keys.length;
      const firstExportRefLoc = p.commonjsNamedExports.values[0].locRef.loc;
      const exportRefsLen = p.commonjsNamedExports.values.length;
      breakOptimize: {
        if (!p.commonjsNamedExportsDeoptimized) {
          let needsDeclCount: usize = 0;
          for (const exportRef of p.commonjsNamedExports.values) needsDeclCount += exportRef.needsDecl ? 1 : 0;
          // This is a workaround for packages which have broken ESM checks
          // If they never actually assign to exports.foo, only check for it
          // and the package specifies type "module"
          // and the package uses ESM syntax
          // We should just say
          // You're ESM and lying about it.
          if (p.options.moduleType === ModuleType.Esm || p.hasEsModuleSyntax) {
            if (needsDeclCount === exportNamesLen) {
              forceEsm = true;
              break breakOptimize;
            }
          }
          if (needsDeclCount > 0 || p.hasTopLevelFunctionMergedWithVar) {
            p.symbols[innerIndex(p.exportsRef)].useCountEstimate += exportRefsLen >>> 0;
            deoptimizeCommonjsNamedExports(p);
          } else if (p.symbols[innerIndex(p.moduleRef)].useCountEstimate > p.moduleExportsRewriteCount) {
            // `module.constructor` and other uses of `module` need the wrapper.
            deoptimizeCommonjsNamedExports(p);
          }
        }
      }
      if (!p.commonjsNamedExportsDeoptimized && p.esmExportKeyword.len === 0) {
        p.esmExportKeyword = p.esmExportKeyword.withLoc(firstExportRefLoc);
        p.esmExportKeyword = p.esmExportKeyword.withLen(5);
      }
    }
  }
  if (parts.length < 4 && parts.length > 0 && p.options.features.unwrapCommonjsToEsm) {
    let stmtAndPart: StmtAndPart | null;
    brk: {
      let found: StmtAndPart | null = null;
      for (let partIdx = 0; partIdx < parts.length; partIdx++) {
        const part = parts[partIdx];
        for (const s of part.stmts) {
          const data = s.data;
          if (data.kind === StmtTag.SComment || data.kind === StmtTag.SDirective || data.kind === StmtTag.SEmpty) continue;
          // If we already found a non-trivial statement, there's more than one
          if (found !== null) {
            stmtAndPart = null;
            break brk;
          }
          found = new StmtAndPart(s, partIdx);
        }
      }
      stmtAndPart = found;
    }
    if (stmtAndPart !== null) {
      const stmt = stmtAndPart.stmt;
      const part = parts[stmtAndPart.partIdx];
      if (p.symbols[innerIndex(p.moduleRef)].useCountEstimate === 1) {
        const data = stmt.data;
        if (data.kind === StmtTag.SExpr) {
          const sExpr = data.value;
          const value = sExpr.value;
          const data2 = value.data;
          if (data2.kind === ExprTag.EBinary) {
            const bin = data2.value;
            const { left, right } = bin;
            if (bin.op === OpCode.BinAssign) {
              const data3 = left.data;
              if (data3.kind === ExprTag.EDot && isText(data3.value.name, "exports")) {
                const d = data3.value;
                const data4 = d.target.data;
                if (data4.kind === ExprTag.EIdentifier && isSameRef(data4.value, p.moduleRef)) {
                  let redirectImportRecordIndex: u32 | null;
                  innerBrk: {
                    // general case:
                    //
                    //      module.exports = require("foo");
                    //
                    const data5 = right.data;
                    if (data5.kind === ExprTag.ERequireString) {
                      const req = data5.value;
                      redirectImportRecordIndex = req.importRecordIndex;
                      break innerBrk;
                    }
                    // special case: a module for us to unwrap
                    //
                    //      module.exports = require("react/jsx-runtime")
                    //                       ^ was converted into:
                    //
                    //      import * as Foo from 'bar';
                    //      module.exports = Foo;
                    //
                    // This is what fixes #3537
                    const data6 = right.data;
                    if (data6.kind === ExprTag.EIdentifier) {
                      const id2 = data6.value;
                      if (
                        p.importRecords.length === 1 &&
                        p.importsToConvertFromRequire.length === 1 &&
                        isSameRef(p.importsToConvertFromRequire[0].namespace.ref, id2)
                      ) {
                        // We know it's 0 because there is only one import in the whole file
                        // so that one import must be the one we're looking for
                        redirectImportRecordIndex = 0;
                        break innerBrk;
                      }
                    }
                    redirectImportRecordIndex = null;
                  }
                  if (redirectImportRecordIndex !== null && !p.options.isEntryPoint) {
                    part.symbolUses = new IntMap<Use>();
                    const moveToBabyList = p.importRecords.splice(0);
                    const old = p.namedImports;
                    p.namedImports = new IntMap<NamedImport>();
                    const old2 = p.namedExports;
                    p.namedExports = new BytesMap<NamedExport>();
                    const ast = Ast.emptyIn();
                    ast.importRecords = moveToBabyList;
                    ast.namedImports = old;
                    ast.namedExports = old2;
                    ast.redirectImportRecordIndex = redirectImportRecordIndex;
                    return { kind: ParseResultKind.Ast, value: ast };
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  // `checkDCE(); module.exports = require('./cjs/...')` (react-dom/index.js in production).
  // The unwrapped require() is already an `import * as ns`, so `export * from` replaces
  // the assignment and the file needs no wrapper (`convert_stmts_for_chunk` undoes it).
  if (
    p.options.features.unwrapCommonjsToEsm &&
    p.unwrapAllRequires &&
    !p.options.isEntryPoint &&
    !p.hasEsModuleSyntax &&
    p.commonjsNamedExports.size === 0 &&
    !p.hasTopLevelReturn &&
    !p.hasWithScope &&
    !p.hasTopLevelFunctionMergedWithVar &&
    p.symbols[innerIndex(p.moduleRef)].useCountEstimate === 1 &&
    p.symbols[innerIndex(p.exportsRef)].useCountEstimate === 0
  ) {
    let found: ModuleExportsOfNamespace | null;
    search: {
      for (let partIdx = 0; partIdx < parts.length; partIdx++) {
        const part = parts[partIdx];
        for (let stmtIdx = 0; stmtIdx < part.stmts.length; stmtIdx++) {
          const stmt = part.stmts[stmtIdx];
          const data = stmt.data;
          if (data.kind !== StmtTag.SExpr) continue;
          const sExpr = data.value;
          const value = sExpr.value;
          const data2 = value.data;
          const [leading, assign]: [Expr | null, Expr] =
            data2.kind === ExprTag.EBinary && data2.value.op === OpCode.BinComma ? [data2.value.left, data2.value.right] : [null, value];
          const data3 = assign.data;
          if (data3.kind !== ExprTag.EBinary) continue;
          const bin2 = data3.value;
          let holds3 = bin2.op !== OpCode.BinAssign;
          if (!holds3) {
            let holds2 = false;
            const data4 = bin2.left.data;
            let holds = false;
            if (data4.kind === ExprTag.EDot && isText(data4.value.name, "exports")) {
              const d = data4.value;
              const data5 = d.target.data;
              if (data5.kind === ExprTag.EIdentifier && isSameRef(data5.value, p.moduleRef)) holds = true;
            }
            if (!holds) holds2 = true;
            holds3 = holds2;
          }
          if (holds3) continue;
          const data6 = bin2.right.data;
          if (data6.kind !== ExprTag.EIdentifier) continue;
          const id2 = data6.value;
          let deferred: View<DeferredImportNamespace> | null = null;
          for (const x of p.importsToConvertFromRequire) {
            if (isSameRef(x.namespace.ref, id2)) {
              deferred = x;
              break;
            }
          }
          if (deferred === null) continue;
          found = new ModuleExportsOfNamespace(partIdx, stmtIdx, leading, assign.loc, id2, deferred.importRecordId);
          break search;
        }
      }
      found = null;
    }
    if (found !== null) {
      const part = parts[found.partIdx];
      const stmtLoc = part.stmts[found.stmtIdx].loc;
      // Like `s_export_star`: the export star declares its own namespace symbol.
      const name = loadNameFromRef(p, found.namespaceRef);
      const exportStarRef = newSymbol(p, SymbolKind.Other, name);
      p.moduleScope.generated.push(exportStarRef);
      part.declaredSymbols.append(new DeclaredSymbol(exportStarRef, true));
      const oldStmts = part.stmts;
      const newStmts: Stmt[] = [];
      append(newStmts, fixedOf(oldStmts, 0, found.stmtIdx));
      const leading = found.leading;
      if (leading !== null) newStmts.push(new Stmt(stmtLoc, { kind: StmtTag.SExpr, value: new SExpr(leading, false) }));
      newStmts.push(
        new Stmt(found.assignLoc, { kind: StmtTag.SExportStar, value: new SExportStar(exportStarRef, null, found.importRecordIndex) }),
      );
      append(newStmts, fixedOf(oldStmts, found.stmtIdx + 1));
      part.stmts = fixedOf(newStmts);
      // The assignment was the only use of `module` and one use of `ns`.
      part.symbolUses.delete(keyOfRef(p.moduleRef));
      p.symbols[innerIndex(p.moduleRef)].useCountEstimate = 0;
      const at = part.symbolUses.indexOf(keyOfRef(found.namespaceRef));
      if (at >= 0 && useCountEstimate(part.symbolUses.values[at]) > 1) {
        part.symbolUses.values[at] = useSubtract(part.symbolUses.values[at], 1);
      } else {
        part.symbolUses.delete(keyOfRef(found.namespaceRef));
      }
      const nsSymbol = p.symbols[innerIndex(found.namespaceRef)];
      nsSymbol.useCountEstimate = Math.max(nsSymbol.useCountEstimate - 1, 0);
      let nsIsUnused = false;
      if (nsSymbol.useCountEstimate === 0) {
        const it2 = p.importItemsForNamespace.get(keyOfRef(found.namespaceRef));
        if (it2 === null || it2.size <= 0) nsIsUnused = true;
      }
      if (nsIsUnused) {
        const namespaceRef = found.namespaceRef;
        const i = before.findIndex(
          beforePart =>
            beforePart.tag === PartTag.ImportToConvertFromRequire &&
            beforePart.declaredSymbols.refs.some(declared => isSameRef(declared, namespaceRef)),
        );
        if (i >= 0) removed(before, i);
      }
      if (p.esmExportKeyword.len === 0) {
        p.esmExportKeyword = p.esmExportKeyword.withLoc(stmtLoc);
        p.esmExportKeyword = p.esmExportKeyword.withLen(5);
      }
    }
  }
  // Analyze cross-part dependencies for tree shaking and code splitting.
  // The if/else-if/else-match below exhaustively assigns this on every path.
  let exportsKind: ExportsKind;
  const exportsRefUsageCount = p.symbols[innerIndex(p.exportsRef)].useCountEstimate;
  const usesExportsRef = exportsRefUsageCount > 0;
  if (usesExportsRef && p.commonjsNamedExports.size > 0 && !forceEsm) deoptimizeCommonjsNamedExports(p);
  const usesModuleRef = p.symbols[innerIndex(p.moduleRef)].useCountEstimate > 0;
  let wrapMode: WrapMode = WrapMode.None;
  // Checked after `to_ast`, which marks TypeScript type-only imports unused.
  let rejectImportStatements: boolean = false;
  if (isDeoptimizedCommonjs(p)) {
    exportsKind = ExportsKind.Cjs;
  } else if (p.esmExportKeyword.len > 0 || p.topLevelAwaitKeyword.len > 0) {
    exportsKind = ExportsKind.Esm;
  } else if (usesExportsRef || usesModuleRef || p.hasTopLevelReturn || p.hasWithScope) {
    exportsKind = ExportsKind.Cjs;
    if (p.options.features.commonjsAtRuntime) {
      wrapMode = WrapMode.BunCommonjs;
      rejectImportStatements = true;
    }
  } else {
    if (p.options.moduleType === ModuleType.Cjs) {
      // Use ESM if the file has ES module syntax (import)
      if (p.hasEsModuleSyntax) {
        exportsKind = ExportsKind.Esm;
      } else {
        exportsKind = ExportsKind.Cjs;
      }
    } else if (p.options.moduleType === ModuleType.Esm) {
      exportsKind = ExportsKind.Esm;
    } else {
      // Divergence from esbuild and Node.js: we default to ESM
      // when there are no exports.
      //
      // However, this breaks certain packages.
      // For example, the checkpoint-client used by
      // Prisma does an eval("__dirname") but does not export
      // anything.
      //
      // If they use an import statement, we say it's ESM because that's not allowed in CommonJS files.
      let usesAnyImportStatements: boolean;
      brk: {
        for (const importRecord of p.importRecords) {
          if ((importRecord.flags & (IMPORT_RECORD_FLAGS_IS_INTERNAL | IMPORT_RECORD_FLAGS_IS_UNUSED)) !== 0) continue;
          if (importRecord.kind === ImportKind.Stmt) {
            usesAnyImportStatements = true;
            break brk;
          }
        }
        usesAnyImportStatements = false;
      }
      if (usesAnyImportStatements) {
        exportsKind = ExportsKind.Esm;
      } else if (
        p.symbols[innerIndex(p.requireRef)].useCountEstimate > 0 ||
        usesDirname ||
        usesFilename ||
        (!p.options.bundle && p.moduleScope.strictMode === StrictModeKind.ExplicitStrictMode)
      ) {
        exportsKind = ExportsKind.Cjs;
      } else {
        // If unknown, we default to ESM
        exportsKind = ExportsKind.Esm;
      }
    }
    if (exportsKind === ExportsKind.Cjs && p.options.features.commonjsAtRuntime) wrapMode = WrapMode.BunCommonjs;
  }
  if (rejectImportStatements) {
  }
  // Glob imports go before the file's own imports, whether or not they're lowered.
  const importsAfterHoistedMocks2 = importsAfterHoistedMocks;
  // Handle dirname and filename at runtime.
  //
  // If we reach this point, it means:
  //
  // 1) we are building an ESM file that uses __dirname or __filename
  // 2) we are targeting bun's runtime.
  // 3) we are not bundling.
  //
  if (exportsKind === ExportsKind.Esm && (usesDirname || usesFilename)) {
    const count = (usesDirname ? 1 : 0) + (usesFilename ? 1 : 0);
    const declaredSymbols = new DeclaredSymbolList();
    const decls = madeFixed(count, (unused: usize): Decl => Decl.initial());
    if (usesDirname) {
      // var __dirname = import.meta
      const importMeta = newExprEImportMeta(p, -1);
      decls[0] = new Decl(
        new Binding(-1, { kind: BindingTag.BIdentifier, value: new BIdentifier(p.dirnameRef) }),
        newExprEDot(p, new EDot(importMeta, BYTES_DIR, -1, NoOptionalChain.None, false, CallUnwrap.Never, false), -1),
      );
      declaredSymbols.append(new DeclaredSymbol(p.dirnameRef, true));
    }
    if (usesFilename) {
      // var __filename = import.meta.path
      const importMeta = newExprEImportMeta(p, -1);
      decls[usesDirname ? 1 : 0] = new Decl(
        new Binding(-1, { kind: BindingTag.BIdentifier, value: new BIdentifier(p.filenameRef) }),
        newExprEDot(p, new EDot(importMeta, BYTES_PATH, -1, NoOptionalChain.None, false, CallUnwrap.Never, false), -1),
      );
      declaredSymbols.append(new DeclaredSymbol(p.filenameRef, true));
    }
    let dl: Decl[] = [];
    for (let i = 0; i < decls.length; i++) {
      const d = decls[i];
      const it4 = d;
      const old = it4.copy();
      it4.become(Decl.initial());
      dl.push(old);
    }
    const partStmts = fixedOf([
      new Stmt(-1, { kind: StmtTag.SLocal, value: new SLocal(LocalKind.KVar, fixedOf(dl), false, LocalOrigin.Normal) }),
    ]);
    before.push(new Part(partStmts, NO_SCOPES, [], declaredSymbols, new IntMap<Use>(), null, false, false, PartTag.DirnameFilename));
  }
  if (exportsKind === ExportsKind.Esm && p.commonjsNamedExports.size > 0 && !p.unwrapAllRequires && !forceEsm)
    exportsKind = ExportsKind.EsmWithDynamicFallbackFromCjs;
  // Must run before the globals' import record is added below, because only `bun test` adds it.
  const usesTestApi2 = asksUsesTestApi && usesTestApi(p);
  const importsVitest2 = usesTestApi2 && importsVitest(p);
  // Auto inject jest globals into the test file
  outer: {
    if (!p.options.features.injectJestGlobals) break outer;
    // A file that imports a test module keeps any global that a script put on `globalThis` itself.
    const leftAlone = p.importRecords.some(record => isTestModule(record.path.text)) ? p.options.features.ownTestGlobals : 0;
    const used: [Bytes, SymbolRef][] = [];
    const end = Math.min(JEST_GLOBALS.length, p.jest.refs.length);
    for (let at = 0; at < end; at++) {
      const global = p.jest.refs[at];
      if ((leftAlone & ((1 << at) >>> 0)) >>> 0 === 0 && isValidRef(global) && p.symbols[innerIndex(global)].useCountEstimate > 0) {
        const used2: [Bytes, SymbolRef] = [JEST_GLOBALS[at], p.jest.refs[at]];
        used.push(used2);
      }
    }
    let importPath: string;
    if (hasGlobalsOfVitest(p)) {
      retain(used, nameOf => {
        const name = nameOf[0];
        return !Jest.isOfBunOnly(display(name));
      });
      importPath = "vitest";
    } else {
      retain(used, nameOf => {
        const name = nameOf[0];
        return !Jest.isOfVitestOnly(display(name));
      });
      importPath = "bun:test";
    }
    if (used.length === 0) break outer;
    p.didApplyTestFeature = true;
    const declaredSymbols = new DeclaredSymbolList();
    // For CommonJS modules, use require instead of import
    if (exportsKind === ExportsKind.Cjs) {
      const importRecordId = addImportRecord(p, ImportKind.Require, -1, bytesOf(importPath));
      // Create object binding pattern for destructuring
      const properties: BProperty[] = [];
      for (const r of used) {
        const [symbolName, r2] = r;
        const key = newExprEString(p, new EString(symbolName, null, null, 0, false, false, NoTomlDateTimeKind.None), -1);
        const value = new Binding(-1, { kind: BindingTag.BIdentifier, value: new BIdentifier(r2) });
        properties.push(new BProperty(ENUM_SET_PROPERTY_NONE, key, value, null));
        declaredSymbols.append(new DeclaredSymbol(r2, true));
      }
      const properties2 = fixedOf(properties);
      // Create: const { test, expect, ... } = require("bun:test")
      const binding = new Binding(-1, { kind: BindingTag.BObject, value: new BObject(properties2, false, -1) });
      const value = newExprERequireString(p, new ERequireString(importRecordId, 0xffffffff), -1);
      let decls: Decl[] = [];
      decls.push(new Decl(binding, value));
      const localStmt = new Stmt(-1, {
        kind: StmtTag.SLocal,
        value: new SLocal(LocalKind.KConst, fixedOf(decls), false, LocalOrigin.Normal),
      });
      const partStmts = fixedOf([localStmt]);
      before.push(
        new Part(partStmts, NO_SCOPES, [importRecordId], declaredSymbols, new IntMap<Use>(), null, false, false, PartTag.BunTest),
      );
    } else {
      const importRecordId = addImportRecord(p, ImportKind.Stmt, -1, bytesOf(importPath));
      // For ESM modules, use import statement
      const clauses: ClauseItem[] = [];
      for (const r of used) {
        const [symbolName, r2] = r;
        clauses.push(new ClauseItem(symbolName, -1, new LocRef(-1, r2), NOTHING));
        declaredSymbols.append(new DeclaredSymbol(r2, true));
      }
      const clauses2 = fixedOf(clauses);
      const namespaceRef = declareSymbol(p, SymbolKind.Unbound, -1, BYTES_BUN_TEST_IMPORT_NAMESPACE_FOR_INTERNAL_USE_ONLY);
      const importStmt = new Stmt(-1, {
        kind: StmtTag.SImport,
        value: new SImport(namespaceRef, null, clauses2, -1, importRecordId, false, false),
      });
      const partStmts = fixedOf([importStmt]);
      before.push(
        new Part(partStmts, NO_SCOPES, [importRecordId], declaredSymbols, new IntMap<Use>(), null, false, false, PartTag.BunTest),
      );
    }
  }
  if (p.hasCalledRuntime) {
    const runtimeImports = p.runtimeImports.used();
    const i = runtimeImports.length;
    if (i > 0 && wrapMode === WrapMode.BunCommonjs) {
      generateRuntimeRequireStmt(p, runtimeImports.subarray(0, i), before);
    } else if (i > 0) {
      const items2 = runtimeImports.subarray(0, i);
      const imports: [Bytes, SymbolRef][] = [];
      for (const x of items2) {
        const symbol = p.runtimeImports.get(x)!;
        imports.push([RUNTIME_NAMES[x], symbol]);
      }
      generateImportStmt(p, BYTES_BUN_COLON_WRAP, fixedOf(imports), before, null, BYTES_IMPORT_, true, PartTag.Runtime);
    }
  }
  // handle new way to do automatic JSX imports which fixes symbol collision issues
  if (p.options.jsx.parse && p.options.features.autoImportJsx && p.options.jsx.runtime === JSXRuntime.Automatic) {
    // `generate_import_stmt` takes `import_path: &'a [u8]`, so the Pragma-owned `Box<[u8]>`
    // paths are copied into the bump arena.
    const importSource = p.options.jsx.getImportSource();
    const packageName = p.options.jsx.packageName;
    const withSymbols = (names: Fixed<Bytes>): [Bytes, SymbolRef][] => {
      const items: [Bytes, SymbolRef][] = [];
      for (const x of names) items.push([x, p.jsxImports.get(x)!]);
      return items;
    };
    const buf: Bytes[] = [NOTHING, NOTHING, NOTHING];
    const runtimeImports = withSymbols(p.jsxImports.runtimeImportNames(fixedOf(buf)));
    const sourceImports = withSymbols(p.jsxImports.sourceImportNames());
    if (runtimeImports.length !== 0)
      generateImportStmt(p, importSource, fixedOf(runtimeImports), before, null, NOTHING, false, PartTag.JsxImport);
    if (sourceImports.length !== 0)
      generateImportStmt(p, packageName, fixedOf(sourceImports), before, null, NOTHING, false, PartTag.JsxImport);
  }
  if (p.chaiImports.length !== 0) {
    const chaiImportsFresh = chaiImportsDefault();
    const chaiImports = p.chaiImports;
    p.chaiImports = chaiImportsFresh;
    generateImportStmt(p, BYTES_CHAI, fixedOf(chaiImports), before, null, BYTES_IMPORT_, false, PartTag.None);
  }
  appendHoistedMocks(p, before, hoistedMocks, importsAfterHoistedMocks2, exportsKind);
  if (before.length !== 0 || after.length !== 0) {
    // Single up-front reserve; the inner
    // reserve() calls in prepend_from / append become no-ops.
    prepend(parts, before);
    moveAll(parts, after);
  }
  const ast = toAst(p, parts, exportsKind, wrapMode, hashbang, directives);
  ast.isChangedForTests = p.didApplyTestFeature;
  if (rejectImportStatements) {
    // An empty range marks a parser-generated record, like the JSX runtime import.
    let importRecord: ImportRecord | null = null;
    for (const x of ast.importRecords) {
      if (
        (x.flags & (IMPORT_RECORD_FLAGS_IS_INTERNAL | IMPORT_RECORD_FLAGS_IS_UNUSED)) === 0 &&
        x.kind === ImportKind.Stmt &&
        !x.range.isEmpty()
      ) {
        importRecord = x;
        break;
      }
    }
    if (importRecord !== null) {
      const notes: MsgData[] = [];
      const v = new Vec8();
      v.addUtf8(`Try require(${quoted(importRecord.path.text)}) instead`);
      notes.push(new MsgData(display(v.finish()), null));
      if (usesModuleRef)
        notes.push(
          new MsgData(display(BYTES_THIS_SPACE_FILE_SPACE_IS_SPACE_COMMONJS_SPACE_BECAUSE_SPACE_27_MODULE_27_SPACE_WAS_SPACE_USED), null),
        );
      if (usesExportsRef)
        notes.push(
          new MsgData(display(BYTES_THIS_SPACE_FILE_SPACE_IS_SPACE_COMMONJS_SPACE_BECAUSE_SPACE_27_EXPORTS_27_SPACE_WAS_SPACE_USED), null),
        );
      if (p.hasTopLevelReturn)
        notes.push(
          new MsgData(
            display(BYTES_THIS_SPACE_FILE_SPACE_IS_SPACE_COMMONJS_SPACE_BECAUSE_SPACE_TOP_MINUS_LEVEL_SPACE_RETURN_SPACE_WAS_SPACE_USED),
            null,
          ),
        );
      if (p.hasWithScope)
        notes.push(
          new MsgData(
            display(
              BYTES_THIS_SPACE_FILE_SPACE_IS_SPACE_COMMONJS_SPACE_BECAUSE_SPACE_A_SPACE_22_WITH_22_SPACE_STATEMENT_SPACE_IS_SPACE_USED,
            ),
            null,
          ),
        );
      const it2 = p.source;
      const items: MsgData[] = [];
      for (const x of notes) items.push(x);
      p.log.errorWithNotes(it2, importRecord.range, "Cannot use import statement with CommonJS-only features", items);
    }
  }
  // If there were errors during to_ast, also halt here
  if (p.log.errors > origErrorCount) throw new ThrownFailure(Failure.SyntaxError);
  return { kind: ParseResultKind.Ast, value: ast };
}
