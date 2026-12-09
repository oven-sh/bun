import { fixedOf } from "dough";
import { bytesOf } from "../rust/bytes.ts";
import { append, truncate } from "../rust/core.ts";
import { IntMap } from "../rust/maps.ts";
import { NO_REF, innerIndex } from "./base/ref.ts";
import { DeclaredSymbolList } from "./base/declared.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import type { Use } from "./ast-symbol.ts";
import { OpCode } from "./ast-op.ts";
import { LocalKind, LocalOrigin, SExpr, SImport, SLocal, SReturn } from "./ast-s.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { Decl, FnBody, Property, PropertyKind } from "./ast-g.ts";
import { ENUM_SET_PROPERTY_NONE, PropertyFlag } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { CallKind, CallUnwrap, EArray, EArrow, EBinary, ECall, EDot, EObject, ESpread, NoTomlDateTimeKind } from "./ast-e.ts";
import { EAwait, EImport, EString } from "./ast-e-2.ts";
import { EXPR_EMPTY, Expr } from "./ast-expr.ts";
import { BIdentifier } from "./ast-b.ts";
import { MetadataKind } from "./ast-ts.ts";
import { P } from "./parser-p.ts";
import {
  newExprClass,
  newExprEArray,
  newExprEArrow,
  newExprEAwait,
  newExprEBinary,
  newExprECall,
  newExprEDot,
  newExprEIdentifier,
  newExprEImport,
  newExprEMissing,
  newExprENull,
  newExprEObject,
  newExprESpread,
  newExprEString,
  newExprEThis,
} from "./parser-p-3.ts";
import { ClauseItem, NoOptionalChain, Part, PartTag } from "./ast-nodes.ts";
import { NO_ARGS, NO_EXPRS, NO_SCOPES } from "./tables.ts";

const BYTES_DEFAULT = bytesOf("default");
const BYTES___PROTO__ = bytesOf("__proto__");
const BYTES_VALUE = bytesOf("value");

/**
 * Apply REPL-mode transforms to the AST.
 * This transforms code for interactive evaluation:
 * - Wraps the last expression in { value: expr } for result capture
 * - Wraps code with await in async IIFE with variable hoisting
 *
 * `directives` is the prologue of the line. The transform puts it back in front of the
 * statements. Returns `false` when it left `parts` as they were and did not place it.
 */
export function applyReplTransforms(p: P, parts: Part[], directives: Fixed<Stmt>): boolean {
  // Skip transform if there's a top-level return (indicates module pattern)
  if (p.hasTopLevelReturn) return false;
  // Collect all statements
  let totalStmtsCount: usize = directives.length;
  for (const part of parts) totalStmtsCount += part.stmts.length;
  if (totalStmtsCount === 0) return true;
  // Collect all statements into a single array
  const allStmts: Stmt[] = [];
  append(allStmts, directives);
  for (const part of parts) for (const stmt of part.stmts) allStmts.push(stmt);
  const allStmts2 = fixedOf(allStmts);
  // Check if there's top-level await or imports (imports become dynamic awaited imports)
  let hasTopLevelAwait: boolean = p.topLevelAwaitKeyword.len > 0;
  if (!hasTopLevelAwait) {
    for (const stmt of allStmts2) {
      const data = stmt.data;
      if (data.kind === StmtTag.SImport) {
        hasTopLevelAwait = true;
        break;
      }
    }
  }
  // Apply transform with is_async based on presence of top-level await
  replTransformWithHoisting(p, parts, allStmts2, hasTopLevelAwait);
  return true;
}

/**
 * Transform code with hoisting and IIFE wrapper
 * `is_async`: true for async IIFE (when top-level await present), false for sync IIFE
 */
