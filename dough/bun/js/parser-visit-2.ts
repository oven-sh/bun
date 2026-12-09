import { fixedOf } from "dough";
import { NOTHING, bytesOf, display } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { append, unreachable } from "../rust/core.ts";
import { ThrownFailure, attemptFailure, hasStack } from "./base/failure.ts";
import { NO_REF, innerIndex, isEmptyRef, isSymbolRef } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { Member } from "./base/members.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { SymbolKind } from "./ast-symbol.ts";
import { SBlock, SExpr } from "./ast-s.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { bumpName3 } from "./lower-decorators.ts";
import { Arg, Class, Fn, FnBody, Property, PropertyKind } from "./ast-g.ts";
import { ENUM_SET_FUNCTION_NONE, ENUM_SET_PROPERTY_NONE, FnFlag, PropertyFlag } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { CallKind, CallUnwrap, ECall, EDot, EFunction, EIndex, ESpread, eIdentifierInit } from "./ast-e.ts";
import { EString } from "./ast-e-2.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import { BArray, BObject } from "./ast-b.ts";
import { rangeOfIdentifier503 } from "./parser-lexer-5.ts";
import { ARGUMENTS_STR } from "./parser-parser.ts";
import {
  FnOnlyDataVisit,
  FnOrArrowDataVisit,
  StmtsKind,
  StrictModeFeature,
  isEvalOrArguments,
  stringVoidMapGetOrPutContains,
} from "./parser-parser-2.ts";
import type { StringVoidMap } from "./parser-parser-2.ts";
import { visitExpr } from "./visit-expr.ts";
import { MetadataKind } from "./ast-ts.ts";
import { recordDeclaredSymbol, recordDeclaredSymbolIn, visScope, visitTsDecorators } from "./parser-visit.ts";
import { leadingDirectiveCount, visitStmts } from "./parser-visit-3.ts";
import { P, reportStackOverflow } from "./parser-p.ts";
import {
  loadNameFromRef,
  newExprECall,
  newExprEDot,
  newExprEFunction,
  newExprEIdentifier,
  newExprEIndex,
  newExprESpread,
  newExprEString,
  newExprESuper,
  newExprEThis,
} from "./parser-p-3.ts";
import { recordScopeUse } from "./parser-p-4.ts";
import { pushScopeForVisitPass } from "./parser-p-6.ts";
import { markStrictModeFeature, newSymbol } from "./parser-p-7.ts";
import { declareSymbol, maybeKeepExprSymbolName, popScope } from "./parser-p-8.ts";
import { generateTempVar, stmtsToSingleStmt } from "./parser-p-11.ts";
import { LocRef, NoOptionalChain, StrictModeKind } from "./ast-nodes.ts";
import { ScopeKind } from "./ast-scope.ts";
import { NO_ARGS, NO_EXPRS } from "./tables.ts";

const BYTES__ = bytesOf("_");
const BYTES_CONSTRUCTOR = bytesOf("constructor");

