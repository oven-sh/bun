import { fixedOf, u64 } from "dough";
import { NOTHING, Vec8, bytesOf, display, isText, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { truncate, unreachable } from "../rust/core.ts";
import { wyhash } from "../hash/wyhash.ts";
import { BytesMap } from "../rust/maps.ts";
import { removed, shortened } from "../rust/rows.ts";
import { Failure, ThrownFailure, attemptFailure } from "./base/failure.ts";
import { MOST_INNER, NO_REF, RefTag, innerIndex, isValidRef, keyOfRef, newRef } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { MsgData } from "./base/log.ts";
import { Member } from "./base/members.ts";
import { truncatedHash } from "./by-hand.ts";
import { PathName } from "./base/path.ts";
import { validIdentifier } from "./base/text.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { INVALID_CHUNK_INDEX, INVALID_NESTED_SCOPE_SLOT, Sym, SymbolKind } from "./ast-symbol.ts";
import { ImportRecordTag, isTestModule } from "./ast-import-record.ts";
import { mockApiFromExportName } from "./lower-hoist-test-mocks.ts";
import { LocalKind, SImport } from "./ast-s.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { Decl } from "./ast-g.ts";
import { ImportKind, Location, SOURCE_RANGE_NONE, SourceRange, locToNullable } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { Loader } from "./ast-loader.ts";
import { rangeOfIdentifier503 } from "./parser-lexer-5.ts";
import { MacroRefData, chaiImportsName, outputFormatIsEsm } from "./parser-parser.ts";
import { ParsePassSymbolUse, ParsedPath, StrictModeFeature } from "./parser-parser-2.ts";
import { TSMemberDataKind, TSNamespaceMember, TSNamespaceScope } from "./ast-ts.ts";
import { P } from "./parser-p.ts";
import { loadNameFromRef } from "./parser-p-3.ts";
import { addImportRecord, declareSymbol } from "./parser-p-8.ts";
import { ImportItemStatus, LocRef, StrictModeKind } from "./ast-nodes.ts";
import { Scope } from "./ast-scope.ts";
import {
  IMPORT_RECORD_FLAGS_IS_INTERNAL,
  IMPORT_RECORD_FLAGS_IS_UNUSED,
  IMPORT_RECORD_FLAGS_PHASE_DEFER,
  IMPORT_RECORD_FLAGS_WAS_ORIGINALLY_BARE_IMPORT,
} from "./tables.ts";

const BYTES_MACRO = bytesOf("macro");
const BYTES_DEFAULT = bytesOf("default");
const BYTES_DELETE_SPACE_OF_SPACE_A_SPACE_BARE_SPACE_IDENTIFIER = bytesOf("Delete of a bare identifier");
const BYTES_WITH_SPACE_STATEMENTS = bytesOf("With statements");
const BYTES_ALL_SPACE_CODE_SPACE_INSIDE_SPACE_A_SPACE_CLASS_SPACE_IS_SPACE_IMPLICITLY_SPACE_IN_SPACE_STRICT_SPACE_MODE = bytesOf(
  "All code inside a class is implicitly in strict mode",
);
const BYTES_STRICT_SPACE_MODE_SPACE_IS_SPACE_TRIGGERED_SPACE_BY_SPACE_A_SPACE_22_USE_SPACE_STRICT_22_SPACE_DIRECTIVE = bytesOf(
  'Strict mode is triggered by a "use strict" directive',
);

export function processImportStatement(p: P, stmt: SImport, path: ParsedPath, loc: Loc, wasOriginallyBareImport: boolean): Stmt {
  const isMacro = path.isMacro || startsWithText(path.text, "macro:");
  const stmt2 = stmt;
  if (isMacro) {
    const id = addImportRecord(p, ImportKind.Stmt, path.loc, path.text);
    p.importRecords[id].path = p.importRecords[id].path.withNamespace(BYTES_MACRO);
    p.importRecords[id].flags |= IMPORT_RECORD_FLAGS_IS_UNUSED;
    const nameLoc = stmt2.defaultName;
    if (nameLoc !== null) {
      const name = loadNameFromRef(p, nameLoc.ref);
      const ref = declareSymbol(p, SymbolKind.Other, nameLoc.loc, name);
      p.isImportItem.set(keyOfRef(ref), true);
      const result = p.macro.refs.set(keyOfRef(ref), new MacroRefData(id, BYTES_DEFAULT));
    }
    const star = locToNullable(stmt2.starNameLoc);
    if (star !== null) {
      const name = loadNameFromRef(p, stmt2.namespaceRef);
      const ref = declareSymbol(p, SymbolKind.Other, star, name);
      stmt2.namespaceRef = ref;
      const result = p.macro.refs.set(keyOfRef(ref), new MacroRefData(id, null));
    }
    // arena-owned `StoreSlice<ClauseItem>` valid for parser 'a.
    for (const item of stmt2.items) {
      const name = loadNameFromRef(p, item.name.ref);
      const ref = declareSymbol(p, SymbolKind.Other, item.name.loc, name);
      p.isImportItem.set(keyOfRef(ref), true);
      // `ClauseItem.alias` is an arena-owned `StoreStr` valid for 'a.
      const result = p.macro.refs.set(keyOfRef(ref), new MacroRefData(id, item.alias));
    }
    return new Stmt(loc, { kind: StmtTag.SEmpty });
  }
  // Handle `import { feature } from "bun:bundle"` - this is a special import
  // that provides static feature flag checking at bundle time.
  // We handle it here at parse time (similar to macros) rather than at visit time.
  if (isText(path.text, "bun:bundle")) {
    // Look for the "feature" import and validate specifiers
    // arena-owned `StoreSlice<ClauseItem>` valid for parser 'a;
    // loop body only reads from `item`, so a shared borrow suffices and
    // avoids holding a unique borrow across `&mut self` method calls.
    for (const item of stmt2.items) {
      // In ClauseItem from parseImportClause:
      // - alias is the name from the source module ("feature")
      // - original_name is the local binding name
      // - name.ref is the ref for the local binding
      // `ClauseItem.alias` is an arena-owned `StoreStr` valid for 'a.
      const alias = item.alias;
      if (isText(alias, "feature")) {
        // Check for duplicate imports of feature
        if (isValidRef(p.bundlerFeatureFlagRef)) {
          p.log.errorAt(p.source, item.aliasLoc, '`feature` from "bun:bundle" may only be imported once');
          continue;
        }
        // Declare the symbol and store the ref
        const name = loadNameFromRef(p, item.name.ref);
        const ref = declareSymbol(p, SymbolKind.Other, item.name.loc, name);
        p.bundlerFeatureFlagRef = ref;
      } else {
        p.log.errorAt(p.source, item.aliasLoc, `"bun:bundle" has no export named "${display(alias)}"`);
      }
    }
    // Return empty statement - the import is completely removed
    return new Stmt(loc, { kind: StmtTag.SEmpty });
  }
  let found: BytesMap<Bytes> | null;
  const it = p.options.macroRemap;
  const macroRemap = it !== null && it.size !== 0 && (found = it.get(path.text)) !== null ? found : null;
  stmt2.importRecordIndex = addImportRecord(p, ImportKind.Stmt, path.loc, path.text);
  p.importRecords[stmt2.importRecordIndex].flags = wasOriginallyBareImport
    ? p.importRecords[stmt2.importRecordIndex].flags | IMPORT_RECORD_FLAGS_WAS_ORIGINALLY_BARE_IMPORT
    : p.importRecords[stmt2.importRecordIndex].flags & ~IMPORT_RECORD_FLAGS_WAS_ORIGINALLY_BARE_IMPORT;
  p.importRecords[stmt2.importRecordIndex].flags = stmt2.phaseDefer
    ? p.importRecords[stmt2.importRecordIndex].flags | IMPORT_RECORD_FLAGS_PHASE_DEFER
    : p.importRecords[stmt2.importRecordIndex].flags & ~IMPORT_RECORD_FLAGS_PHASE_DEFER;
  const star = locToNullable(stmt2.starNameLoc);
  if (star !== null) {
    const name = loadNameFromRef(p, stmt2.namespaceRef);
    stmt2.namespaceRef = declareSymbol(p, SymbolKind.Import, star, name);
    if (p.scanOnly && p.typescript) {
      const uses = p.parsePassSymbolUses;
      if (uses !== null) {
        const result = uses.set(name, new ParsePassSymbolUse(false, stmt2.importRecordIndex));
      }
    }
  } else {
    const pathName = PathName.of(path.text);
    const s = new Vec8();
    const result = s.addUtf8(`import_${validIdentifier(pathName.nonUniqueBase())}`);
    const name = s.finish();
    stmt2.namespaceRef = newSymbol(p, SymbolKind.Other, name);
    p.currentScope.generated.push(stmt2.namespaceRef);
  }
  const itemRefs = new BytesMap<LocRef>();
  // arena-owned `StoreSlice<ClauseItem>` valid for parser 'a.
  const countExcludingNamespace = stmt2.items.length + (stmt2.defaultName !== null ? 1 : 0);
  // Even though we allocate ahead of time here
  // we cannot use putAssumeCapacity because a symbol can have existing links
  // those may write to this hash table, so this estimate may be innaccurate
  let remapCount: u32 = 0;
  // Link the default item to the namespace
  const defaultName = stmt2.defaultName;
  if (defaultName !== null) {
    let nameLoc: LocRef = defaultName;
    outer: {
      const name = loadNameFromRef(p, nameLoc.ref);
      const ref = declareSymbol(p, SymbolKind.Import, nameLoc.loc, name);
      nameLoc = nameLoc.withRef(ref);
      stmt2.defaultName = nameLoc;
      p.isImportItem.set(keyOfRef(ref), true);
      // ensure every e_import_identifier holds the namespace
      if (macroRemap !== null) {
        const remappedPath = macroRemap.get(BYTES_DEFAULT);
        if (remappedPath !== null) {
          const newImportId = addImportRecord(p, ImportKind.Stmt, path.loc, remappedPath);
          const result = p.macro.refs.set(keyOfRef(ref), new MacroRefData(newImportId, BYTES_DEFAULT));
          p.importRecords[newImportId].path = p.importRecords[newImportId].path.withNamespace(BYTES_MACRO);
          p.importRecords[newImportId].flags |= IMPORT_RECORD_FLAGS_IS_UNUSED;
          if (p.scanOnly) {
            p.importRecords[newImportId].flags |= IMPORT_RECORD_FLAGS_IS_INTERNAL;
            p.importRecords[newImportId].path = p.importRecords[newImportId].path.withIsDisabled(true);
          }
          stmt2.defaultName = null;
          remapCount++;
          break outer;
        }
      }
      if (p.scanOnly && p.typescript) {
        const uses = p.parsePassSymbolUses;
        if (uses !== null) {
          const result = uses.set(name, new ParsePassSymbolUse(false, stmt2.importRecordIndex));
        }
      }
    }
  }
  let end: usize = 0;
  const itemsSlice = stmt2.items;
  for (let i = 0; i < itemsSlice.length; i++) {
    const item = itemsSlice[i];
    const name = loadNameFromRef(p, item.name.ref);
    const ref = declareSymbol(p, SymbolKind.Import, item.name.loc, name);
    item.name = item.name.withRef(ref);
    p.isImportItem.set(keyOfRef(ref), true);
    // `ClauseItem.alias` is an arena-owned `StoreStr` valid for 'a.
    const alias = item.alias;
    checkForNonBmpCodePoint(p, item.aliasLoc, alias);
    if (p.options.features.injectJestGlobals && isText(path.text, "vitest")) {
      const name2 = chaiImportsName(alias);
      if (name2 !== null) {
        p.chaiImports.push([name2, ref]);
        p.didApplyTestFeature = true;
        continue;
      }
    }
    // ensure every e_import_identifier holds the namespace
    if (macroRemap !== null) {
      const remappedPath = macroRemap.get(alias);
      if (remappedPath !== null) {
        const newImportId = addImportRecord(p, ImportKind.Stmt, path.loc, remappedPath);
        const result = p.macro.refs.set(keyOfRef(ref), new MacroRefData(newImportId, alias));
        p.importRecords[newImportId].path = p.importRecords[newImportId].path.withNamespace(BYTES_MACRO);
        p.importRecords[newImportId].flags |= IMPORT_RECORD_FLAGS_IS_UNUSED;
        if (p.scanOnly) {
          p.importRecords[newImportId].flags |= IMPORT_RECORD_FLAGS_IS_INTERNAL;
          p.importRecords[newImportId].path = p.importRecords[newImportId].path.withIsDisabled(true);
        }
        remapCount++;
        continue;
      }
    }
    if (p.scanOnly && p.typescript) {
      const uses = p.parsePassSymbolUses;
      if (uses !== null) {
        const result = uses.set(name, new ParsePassSymbolUse(false, stmt2.importRecordIndex));
      }
    }
    itemRefs.set(alias, item.name);
    itemsSlice[end] = item;
    end++;
  }
  stmt2.items = shortened(itemsSlice, end);
  // arena-owned `StoreSlice<ClauseItem>` valid for parser 'a.
  if (remapCount > 0 && stmt2.items.length === 0 && stmt2.defaultName === null) {
    p.importRecords[stmt2.importRecordIndex].path = p.importRecords[stmt2.importRecordIndex].path.withNamespace(BYTES_MACRO);
    p.importRecords[stmt2.importRecordIndex].flags |= IMPORT_RECORD_FLAGS_IS_UNUSED;
    if (p.scanOnly) {
      p.importRecords[stmt2.importRecordIndex].path = p.importRecords[stmt2.importRecordIndex].path.withIsDisabled(true);
      p.importRecords[stmt2.importRecordIndex].flags |= IMPORT_RECORD_FLAGS_IS_INTERNAL;
    }
    return new Stmt(loc, { kind: StmtTag.SEmpty });
  }
  if (remapCount > 0) {
    // arena-owned `StoreSlice<ClauseItem>` valid for parser 'a.
    itemRefs.truncate(stmt2.items.length + (stmt2.defaultName !== null ? 1 : 0));
  }
  if (path.importTag !== ImportRecordTag.None || path.loader !== null) validateAndSetImportType(p, path, stmt2);
  if (p.options.features.injectJestGlobals && isTestModule(path.text)) {
    for (const item of stmt2.items) {
      const api = mockApiFromExportName(item.alias);
      if (api !== null) p.importedMockApis.set(keyOfRef(item.name.ref), api);
    }
  }
  // Track the items for this namespace
  p.importItemsForNamespace.set(keyOfRef(stmt2.namespaceRef), itemRefs);
  return new Stmt(loc, { kind: StmtTag.SImport, value: stmt2 });
}

function validateAndSetImportType(p: P, path: ParsedPath, stmt: SImport): void {
  "use cold";
  const loader = path.loader;
  if (loader !== null) {
    p.importRecords[stmt.importRecordIndex].loader = loader;
    if (loader === Loader.Sqlite || loader === Loader.SqliteEmbedded) {
      for (const item of stmt.items) {
        // `ClauseItem.alias` is an arena-owned `StoreStr` valid for 'a.
        const alias = item.alias;
        if (!isText(alias, "default") && !isText(alias, "db")) {
          p.log.errorAt(p.source, item.name.loc, 'sqlite imports only support the "default" or "db" imports');
          break;
        }
      }
    } else if (loader === Loader.File || loader === Loader.Text) {
      for (const item of stmt.items) {
        if (!isText(item.alias, "default")) {
          p.log.errorAt(
            p.source,
            item.name.loc,
            `The "${loader === Loader.File ? "file" : "text"}" loader only supports the "default" import`,
          );
          break;
        }
      }
    }
  } else if (path.importTag === ImportRecordTag.BakeResolveToSsrGraph) {
    p.importRecords[stmt.importRecordIndex].tag = path.importTag;
  }
}

export function createDefaultName(p: P, loc: Loc): LocRef {
  const s = `${p.source.path.name().identifier()}_default`;
  const identifier = bytesOf(s);
  const name = new LocRef(loc, newSymbol(p, SymbolKind.Other, identifier));
  p.currentScope.generated.push(name.ref);
  return name;
}

export function newSymbol(p: P, kind: SymbolKind, identifier: Bytes): SymbolRef {
  const innerIndex = p.symbols.length;
  if (innerIndex > MOST_INNER) throw new ThrownFailure(Failure.OutOfMemory);
  p.symbols.push(new Sym(identifier, null, NO_REF, 0, INVALID_CHUNK_INDEX, INVALID_NESTED_SCOPE_SLOT, kind, ImportItemStatus.None, 0));
  if (p.typescript) p.tsUseCounts.push(0);
  return newRef(innerIndex, p.source.index, RefTag.Symbol);
}

export function discardScopesUpTo(p: P, scopeIndex: usize): void {
  // Remove any direct children from their parent. `StoreRef` is `Copy` and
  // does not borrow `self`, so the immutable iter over `scopes_in_order`
  // can run while `children` is held `&mut` through the handle.
  let cur: Scope = p.currentScope;
  const currentScopePtr = cur;
  const children = cur.children;
  for (let i = scopeIndex; i < p.scopesInOrder.length; i++) {
    const child = p.scopesInOrder[i];
    if (child === null) continue;
    const parent = child.scopeRef().parent;
    if (parent !== null && parent === currentScopePtr) {
      let i2: usize = children.length - 1;
      for (;;) {
        if (children[i2] === child.scope) {
          removed(children, i2);
          break;
        }
        if (i2 === 0) break;
        i2--;
      }
    }
  }
  // Truncate the scope order where we started to pretend we never saw this scope
  truncate(p.scopesInOrder, scopeIndex);
}

export function defineExportedNamespaceBinding(p: P, exportedMembers: BytesMap<TSNamespaceMember>, binding: Binding): void {
  "use cold";
  const data = binding.data;
  switch (data.kind) {
    case BindingTag.BMissing:
      break;
    case BindingTag.BIdentifier: {
      const id = data.value;
      const id2 = id;
      // `Symbol.original_name` is an arena-owned `StoreStr` valid for 'a.
      const name = p.symbols[innerIndex(id2.ref)].originalName;
      const result = exportedMembers.set(name, new TSNamespaceMember(binding.loc, { kind: TSMemberDataKind.Property }));
      p.refToTsNamespaceMember.set(keyOfRef(id2.ref), { kind: TSMemberDataKind.Property });
      break;
    }
    case BindingTag.BObject: {
      const obj = data.value;
      for (const prop of obj.properties) defineExportedNamespaceBinding(p, exportedMembers, prop.value);
      break;
    }
    case BindingTag.BArray: {
      const obj = data.value;
      for (const prop of obj.items) defineExportedNamespaceBinding(p, exportedMembers, prop.binding);
      break;
    }
  }
}

export function forbidInitializers(p: P, decls: Fixed<Decl>, loopType: string, isVar: boolean): void {
  if (decls.length !== 0) {
    if (decls.length === 1) {
      const value = decls[0].value;
      if (value !== null) {
        if (isVar) {
          const data = decls[0].binding.data;
          if (data.kind === BindingTag.BIdentifier) {
            // This is a weird special case. Initializers are allowed in "var"
            // statements with identifier bindings.
            return;
          }
        }
        p.log.errorAt(p.source, value.loc, `for-${loopType} loop variables cannot have an initializer`);
      }
    } else {
      p.log.errorAt(p.source, decls[0].binding.loc, `for-${loopType} loops must have a single declaration`);
    }
  }
}

export function requireInitializers(p: P, KIND: LocalKind, decls: Each<Decl>): void {
  let what: string;
  if (KIND === LocalKind.KAwaitUsing || KIND === LocalKind.KUsing) {
    what = "declaration";
  } else if (KIND === LocalKind.KConst) {
    what = "constant";
  } else {
    unreachable();
  }
  for (const decl of decls) {
    if (decl.value === null) {
      const data = decl.binding.data;
      if (data.kind === BindingTag.BIdentifier) {
        const ident = data.value;
        const r = rangeOfIdentifier503(p.source, decl.binding.loc);
        const identRef = ident.ref;
        const name = p.symbols[innerIndex(identRef)].originalName;
        p.log.error(p.source, r, `The ${what} "${display(name)}" must be initialized`);
      } else {
        p.log.errorAt(p.source, decl.binding.loc, `This ${what} must be initialized`);
      }
    }
  }
}

export function getOrCreateExportedNamespaceMembers(p: P, name: Uint8Array, isExport: boolean, isEnumScope: boolean): TSNamespaceScope {
  "use cold";
  let map: BytesMap<TSNamespaceMember> | null;
  brk: {
    // Merge with a sibling namespace from the same scope
    const existingMember = p.currentScope.members.get(name);
    if (existingMember !== null) {
      const memberData = p.refToTsNamespaceMember.get(keyOfRef(existingMember.ref));
      if (memberData !== null) {
        if (memberData.kind === TSMemberDataKind.Namespace) {
          const ns = memberData.value;
          map = ns;
          break brk;
        }
      }
    }
    // Merge with a sibling namespace from a different scope
    if (isExport) {
      const ns = p.currentScope.tsNamespace;
      if (ns !== null) {
        const exported = ns.exportedMembers;
        const member = exported.get(name);
        if (member !== null) {
          const data = member.data;
          if (data.kind === TSMemberDataKind.Namespace) {
            const m = data.value;
            map = m;
            break brk;
          }
        }
      }
    }
    map = null;
  }
  const exportedMembers = map !== null ? map : new BytesMap<TSNamespaceMember>();
  return new TSNamespaceScope(NO_REF, exportedMembers, new BytesMap<SymbolRef>(), isEnumScope);
}

export function checkForNonBmpCodePoint(p: P, unused: Loc, unused2: Uint8Array): void {}

/** A bundle keeps the "use strict" of the code, and one such error would make the whole bundle unparsable. */
export function markFeatureUnderKeptDirective(p: P, feature: StrictModeFeature, r: SourceRange, detail: Uint8Array): void {
  if (p.options.bundle && p.currentScope.strictMode === StrictModeKind.ExplicitStrictMode) {
    // It adds to the log, and nothing in it fails.
    attemptFailure(() => markStrictModeFeature(p, feature, r, detail));
    return;
  }
}

export function markStrictModeFeature(p: P, feature: StrictModeFeature, r: SourceRange, detail: Uint8Array): void {
  let text: Bytes;
  switch (feature) {
    case StrictModeFeature.DeleteBareName:
      text = BYTES_DELETE_SPACE_OF_SPACE_A_SPACE_BARE_SPACE_IDENTIFIER;
      break;
    case StrictModeFeature.WithStatement:
      text = BYTES_WITH_SPACE_STATEMENTS;
      break;
    case StrictModeFeature.EvalOrArguments: {
      const s = new Vec8();
      const result = s.addUtf8(`Declarations with the name "${display(detail)}"`);
      text = s.finish();
      break;
    }
    case StrictModeFeature.ReservedWord: {
      const s = new Vec8();
      const result = s.addUtf8(`"${display(detail)}" is a reserved word and`);
      text = s.finish();
      break;
    }
  }
  const scope = p.currentScope;
  if (isStrictMode(p)) {
    let why: Bytes = NOTHING;
    let where: SourceRange = SOURCE_RANGE_NONE;
    switch (scope.strictMode) {
      case StrictModeKind.ImplicitStrictModeImport:
        where = p.esmImportKeyword;
        break;
      case StrictModeKind.ImplicitStrictModeExport:
        where = p.esmExportKeyword;
        break;
      case StrictModeKind.ImplicitStrictModeTopLevelAwait:
        where = p.topLevelAwaitKeyword;
        break;
      case StrictModeKind.ImplicitStrictModeClass:
        why = BYTES_ALL_SPACE_CODE_SPACE_INSIDE_SPACE_A_SPACE_CLASS_SPACE_IS_SPACE_IMPLICITLY_SPACE_IN_SPACE_STRICT_SPACE_MODE;
        where = p.enclosingClassKeyword;
        break;
      case StrictModeKind.ExplicitStrictMode:
        why = BYTES_STRICT_SPACE_MODE_SPACE_IS_SPACE_TRIGGERED_SPACE_BY_SPACE_A_SPACE_22_USE_SPACE_STRICT_22_SPACE_DIRECTIVE;
        break;
    }
    if (why.length === 0) {
      const s = new Vec8();
      const result = s.addUtf8(
        `This file is implicitly in strict mode because of the "${display(p.source.textForRange(where))}" keyword here`,
      );
      why = s.finish();
    }
    // bun_ast::Data is !Copy (Cow) — build the notes Box directly.
    const notes = fixedOf<MsgData>([new MsgData(display(Vec8.of(why).view()), Location.initOrNull(p.source, where))]);
    p.log.errorWithNotes(p.source, r, `${display(text)} cannot be used in strict mode`, notes);
  } else if (isStrictModeOutputFormat(p)) {
    p.log.error(p.source, r, `${display(text)} cannot be used with the ESM output format due to strict mode`);
  }
}

export function isStrictMode(p: P): boolean {
  "use inline";
  return p.currentScope.strictMode !== StrictModeKind.SloppyMode;
}

function isStrictModeOutputFormat(p: P): boolean {
  "use inline";
  return p.options.bundle && outputFormatIsEsm(p.options.outputFormat);
}

/**
 * Declare an ambient symbol resolvable BY NAME via [`Self::find_symbol`]
 * during visit (writes `module_scope.members[name]`). Use for parser-minted
 * symbols that user code references as a bare identifier: CJS wrapper vars
 * (`exports`, `module`, `require`, `__dirname`, `__filename`), jest globals,
 * `hmr`.
 *
 * Collision contract when a user binding already owns `name` in
 * `module_scope.members`:
 * - Both sides `Hoisted` and the file has no ESM syntax: not a collision
 *   (`var exports` inside the CJS wrapper merges with the `exports`
 *   argument). Returns the user's existing ref.
 * - Otherwise: returns a fresh ref appended to `module_scope.generated`
 *   (so generated code referencing it still gets a renamer-unique name)
 *   and leaves the user's member entry untouched.
 *
 * Callers that only want to emit when the ambient was actually reached check
 * `symbols[ref].use_count_estimate > 0` after visit: a fresh shadowed ref
 * is never recorded by `find_symbol`, so the count stays 0.
 *
 * Named for its original CJS-wrapper callers. For parser-generated symbols
 * consumed BY REF (never via `find_symbol`), use
 * [`Self::declare_generated_symbol`].
 */
export function declareCommonJsSymbol(p: P, kind: SymbolKind, name: Bytes): SymbolRef {
  const nameHash = Scope.getMemberHash(name);
  const member = p.moduleScope.getMemberWithHash(name, nameHash);
  // If the code declared this symbol using "var name", then this is actually
  // not a collision. For example, node will let you do this:
  //
  //   var exports;
  //   module.exports.foo = 123;
  //   console.log(exports.foo);
  //
  // This works because node's implementation of CommonJS wraps the entire
  // source file like this:
  //
  //   (function(require, exports, module, __filename, __dirname) {
  //     var exports;
  //     module.exports.foo = 123;
  //     console.log(exports.foo);
  //   })
  //
  // Both the "exports" argument and "var exports" are hoisted variables, so
  // they don't collide.
  if (member !== null)
    if (p.symbols[innerIndex(member.ref)].kind === SymbolKind.Hoisted && kind === SymbolKind.Hoisted && !p.hasEsModuleSyntax)
      return member.ref;
  // Create a new symbol if we didn't merge with an existing one above
  const ref = newSymbol(p, kind, name);
  if (member === null) {
    p.moduleScope.members.put(name, new Member(ref, -1));
    return ref;
  }
  // If the variable was declared, then it shadows this symbol. The code in
  // this module will be unable to reference this symbol. However, we must
  // still add the symbol to the scope so it gets minified (automatically-
  // generated code may still reference the symbol).
  p.moduleScope.generated.push(ref);
  return ref;
}

/** Hashed generated-symbol name; arena-owned for symbol lifetime. */
export function hashGeneratedName(p: P, name: Bytes): Bytes {
  const hash: u64 = wyhash(0n, name);
  const s = new Vec8();
  const result = s.addUtf8(`${display(name)}_${truncatedHash(hash)}`);
  return s.finish();
}