function replTransformWithHoisting(p: P, parts: Part[], allStmts: Fixed<Stmt>, isAsync: boolean): void {
  if (allStmts.length === 0) return;
  // Lists for hoisted declarations and inner statements
  const hoistedStmts: Stmt[] = [];
  const innerStmts: Stmt[] = [];
  // Process each statement - hoist all declarations for REPL persistence
  for (const stmt of allStmts) {
    const data = stmt.data;
    switch (data.kind) {
      case StmtTag.SLocal: {
        const local = data.value;
        // Hoist all declarations as var so they become context properties
        // In sloppy mode, var at top level becomes a property of the global/context object
        // This is essential for REPL variable persistence across vm.runInContext calls
        const kind: LocalKind = LocalKind.KVar;
        // Extract individual identifiers from binding patterns for hoisting
        const hoistedDeclList: Decl[] = [];
        for (const decl of local.decls) replExtractIdentifiersFromBinding(p, decl.binding, hoistedDeclList);
        if (hoistedDeclList.length !== 0) {
          const decls = fixedOf(hoistedDeclList);
          hoistedStmts.push(new Stmt(stmt.loc, { kind: StmtTag.SLocal, value: new SLocal(kind, decls, false, LocalOrigin.Normal) }));
        }
        for (const decl of local.decls) {
          const value = decl.value;
          if (value !== null) {
            const assignExpr = replCreateBindingAssignment(p, decl.binding, value);
            innerStmts.push(new Stmt(stmt.loc, { kind: StmtTag.SExpr, value: new SExpr(assignExpr, false) }));
          }
        }
        break;
      }
      case StmtTag.SFunction: {
        const func = data.value;
        // For function declarations:
        // Hoist as: var funcName;
        // Inner: this.funcName = funcName; function funcName() {}
        const nameLoc = func.func.name;
        if (nameLoc !== null) {
          const nameRef = nameLoc.ref;
          hoistedStmts.push(
            new Stmt(stmt.loc, {
              kind: StmtTag.SLocal,
              value: new SLocal(
                LocalKind.KVar,
                replOneDecl(new Binding(nameLoc.loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(nameRef) })),
                false,
                LocalOrigin.Normal,
              ),
            }),
          );
          // Add this.funcName = funcName assignment
          const thisExpr = newExprEThis(p, stmt.loc);
          // `original_name` is an arena-owned `StoreStr` valid for 'a; `.slice()`
          // detaches the borrow from `self.symbols` so the &mut self calls below
          // don't conflict.
          const nameStr = p.symbols[innerIndex(nameRef)].originalName;
          const thisDot = newExprEDot(
            p,
            new EDot(thisExpr, nameStr, nameLoc.loc, NoOptionalChain.None, false, CallUnwrap.Never, false),
            stmt.loc,
          );
          const funcId = newExprEIdentifier(p, nameRef, nameLoc.loc);
          const assign = newExprEBinary(p, new EBinary(thisDot, funcId, OpCode.BinAssign), stmt.loc);
          innerStmts.push(new Stmt(stmt.loc, { kind: StmtTag.SExpr, value: new SExpr(assign, false) }));
        }
        // Add the function declaration itself
        innerStmts.push(stmt);
        break;
      }
      case StmtTag.SClass: {
        const class_ = data.value;
        const nameLoc = class_.class_.className;
        if (nameLoc !== null) {
          const nameRef = nameLoc.ref;
          hoistedStmts.push(
            new Stmt(stmt.loc, {
              kind: StmtTag.SLocal,
              value: new SLocal(
                LocalKind.KVar,
                replOneDecl(new Binding(nameLoc.loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(nameRef) })),
                false,
                LocalOrigin.Normal,
              ),
            }),
          );
          // Convert class declaration to assignment: ClassName = class ClassName {}
          const classExpr = newExprClass(p, class_.class_, stmt.loc);
          const classId = newExprEIdentifier(p, nameRef, nameLoc.loc);
          const assign = newExprEBinary(p, new EBinary(classId, classExpr, OpCode.BinAssign), stmt.loc);
          innerStmts.push(new Stmt(stmt.loc, { kind: StmtTag.SExpr, value: new SExpr(assign, false) }));
        } else {
          innerStmts.push(stmt);
        }
        break;
      }
      case StmtTag.SImport: {
        const importData = data.value;
        // Convert static imports to dynamic imports for REPL evaluation:
        //   import X from 'mod'      -> var X = (await import('mod')).default
        //   import { a, b } from 'mod' -> var {a, b} = await import('mod')
        //   import * as X from 'mod'   -> var X = await import('mod')
        //   import 'mod'              -> await import('mod')
        const pathStr = p.importRecords[importData.importRecordIndex].path.text;
        const strExpr = newExprEString(p, new EString(pathStr, null, null, 0, false, false, NoTomlDateTimeKind.None), stmt.loc);
        const importExpr = newExprEImport(p, new EImport(strExpr, EXPR_EMPTY, 0xffffffff, NO_REF), stmt.loc);
        const awaitExpr = newExprEAwait(p, new EAwait(importExpr), stmt.loc);
        // `items` is an arena-owned `StoreSlice<ClauseItem>` valid for 'a.
        const importItems = importData.items;
        if (importData.starNameLoc !== -1) {
          // import * as X from 'mod' -> var X = await import('mod')
          hoistedStmts.push(
            new Stmt(stmt.loc, {
              kind: StmtTag.SLocal,
              value: new SLocal(
                LocalKind.KVar,
                replOneDecl(new Binding(stmt.loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(importData.namespaceRef) })),
                false,
                LocalOrigin.Normal,
              ),
            }),
          );
          const left = newExprEIdentifier(p, importData.namespaceRef, stmt.loc);
          const assign = newExprEBinary(p, new EBinary(left, awaitExpr, OpCode.BinAssign), stmt.loc);
          innerStmts.push(new Stmt(stmt.loc, { kind: StmtTag.SExpr, value: new SExpr(assign, false) }));
        } else {
          const defaultName = importData.defaultName;
          if (defaultName !== null) {
            // import X from 'mod' -> var X = (await import('mod')).default
            // import X, { a } from 'mod' -> var __ns = await import('mod'); var X = __ns.default; var a = __ns.a;
            const defaultRef = defaultName.ref;
            hoistedStmts.push(
              new Stmt(stmt.loc, {
                kind: StmtTag.SLocal,
                value: new SLocal(
                  LocalKind.KVar,
                  replOneDecl(new Binding(defaultName.loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(defaultRef) })),
                  false,
                  LocalOrigin.Normal,
                ),
              }),
            );
            if (importItems.length !== 0) {
              // Share a single await import() between default and named imports.
              // namespace_ref is synthesized by processImportStatement for all non-star imports.
              replConvertNamedImports(p, importData, importItems, awaitExpr, hoistedStmts, innerStmts, stmt.loc);
              const nsRefExpr = newExprEIdentifier(p, importData.namespaceRef, stmt.loc);
              const dotDefault = newExprEDot(
                p,
                new EDot(nsRefExpr, BYTES_DEFAULT, stmt.loc, NoOptionalChain.None, false, CallUnwrap.Never, false),
                stmt.loc,
              );
              const left = newExprEIdentifier(p, defaultRef, defaultName.loc);
              const assign = newExprEBinary(p, new EBinary(left, dotDefault, OpCode.BinAssign), stmt.loc);
              innerStmts.push(new Stmt(stmt.loc, { kind: StmtTag.SExpr, value: new SExpr(assign, false) }));
            } else {
              const dotDefault = newExprEDot(
                p,
                new EDot(awaitExpr, BYTES_DEFAULT, stmt.loc, NoOptionalChain.None, false, CallUnwrap.Never, false),
                stmt.loc,
              );
              const left = newExprEIdentifier(p, defaultRef, defaultName.loc);
              const assign = newExprEBinary(p, new EBinary(left, dotDefault, OpCode.BinAssign), stmt.loc);
              innerStmts.push(new Stmt(stmt.loc, { kind: StmtTag.SExpr, value: new SExpr(assign, false) }));
            }
          } else if (importItems.length !== 0) {
            // import { a, b } from 'mod' -> destructure from await import('mod')
            replConvertNamedImports(p, importData, importItems, awaitExpr, hoistedStmts, innerStmts, stmt.loc);
          } else {
            // import 'mod' (side-effect only) -> await import('mod')
            innerStmts.push(new Stmt(stmt.loc, { kind: StmtTag.SExpr, value: new SExpr(awaitExpr, false) }));
          }
        }
        break;
      }
      default:
        innerStmts.push(stmt);
    }
  }
  // Wrap the last expression in return { value: expr }
  replWrapLastExpressionWithReturn(p, innerStmts);
  // Create the IIFE: (() => { ...inner_stmts... })() or (async () => { ... })()
  const innerSlice = fixedOf(innerStmts);
  const arrow = newExprEArrow(p, new EArrow(NO_ARGS, new FnBody(-1, innerSlice), isAsync, false, false, false), -1);
  const iife = newExprECall(p, new ECall(arrow, NO_EXPRS, NoOptionalChain.None, CallKind.AsPrinted, -1, CallUnwrap.Never, false), -1);
  // Final output: hoisted declarations + IIFE call
  const finalStmtsCount = hoistedStmts.length + 1;
  const finalStmts: Stmt[] = [];
  for (const stmt of hoistedStmts) finalStmts.push(stmt);
  finalStmts.push(new Stmt(-1, { kind: StmtTag.SExpr, value: new SExpr(iife, false) }));
  const finalSlice = fixedOf(finalStmts);
  // Update parts. A line that is only a directive prologue arrives with
  // no parts at all, because `_parse` took the prologue off its
  // statements. Create one so that the IIFE is kept.
  if (parts.length === 0) {
    parts.push(new Part(finalSlice, NO_SCOPES, [], new DeclaredSymbolList(), new IntMap<Use>(), null, false, false, PartTag.None));
  } else {
    parts[0].stmts = finalSlice;
    truncate(parts, 1);
  }
}