export function visitBinding(p: P, binding: Binding, duplicateArgCheck: StringVoidMap | null): void {
  if (!hasStack()) {
    reportStackOverflow(p, binding.loc);
    return;
  }
  const data = binding.data;
  switch (data.kind) {
    case BindingTag.BMissing:
      return;
    case BindingTag.BIdentifier: {
      const bind = data.value;
      const bind2 = bind;
      recordDeclaredSymbol(p, bind2.ref);
      // Bindings the renamer must see outside the scope that owns
      // them (`ScopeUses::sees`): a hoisted `var`, a parameter, a
      // catch binding.
      const scopeKind: ScopeKind = p.currentScope.kind;
      if (
        scopeKind === ScopeKind.FunctionArgs ||
        scopeKind === ScopeKind.CatchBinding ||
        (p.symbols[innerIndex(bind2.ref)].isHoisted() && !p.currentScope.kindStopsHoisting())
      )
        recordScopeUse(p, bind2.ref);
      const name = p.symbols[innerIndex(bind2.ref)].originalName;
      if (isEvalOrArguments(name))
        markStrictModeFeature(p, StrictModeFeature.EvalOrArguments, rangeOfIdentifier503(p.source, binding.loc), name);
      if (duplicateArgCheck !== null) {
        const dup = duplicateArgCheck;
        if (stringVoidMapGetOrPutContains(dup, name)) {
          p.log.error(
            p.source,
            rangeOfIdentifier503(p.source, binding.loc),
            `"${display(name)}" cannot be bound multiple times in the same parameter list`,
          );
          return;
        }
        return;
      }
      return;
    }
    case BindingTag.BArray: {
      let bind: BArray = data.value;
      const items = bind.itemsMut();
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        visitBinding(p, item.binding, duplicateArgCheck);
        const defaultValue = item.defaultValue;
        if (defaultValue !== null) {
          const wasAnonymousNamedExpr = defaultValue.isAnonymousNamed();
          const prevDecoratorClassName2 = p.decoratorClassName;
          if (wasAnonymousNamedExpr) {
            const data2 = defaultValue.data;
            if (data2.kind === ExprTag.EClass) {
              const eClass = data2.value;
              if (eClass.shouldLowerStandardDecorators) {
                const data3 = item.binding.data;
                if (data3.kind === BindingTag.BIdentifier) {
                  const id = data3.value;
                  const id2 = id;
                  p.decoratorClassName = loadNameFromRef(p, id2.ref);
                }
              }
            }
          }
          item.defaultValue = visitExpr(p, item.defaultValue!);
          p.decoratorClassName = prevDecoratorClassName2;
          const data2 = item.binding.data;
          if (data2.kind === BindingTag.BIdentifier) {
            const bind2 = data2.value;
            const bind3 = bind2;
            const name = p.symbols[innerIndex(bind3.ref)].originalName;
            item.defaultValue = maybeKeepExprSymbolName(p, item.defaultValue!, name, wasAnonymousNamedExpr);
          }
        }
      }
      return;
    }
    case BindingTag.BObject: {
      let bind: BObject = data.value;
      const items = bind.propertiesMut();
      for (let i = 0; i < items.length; i++) {
        const property = items[i];
        if ((property.flags & (1 << PropertyFlag.IsSpread)) === 0) property.key = visitExpr(p, property.key);
        visitBinding(p, property.value, duplicateArgCheck);
        const defaultValue = property.defaultValue;
        if (defaultValue !== null) {
          const wasAnonymousNamedExpr = defaultValue.isAnonymousNamed();
          const prevDecoratorClassName3 = p.decoratorClassName;
          if (wasAnonymousNamedExpr) {
            const data2 = defaultValue.data;
            if (data2.kind === ExprTag.EClass) {
              const eClass = data2.value;
              if (eClass.shouldLowerStandardDecorators) {
                const data3 = property.value.data;
                if (data3.kind === BindingTag.BIdentifier) {
                  const id = data3.value;
                  const id2 = id;
                  p.decoratorClassName = loadNameFromRef(p, id2.ref);
                }
              }
            }
          }
          property.defaultValue = visitExpr(p, property.defaultValue!);
          p.decoratorClassName = prevDecoratorClassName3;
          const data2 = property.value.data;
          if (data2.kind === BindingTag.BIdentifier) {
            const bind2 = data2.value;
            const bind3 = bind2;
            const name = p.symbols[innerIndex(bind3.ref)].originalName;
            property.defaultValue = maybeKeepExprSymbolName(p, property.defaultValue!, name, wasAnonymousNamedExpr);
          }
        }
      }
      return;
    }
  }
}

export function visitLoopBody(p: P, stmt: Stmt): Stmt {
  const oldIsInsideLoop = p.fnOrArrowDataVisit.isInsideLoop;
  p.fnOrArrowDataVisit.isInsideLoop = true;
  p.loopBody = stmt.data;
  const res = visitSingleStmt(p, stmt, StmtsKind.LoopBody);
  p.fnOrArrowDataVisit.isInsideLoop = oldIsInsideLoop;
  return res;
}