/**
 * Convert named imports to individual var assignments from the dynamic import
 * import { a, b as c } from 'mod' ->
 *   var a; var c;  (hoisted)
 *   var __mod = await import('mod'); a = __mod.a; c = __mod.b;  (inner)
 */
function replConvertNamedImports(
  p: P,
  importData: SImport,
  importItems: Fixed<ClauseItem>,
  awaitExpr: Expr,
  hoistedStmts: Stmt[],
  innerStmts: Stmt[],
  loc: Loc,
): void {
  // Store the module in the namespace ref: var __ns = await import('mod')
  hoistedStmts.push(
    new Stmt(loc, {
      kind: StmtTag.SLocal,
      value: new SLocal(
        LocalKind.KVar,
        replOneDecl(new Binding(loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(importData.namespaceRef) })),
        false,
        LocalOrigin.Normal,
      ),
    }),
  );
  const left = newExprEIdentifier(p, importData.namespaceRef, loc);
  const nsAssign = newExprEBinary(p, new EBinary(left, awaitExpr, OpCode.BinAssign), loc);
  innerStmts.push(new Stmt(loc, { kind: StmtTag.SExpr, value: new SExpr(nsAssign, false) }));
  // For each named import: var name; name = __ns.originalName;
  for (const item of importItems) {
    const itemRef = item.name.ref;
    hoistedStmts.push(
      new Stmt(loc, {
        kind: StmtTag.SLocal,
        value: new SLocal(
          LocalKind.KVar,
          replOneDecl(new Binding(item.name.loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(itemRef) })),
          false,
          LocalOrigin.Normal,
        ),
      }),
    );
    const nsRefExpr = newExprEIdentifier(p, importData.namespaceRef, loc);
    // `alias` is an arena-owned `StoreStr` valid for 'a.
    const aliasStr = item.alias;
    const propAccess = newExprEDot(
      p,
      new EDot(nsRefExpr, aliasStr, item.name.loc, NoOptionalChain.None, false, CallUnwrap.Never, false),
      loc,
    );
    const left2 = newExprEIdentifier(p, itemRef, item.name.loc);
    const itemAssign = newExprEBinary(p, new EBinary(left2, propAccess, OpCode.BinAssign), loc);
    innerStmts.push(new Stmt(loc, { kind: StmtTag.SExpr, value: new SExpr(itemAssign, false) }));
  }
}

/** Wrap the last expression in return { value: expr } */
function replWrapLastExpressionWithReturn(p: P, innerStmts: Stmt[]): void {
  if (innerStmts.length !== 0) {
    let lastIdx: usize = innerStmts.length;
    loop: while (lastIdx > 0) {
      lastIdx--;
      const lastStmt = innerStmts[lastIdx];
      const data = lastStmt.data;
      switch (data.kind) {
        case StmtTag.SEmpty:
        case StmtTag.SComment:
          continue;
        case StmtTag.SExpr: {
          const exprData = data.value;
          // Wrap in return { value: expr }
          const wrapped = replWrapExprInValueObject(p, exprData.value);
          innerStmts[lastIdx] = new Stmt(lastStmt.loc, { kind: StmtTag.SReturn, value: new SReturn(wrapped) });
          break loop;
        }
        case StmtTag.SDirective: {
          const directive = data.value;
          const valueStr = directive.value;
          const strExpr = newExprEString(p, new EString(valueStr, null, null, 0, false, false, NoTomlDateTimeKind.None), lastStmt.loc);
          const wrapped = replWrapExprInValueObject(p, strExpr);
          innerStmts[lastIdx] = new Stmt(lastStmt.loc, { kind: StmtTag.SReturn, value: new SReturn(wrapped) });
          break loop;
        }
        default:
          break loop;
      }
    }
    return;
  }
}

/** Extract individual identifiers from a binding pattern for hoisting */
function replExtractIdentifiersFromBinding(p: P, binding: Binding, decls: Decl[]): void {
  const data = binding.data;
  switch (data.kind) {
    case BindingTag.BIdentifier: {
      const ident = data.value;
      decls.push(new Decl(new Binding(binding.loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(ident.ref) }), null));
      break;
    }
    case BindingTag.BArray: {
      const arr = data.value;
      const items = arr.getItems();
      for (const item of items) replExtractIdentifiersFromBinding(p, item.binding, decls);
      break;
    }
    case BindingTag.BObject: {
      const obj = data.value;
      const items = obj.getProperties();
      for (const prop of items) replExtractIdentifiersFromBinding(p, prop.value, decls);
      break;
    }
    case BindingTag.BMissing:
      break;
  }
}

/**
 * Create { __proto__: null, value: expr } wrapper object
 * Uses null prototype to create a clean data object
 */