function visitSingleStmtBlock(p: P, stmt: Stmt, kind: StmtsKind): Stmt {
  let newStmt: Stmt = stmt;
  pushScopeForVisitPass(p, ScopeKind.Block, stmt.loc);
  let blockStmts: Fixed<Stmt>;
  const data = stmt.data;
  if (data.kind === StmtTag.SBlock) {
    const b = data.value;
    blockStmts = b.stmts;
  } else {
    unreachable();
  }
  const stmts: Stmt[] = [];
  append(stmts, blockStmts);
  visitStmts(p, stmts, kind);
  popScope(p);
  const items = fixedOf(stmts);
  const data2 = newStmt.data;
  if (data2.kind === StmtTag.SBlock) {
    let b2: SBlock = data2.value;
    b2.stmts = items;
  }
  if (p.options.features.minifySyntax) {
    // `stmts` was consumed above; `items` aliases the slice now
    // stored in `s_block.stmts`.
    newStmt = stmtsToSingleStmt(p, stmt.loc, items);
  }
  return newStmt;
}

export function visitSingleStmt(p: P, stmt: Stmt, kind: StmtsKind): Stmt {
  const data = stmt.data;
  if (data.kind === StmtTag.SBlock) return visitSingleStmtBlock(p, stmt, kind);
  const data2 = stmt.data;
  const hasIfScope = data2.kind === StmtTag.SFunction && (data2.value.func.flags & (1 << FnFlag.HasIfScope)) !== 0;
  // Introduce a fake block scope for function declarations inside if statements
  if (hasIfScope) pushScopeForVisitPass(p, ScopeKind.Block, stmt.loc);
  const oldIsInsideSingleStmtBody = p.isInsideSingleStmtBody;
  p.isInsideSingleStmtBody = true;
  const stmts: Stmt[] = [];
  stmts.push(stmt);
  visitStmts(p, stmts, kind);
  p.isInsideSingleStmtBody = oldIsInsideSingleStmtBody;
  if (hasIfScope) popScope(p);
  return stmtsToSingleStmt(p, stmt.loc, fixedOf(stmts));
}