function replWrapExprInValueObject(p: P, expr: Expr): Expr {
  const properties: Property[] = [];
  // __proto__: null - creates null-prototype object
  properties.push(
    new Property(
      null,
      PropertyKind.Normal,
      ENUM_SET_PROPERTY_NONE,
      null,
      NO_EXPRS,
      newExprEString(p, new EString(BYTES___PROTO__, null, null, 0, false, false, NoTomlDateTimeKind.None), expr.loc),
      newExprENull(p, expr.loc),
      { kind: MetadataKind.MNone },
    ),
  );
  // value: expr - the actual result value
  properties.push(
    new Property(
      null,
      PropertyKind.Normal,
      ENUM_SET_PROPERTY_NONE,
      null,
      NO_EXPRS,
      newExprEString(p, new EString(BYTES_VALUE, null, null, 0, false, false, NoTomlDateTimeKind.None), expr.loc),
      expr,
      { kind: MetadataKind.MNone },
    ),
  );
  const propList = fixedOf(properties);
  return newExprEObject(p, new EObject(propList, -1, false, false, false, -1), expr.loc);
}

/** Create assignment expression from binding pattern */
function replCreateBindingAssignment(p: P, binding: Binding, value: Expr): Expr {
  const data = binding.data;
  switch (data.kind) {
    case BindingTag.BIdentifier: {
      const ident = data.value;
      const left = newExprEIdentifier(p, ident.ref, binding.loc);
      return newExprEBinary(p, new EBinary(left, value, OpCode.BinAssign), binding.loc);
    }
    case BindingTag.BArray: {
      // For array destructuring, create: [a, b] = value
      const left = replConvertBindingToExpr(p, binding);
      return newExprEBinary(p, new EBinary(left, value, OpCode.BinAssign), binding.loc);
    }
    case BindingTag.BObject: {
      // For object destructuring, create: {a, b} = value
      const left = replConvertBindingToExpr(p, binding);
      return newExprEBinary(p, new EBinary(left, value, OpCode.BinAssign), binding.loc);
    }
    case BindingTag.BMissing:
      return newExprEMissing(p, binding.loc);
  }
}

/**
 * Convert a binding pattern to an expression (for assignment targets)
 * Handles spread/rest patterns in arrays and objects to match Binding.toExpr behavior
 */
function replConvertBindingToExpr(p: P, binding: Binding): Expr {
  const data = binding.data;
  switch (data.kind) {
    case BindingTag.BIdentifier: {
      const ident = data.value;
      return newExprEIdentifier(p, ident.ref, binding.loc);
    }
    case BindingTag.BArray: {
      const arr = data.value;
      const arr2 = arr;
      const arrItems = arr2.getItems();
      const items: Expr[] = [];
      for (let i = 0; i < arrItems.length; i++) {
        const item = arrItems[i];
        const expr = replConvertBindingToExpr(p, item.binding);
        // Check for spread pattern: if has_spread and this is the last element
        if (arr2.hasSpread && i === arrItems.length - 1) {
          items.push(newExprESpread(p, new ESpread(expr), expr.loc));
        } else {
          const defaultVal = item.defaultValue;
          if (defaultVal !== null) {
            items.push(newExprEBinary(p, new EBinary(expr, defaultVal, OpCode.BinAssign), item.binding.loc));
          } else {
            items.push(expr);
          }
        }
      }
      const itemList = fixedOf(items);
      return newExprEArray(p, new EArray(itemList, -1, arr2.isSingleLine, false, false, -1), binding.loc);
    }
    case BindingTag.BObject: {
      const obj = data.value;
      const obj2 = obj;
      const objProps = obj2.getProperties();
      const properties: Property[] = [];
      for (const prop of objProps)
        properties.push(
          new Property(
            prop.defaultValue,
            (prop.flags & (1 << PropertyFlag.IsSpread)) !== 0 ? PropertyKind.Spread : PropertyKind.Normal,
            prop.flags,
            null,
            NO_EXPRS,
            prop.key,
            replConvertBindingToExpr(p, prop.value),
            { kind: MetadataKind.MNone },
          ),
        );
      const propList = fixedOf(properties);
      return newExprEObject(p, new EObject(propList, -1, obj2.isSingleLine, false, false, -1), binding.loc);
    }
    case BindingTag.BMissing:
      return newExprEMissing(p, binding.loc);
  }
}

/** Bump-allocate a single-element `G::DeclList`. */
function replOneDecl(binding: Binding): Fixed<Decl> {
  "use inline";
  const slice = fixedOf([new Decl(binding, null)]);
  return slice;
}