export function visitClass(p: P, nameScopeLoc: Loc, class_: Class, defaultNameRef: SymbolRef, isExpr: boolean): SymbolRef {
  visitTsDecorators(p, class_.tsDecorators);
  const name = class_.className;
  if (name !== null) recordDeclaredSymbolIn(p, name.ref, isExpr);
  pushScopeForVisitPass(p, ScopeKind.ClassName, nameScopeLoc);
  const oldEnclosingClassKeyword = p.enclosingClassKeyword;
  p.enclosingClassKeyword = class_.classKeyword;
  visScope(p).recursiveSetStrictMode(StrictModeKind.ImplicitStrictModeClass);
  // Insert a shadowing name that spans the whole class, which matches
  // JavaScript's semantics. The class body (and extends clause) "captures" the
  // original value of the name. This matters for class statements because the
  // symbol can be re-assigned to something else later. The captured values
  // must be the original value of the name, not the re-assigned value.
  // Use "const" for this symbol to match JavaScript run-time semantics. You
  // are not allowed to assign to this symbol (it throws a TypeError).
  //
  // With lowered class decorators the body reads the class through
  // `inner_class_ref`, which the lowering sets to what the decorators
  // return (the spec initializes the inner binding with that class).
  let shadowRef: SymbolRef;
  const name2 = class_.className;
  if (name2 !== null) {
    const nameRef = name2.ref;
    const originalName = p.symbols[innerIndex(nameRef)].originalName;
    let bodyRef: SymbolRef;
    if (class_.shouldLowerStandardDecorators && class_.tsDecorators.length !== 0) {
      const innerRef = generateTempVar(p, bumpName3(p, BYTES__, originalName, NOTHING));
      class_.innerClassRef = innerRef;
      p.decoratedClassNames.push([innerRef, nameRef]);
      // The name of a class expression is declared nowhere else:
      // the renamer still has to number it around its neighbors.
      if (isExpr) visScope(p).generated.push(nameRef);
      bodyRef = innerRef;
    } else {
      bodyRef = nameRef;
    }
    visScope(p).members.put(originalName, new Member(bodyRef, name2.loc));
    shadowRef = nameRef;
  } else {
    const nameStr = isEmptyRef(defaultNameRef) ? "_this" : "_default";
    shadowRef = newSymbol(p, SymbolKind.Constant, bytesOf(nameStr));
  }
  recordDeclaredSymbol(p, shadowRef);
  let extends_: Expr | null = class_.extends_;
  if (extends_ !== null) {
    extends_ = visitExpr(p, extends_);
    class_.extends_ = extends_;
  }
  pushScopeForVisitPass(p, ScopeKind.ClassBody, class_.bodyLoc);
  let constructorFunction: EFunction | null = null;
  const properties = class_.properties;
  for (let i = 0; i < properties.length; i++) {
    const property = properties[i];
    if (property.kind === PropertyKind.ClassStaticBlock) {
      const oldFnOrArrowData = p.fnOrArrowDataVisit.copy();
      const oldFnOnlyDataFresh = FnOnlyDataVisit.initial();
      const oldFnOnlyData = p.fnOnlyDataVisit;
      p.fnOnlyDataVisit = oldFnOnlyDataFresh;
      p.fnOrArrowDataVisit = FnOrArrowDataVisit.initial();
      p.fnOnlyDataVisit = new FnOnlyDataVisit(true);
      // PropertyKind::ClassStaticBlock guarantees `Some`; arena-owned for 'a.
      const csb = property.classStaticBlockMut()!;
      pushScopeForVisitPass(p, ScopeKind.ClassStaticInit, csb.loc);
      // Make it an error to use "arguments" in a static class block
      visScope(p).forbidArguments = true;
      // Stmt is Copy — copy the slice into a bump-backed Vec.
      const csbStmts = csb.stmts;
      const list: Stmt[] = [];
      append(list, csbStmts);
      visitStmts(p, list, StmtsKind.FnBody);
      csb.stmts = fixedOf(list);
      popScope(p);
      p.fnOrArrowDataVisit = oldFnOrArrowData;
      p.fnOnlyDataVisit = oldFnOnlyData;
      continue;
    }
    visitTsDecorators(p, property.tsDecorators);
    const key = property.key;
    const isPrivate = key !== null && key.data.kind === ExprTag.EPrivateIdentifier;
    if (isPrivate) {
      let privRef: SymbolRef;
      const data = property.key!.data;
      if (data.kind === ExprTag.EPrivateIdentifier) {
        const pi = data.value;
        privRef = pi;
      } else {
        unreachable();
      }
      recordDeclaredSymbol(p, privRef);
    } else {
      let key2: Expr | null = property.key;
      if (key2 !== null) {
        // Lowering may move a field's computed key into the
        // constructor along with its initializer.
        const isField = (property.flags & (1 << PropertyFlag.IsMethod)) === 0;
        if (isField) {
          const classBody = p.currentScope;
          p.fieldInitClassBodies.push(classBody);
        }
        key2 = visitExpr(p, key2);
        property.key = key2;
        if (isField) {
          const found = p.fieldInitClassBodies.pop();
        }
      }
    }
    // Make it an error to use "arguments" in a class body
    visScope(p).forbidArguments = true;
    // The value of "this" is shadowed inside property values
    const oldIsThisCaptured = p.fnOnlyDataVisit.isThisNested;
    p.fnOnlyDataVisit.isThisNested = true;
    let constructorFunction2: EFunction | null = null;
    let nameToKeep: Bytes | null = null;
    if (!isPrivate) {
      if ((property.flags & (1 << PropertyFlag.IsMethod)) === 0 && (property.flags & (1 << PropertyFlag.IsComputed)) === 0) {
        const key2 = property.key;
        if (key2 !== null) {
          const data = key2.data;
          if (data.kind === ExprTag.EString) {
            const eStr = data.value;
            nameToKeep = eStr.string();
          }
        }
      } else if ((property.flags & (1 << PropertyFlag.IsMethod)) !== 0) {
        if (
          p.typescript &&
          (property.flags & (1 << PropertyFlag.IsStatic)) === 0 &&
          (property.flags & (1 << PropertyFlag.IsComputed)) === 0
        ) {
          const { value, key: key2 } = property;
          if (value !== null && key2 !== null) {
            const data = value.data;
            const data2 = key2.data;
            if (data.kind === ExprTag.EFunction && data2.kind === ExprTag.EString) {
              const eFunc = data.value;
              const eStr = data2.value;
              if (eStr.eqlComptime(BYTES_CONSTRUCTOR)) {
                // `StoreRef` points into property.value's arena slot,
                // so it can be re-read after visit_expr overwrites the
                // value below.
                constructorFunction2 = eFunc;
                constructorFunction = constructorFunction2;
              }
            }
          }
        }
      }
    }
    const val = property.value;
    if (val !== null) {
      if (nameToKeep !== null) {
        const name3 = nameToKeep;
        const wasAnon = val.isAnonymousNamed();
        const prevDcn = p.decoratorClassName;
        const data = val.data;
        if (data.kind === ExprTag.EClass) {
          const eClass = data.value;
          if (eClass.className === null && eClass.shouldLowerStandardDecorators) p.decoratorClassName = name3;
        }
        let visited: Expr = val;
        visited = visitExpr(p, visited);
        property.value = maybeKeepExprSymbolName(p, visited, name3, wasAnon);
        p.decoratorClassName = prevDcn;
      } else {
        property.value = visitExpr(p, property.value!);
      }
      if (p.typescript) {
        if (constructorFunction2 !== null) {
          const value = property.value;
          if (value !== null) {
            const data = value.data;
            if (data.kind === ExprTag.EFunction) {
              const eFunc = data.value;
              constructorFunction = eFunc;
            }
          }
        }
      }
    }
    const val2 = property.initializer;
    if (val2 !== null) {
      const classBody = p.currentScope;
      p.fieldInitClassBodies.push(classBody);
      if (nameToKeep !== null) {
        const name3 = nameToKeep;
        const wasAnon = val2.isAnonymousNamed();
        const prevDcn2 = p.decoratorClassName;
        const data = val2.data;
        if (data.kind === ExprTag.EClass) {
          const eClass = data.value;
          if (eClass.className === null && eClass.shouldLowerStandardDecorators) p.decoratorClassName = name3;
        }
        let visited: Expr = val2;
        visited = visitExpr(p, visited);
        property.initializer = maybeKeepExprSymbolName(p, visited, name3, wasAnon);
        p.decoratorClassName = prevDcn2;
      } else {
        property.initializer = visitExpr(p, property.initializer!);
      }
      const found = p.fieldInitClassBodies.pop();
    }
    // manual restore for the two `defer`s above
    visScope(p).forbidArguments = false;
    p.fnOnlyDataVisit.isThisNested = oldIsThisCaptured;
  }
  if (p.typescript) {
    // Standard decorator lowering wraps field initializers where they are.
    const useDefine = p.options.useDefineForClassFields || class_.shouldLowerStandardDecorators;
    let it: [Fixed<Arg>, usize];
    if (constructorFunction !== null) {
      const cf: EFunction = constructorFunction;
      const args = cf.func.args;
      let n: usize = 0;
      for (const x of args) {
        if (x.isTypescriptCtorField) {
          const data = x.binding.data;
          if (data.kind === BindingTag.BIdentifier) n++;
        }
      }
      it = [args, n];
    } else {
      it = [NO_ARGS, 0];
    }
    const [funcArgs, paramProps] = it;
    // useDefineForClassFields: false => instance field -> `this.x = init` in ctor.
    const isInstanceField = (p2: Property): boolean =>
      p2.kind === PropertyKind.Normal &&
      (p2.flags & (1 << PropertyFlag.IsMethod)) === 0 &&
      (p2.flags & (1 << PropertyFlag.IsStatic)) === 0 &&
      p2.value === null &&
      p2.key !== null;
    // A `[K]` / `[K] = init` field can't be lowered without hoisting the key.
    const lowerFields =
      !useDefine &&
      !class_.properties.some(
        p2 =>
          isInstanceField(p2) &&
          (p2.flags & (1 << PropertyFlag.IsComputed)) !== 0 &&
          (p2.key === null || (p2.key.data.kind !== ExprTag.EString && p2.key.data.kind !== ExprTag.ENumber)),
      );
    class_.assignsFieldsInConstructor = lowerFields;
    let fieldsToLower: usize;
    if (lowerFields) {
      let count: usize = 0;
      for (const x of class_.properties) if (isInstanceField(x)) count++;
      fieldsToLower = count;
    } else {
      fieldsToLower = 0;
    }
    if (paramProps > 0 || fieldsToLower > 0) {
      const injected: Stmt[] = [];
      const classBody: Property[] = [];
      for (const arg of funcArgs) {
        const data = arg.binding.data;
        if (data.kind !== BindingTag.BIdentifier) continue;
        const id = data.value;
        if (!arg.isTypescriptCtorField) continue;
        const idRef = id.ref;
        const bindLoc = arg.binding.loc;
        const name3 = p.symbols[innerIndex(idRef)].originalName;
        const argIdent = newExprEIdentifier(p, eIdentifierInit(idRef), bindLoc);
        const thisTarget = newExprEThis(p, bindLoc);
        const dot = newExprEDot(p, new EDot(thisTarget, name3, bindLoc, NoOptionalChain.None, false, CallUnwrap.Never, false), bindLoc);
        injected.push(Stmt.assign(dot, argIdent));
        if (useDefine) {
          // New symbol so renaming can't desync the field from the arg.
          const it2 = attemptFailure(() => declareSymbol(p, SymbolKind.Other, bindLoc, name3));
          const fieldSymbolRef = !(it2 instanceof ThrownFailure) ? it2 : idRef;
          p.symbols[innerIndex(fieldSymbolRef)].setMustNotBeRenamed(true);
          const fieldIdent = newExprEIdentifier(p, eIdentifierInit(fieldSymbolRef), bindLoc);
          classBody.push(
            new Property(null, PropertyKind.Normal, ENUM_SET_PROPERTY_NONE, null, NO_EXPRS, fieldIdent, null, { kind: MetadataKind.MNone }),
          );
        }
      }
      for (let i = 0; i < class_.properties.length; i++) {
        const slot = class_.properties[i];
        const it2 = slot;
        const prop = it2.copy();
        it2.become(Property.initial());
        if (!lowerFields || !isInstanceField(prop)) {
          classBody.push(prop);
          continue;
        }
        const key = prop.key!;
        const data = key.data;
        const isPrivate = data.kind === ExprTag.EPrivateIdentifier;
        const init = prop.initializer;
        if (init !== null) {
          const thisTarget = newExprEThis(p, key.loc);
          const data2 = key.data;
          const target =
            data2.kind === ExprTag.EString && data2.value.isUtf8() && (prop.flags & (1 << PropertyFlag.IsComputed)) === 0
              ? newExprEDot(
                  p,
                  new EDot(thisTarget, data2.value.data, key.loc, NoOptionalChain.None, false, CallUnwrap.Never, false),
                  key.loc,
                )
              : newExprEIndex(p, new EIndex(key, thisTarget, NoOptionalChain.None, false), key.loc);
          injected.push(Stmt.assign(target, init));
        }
        // Keep `#x;` for brand; keep decorated props for `lower_class`.
        if (isPrivate || prop.tsDecorators.length !== 0)
          classBody.push(
            new Property(null, prop.kind, prop.flags, prop.classStaticBlock, prop.tsDecorators, prop.key, prop.value, prop.tsMetadata),
          );
      }
      if (constructorFunction !== null) {
        let cf2: EFunction = constructorFunction;
        const oldBody = cf2.func.body.stmts;
        // Without a `super()` call, the assignments go after the directive prologue.
        const prologueLen = leadingDirectiveCount(oldBody);
        let superEnd: usize;
        if (class_.extends_ !== null) {
          const it2 = oldBody.findIndex(s => {
            const data = s.data;
            if (data.kind === StmtTag.SExpr) {
              const se = data.value;
              const data2 = se.value.data;
              if (data2.kind === ExprTag.ECall) {
                const c = data2.value;
                const data3 = c.target.data;
                if (data3.kind === ExprTag.ESuper) return true;
              }
            }
            return false;
          });
          superEnd = it2 >= 0 ? it2 + 1 : prologueLen;
        } else {
          superEnd = prologueLen;
        }
        const stmts: Stmt[] = [];
        append(stmts, fixedOf(oldBody, 0, superEnd));
        append(stmts, injected);
        append(stmts, fixedOf(oldBody, superEnd));
        cf2.func.body = cf2.func.body.withStmts(fixedOf(stmts));
      } else {
        const loc = class_.bodyLoc;
        const ctorStmts: Stmt[] = [];
        if (class_.extends_ !== null) {
          const target = newExprESuper(p, loc);
          const argumentsRef = newSymbol(p, SymbolKind.Unbound, ARGUMENTS_STR);
          p.currentScope.generated.push(argumentsRef);
          const spreadInner = newExprEIdentifier(p, eIdentifierInit(argumentsRef), loc);
          const spread = newExprESpread(p, new ESpread(spreadInner), loc);
          const args = fixedOf([spread]);
          const call = newExprECall(p, new ECall(target, args, NoOptionalChain.None, CallKind.AsPrinted, -1, CallUnwrap.Never, false), loc);
          ctorStmts.push(new Stmt(loc, { kind: StmtTag.SExpr, value: new SExpr(call, false) }));
        }
        append(ctorStmts, injected);
        const keyExpr = newExprEString(p, EString.fromStatic(BYTES_CONSTRUCTOR), loc);
        const valueExpr = newExprEFunction(
          p,
          new EFunction(
            new Fn(null, -1, NO_ARGS, new FnBody(loc, fixedOf(ctorStmts)), NO_REF, ENUM_SET_FUNCTION_NONE, { kind: MetadataKind.MNone }),
          ),
          loc,
        );
        classBody.splice(
          0,
          0,
          new Property(null, PropertyKind.Normal, 1 << PropertyFlag.IsMethod, null, NO_EXPRS, keyExpr, valueExpr, {
            kind: MetadataKind.MNone,
          }),
        );
      }
      class_.properties = fixedOf(classBody);
    }
  }
  // manual restore for the block-level `defer`
  popScope(p);
  p.enclosingClassKeyword = oldEnclosingClassKeyword;
  if (p.symbols[innerIndex(shadowRef)].useCountEstimate === 0) {
    // If there was originally no class name but something inside needed one
    // (e.g. there was a static property initializer that referenced "this"),
    // store our generated name so the class expression ends up with a name.
    shadowRef = NO_REF;
  } else if (class_.className === null) {
    class_.className = new LocRef(nameScopeLoc, shadowRef);
    recordDeclaredSymbol(p, shadowRef);
  }
  // class name scope
  popScope(p);
  if (isSymbolRef(class_.innerClassRef)) {
    const found = p.decoratedClassNames.pop();
  }
  return shadowRef;
}
