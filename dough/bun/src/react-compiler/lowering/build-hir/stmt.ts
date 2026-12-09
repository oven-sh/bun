"use on demand";
"use among threads";
import { failureOf, orderOf, unreachable, wrappingSub } from "../../../../rust/core.ts";
import { orderOfOptions } from "../../../../rust/formatting.ts";
import { type Aim, type One, ToPlace, aim, aimed, oneOf } from "../../../../rust/pointers.ts";
import { reverseRecords } from "../../../../rust/records.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, u64 } from "dough";
import { type B, type BArray, BKind, type BObject, type Identifier } from "../../../ast/b.ts";
import type { Binding } from "../../../ast/binding.ts";
import type {
  Arrow,
  Await,
  Binary,
  Call,
  Dot,
  EArray,
  EFunction,
  EObject,
  If as AstEIf,
  Import,
  Index,
  InlinedEnum,
  JSXElement,
  New,
  Spread,
  Template,
  Unary,
  Yield,
} from "../../../ast/e.ts";
import { DataKind as AstExprDataKind, type Expr } from "../../../ast/expr.ts";
import type { Arg, Class as AstGClass, Fn, Property as AstGProperty } from "../../../ast/g.ts";
import { type AstRef, type Loc, OfU64, Property as AstProperty, refEq, refInnerIndex, refIsValid } from "../../../ast/index.ts";
import { type LocRef, StmtOrExprKind, storeRefAsPtr } from "../../../ast/nodes.ts";
import {
  type Block,
  type Break,
  type Class as AstSClass,
  type Continue,
  type DoWhile,
  type ExportDefault,
  type ExportEquals,
  type For,
  type ForIn,
  type ForOf,
  type If as AstSIf,
  Kind,
  type Label,
  type Local,
  type Return,
  type SExpr,
  type SFunction,
  type Switch,
  type Throw,
  type Try,
  type While,
  type With,
} from "../../../ast/s.ts";
import { type Data, DataKind as AstStmtDataKind, type Stmt } from "../../../ast/stmt.ts";
import { astAllocVec, astAllocVec2 } from "../../../bun-alloc/index.ts";
import "../../../model/rustc-hash.ts";
import { EntryKind, HashMap } from "../../../model/std/collections/hash/map.ts";
import {
  CompilerDiagnostic,
  CompilerError,
  CompilerErrorDetail,
  ErrorCategory,
  type SourceLocation,
  ThrownCompilerDiagnostic,
  ThrownCompilerError,
  coldTodo,
} from "../../diagnostics/index.ts";
import { type Environment, OutputMode } from "../../hir/environment.ts";
import {
  ArrayPattern,
  type ArrayPatternElement,
  ArrayPatternElementKind,
  BinaryOperator,
  type BlockId,
  BlockKind,
  Case,
  Effect,
  GotoVariant,
  InstructionKind,
  type InstructionValue,
  InstructionValueKind,
  LValue,
  LValuePattern,
  ObjectPattern,
  ObjectProperty,
  type ObjectPropertyOrSpread,
  ObjectPropertyOrSpreadKind,
  ObjectPropertyType,
  PatternKind,
  Place,
  PrimitiveValueKind,
  ReturnVariant,
  SpreadPattern,
  TerminalKind,
  type VariableBinding,
  VariableBindingKind,
} from "../../hir/index.ts";
import { lowerReorderableExpression } from "./expr.ts";
import { lowerFunctionDeclaration } from "./function.ts";
import {
  AssignmentStyle,
  IdentifierForAssignmentKind,
  buildTemporaryPlace,
  lowerAssignment,
  lowerExpressionToTemporary,
  lowerIdentifierForAssignment,
  lowerObjectPropertyKey,
  lowerValueToTemporary,
  promoteTemporary,
} from "./helpers.ts";
import { type HirBuilder, convertLoc } from "../hir-builder.ts";
import { nestedTooDeeply } from "../index.ts";

/** Extract the HIR SourceLocation from a Statement AST node. */
function statementLoc(stmt: Stmt): SourceLocation | null {
  "use inline";
  return convertLoc(stmt.loc);
}

/**
 * Lower a BlockStatement with hoisting support.
 *
 * Implements the TS BlockStatement hoisting pass: identifies forward references to
 * block-scoped bindings and emits DeclareContext instructions to hoist them.
 */
function lowerBlockStatement(builder: Pinned<HirBuilder>, body: Lasting<Stmt[]>): void {
  lowerBlockStatementInner(builder, body);
}

export function lowerBlockStatementWithScope(builder: Pinned<HirBuilder>, body: Lasting<Stmt[]>): void {
  lowerBlockStatementInner(builder, body);
}

function lowerBlockStatementInner(builder: Pinned<HirBuilder>, body: Lasting<Stmt[]>): void {
  // Phase 1: collect this block's let/const/function bindings by statement index.
  const decls = pinned(new Vec<[usize, u64, i32, InstructionKind]>(192));
  for (let i = 0; i < body.length; i++) {
    const stmt = body[i];
    const data = stmt.data;
    if (data.kind === AstStmtDataKind.SLocal) {
      const local = data.value;
      const kind2 = storeRefAsPtr<Pinned<Local>>(local)!.kind;
      let kind: InstructionKind;
      if (kind2 === Kind.KLet) kind = InstructionKind.HoistedLet;
      else if (kind2 === Kind.KConst) kind = InstructionKind.HoistedConst;
      else continue;
      const kind3 = kind;
      for (const d of storeRefAsPtr<Pinned<Local>>(local)!.decls.all()) {
        collectBindingRefs(builder.env, d.binding, (r, loc) => {
          decls.push([i, builder.resolveRef(r), loc, kind3]);
        });
      }
    } else if (data.kind === AstStmtDataKind.SFunction) {
      const name = storeRefAsPtr<Pinned<SFunction>>(data.value)!.func.name;
      if (name !== null) decls.push([i, builder.resolveRef(name.ref_), name.loc, InstructionKind.HoistedFunction]);
    }
  }
  if (decls.length === 0) {
    for (const bodyStmt of body) lowerStatement(builder, bodyStmt, null);
    return;
  }
  // Phase 2: for each statement preceding (or equal to) a decl's index,
  // scan its subtree for a reference to that decl. Upstream only hoists a
  // reference when it sits inside a nested function (`fnDepth > 0`) or the
  // target is a function declaration (`binding.kind === 'hoisted'`), so a
  // plain forward reference to a let/const is left for EnterSSA to reject.
  // Record the statement index of the first reference so DeclareContext is
  // emitted immediately before that statement (matching upstream); emitting
  // it any earlier would extend the variable's mutable range across
  // unrelated instructions (e.g. a preceding hook call), which causes the
  // resulting scope to be flattened.
  // A statement is walked once, for all the decls that are not before it.
  const refs = pinned(ForwardRefs.default());
  const all = decls.all();
  for (const [declI, target, , kind] of all) {
    refs.lastDecl.insert(target, declI);
    refs.hasFunctions ||= kind === InstructionKind.HoistedFunction;
  }
  const hoist = pinned(new Vec<[usize, u64, i32, InstructionKind]>(96));
  outer: for (let i = 0; i < body.length; i++) {
    const stmt = body[i];
    refs.seen.clear();
    const data = stmt.data;
    if (data.kind === AstStmtDataKind.SLocal) {
      const local = data.value;
      for (const d of storeRefAsPtr<Pinned<Local>>(local)!.decls.all()) {
        const value = d.value;
        if (value !== null) {
          refsInExpr(builder, value, false, (r, inFunction) => {
            refs.see(builder, i, r, inFunction, false);
          });
        }
        refsInBinding(builder, d.binding, false, (r, inFunction) => {
          refs.see(builder, i, r, inFunction, true);
        });
      }
    } else {
      refsInStmt(builder, stmt, false, (r, inFunction) => {
        refs.see(builder, i, r, inFunction, false);
      });
    }
    if (refs.seen.rows.keys.length === 0) continue;
    let k: usize = 0;
    while (k < decls.length) {
      const [declI, target, loc, kind] = decls.room[k];
      const refsEq = refs.seen.lookUp(target);
      const seen = refsEq !== undefined ? refsEq : SeenRef.default();
      const order = orderOf(declI, i);
      let seen2: boolean | null;
      if (order > 0) {
        const elsewhere = seen.elsewhere;
        const inPattern = seen.inPattern;
        seen2 = orderOfOptions(inPattern, elsewhere, (x, y) => bitOf(x) - bitOf(y)) < 0 ? elsewhere : inPattern;
      } else if (order === 0) {
        // Self-reference: only the initializer expressions of this
        // statement count (the binding pattern itself is the def).
        seen2 = seen.elsewhere;
      } else {
        seen2 = null;
      }
      if (seen2 !== null && (seen2 || kind === InstructionKind.HoistedFunction)) {
        hoist.push([i, target, loc, kind]);
        decls.swapRemoveNumber(k);
        if (decls.length === 0) break outer;
      } else {
        k++;
      }
    }
  }
  let h: usize = 0;
  for (let i = 0; i < body.length; i++) {
    const bodyStmt = body[i];
    while (h < hoist.length && hoist.room[h][0] === i) {
      const [, target, loc, kind] = hoist.room[h];
      h++;
      if (builder.env.isHoistedIdentifier(refInnerIndex(target))) continue;
      const idLoc = convertLoc(loc);
      let variableBinding: VariableBinding;
      try {
        variableBinding = builder.resolveIdentifier(target, idLoc);
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      if (variableBinding.kind === VariableBindingKind.Identifier) {
        const place = pinned(new Place(variableBinding.identifier, Effect.Unknown, /* reactive */ false, idLoc));
        let place2: Pinned<Place>;
        try {
          place2 = lowerValueToTemporary(builder, {
            kind: InstructionValueKind.DeclareContext,
            lvalue: new LValue(place.moved(), kind),
            loc: idLoc,
          });
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        builder.addContextIdentifier(target);
        builder.env.addHoistedIdentifier(refInnerIndex(target));
      }
    }
    lowerStatement(builder, bodyStmt, null);
  }
}

function collectBindingRefs(env: Pinned<Environment>, binding: Binding, f: (a: AstRef, b: Loc) => void): void {
  if (!env.hasStack()) return;
  const data = binding.data;
  switch (data.kind) {
    case BKind.BIdentifier:
      f(storeRefAsPtr<Pinned<Identifier>>(data.value)!.ref, binding.loc);
      return;
    case BKind.BArray: {
      const arr = data.value;
      for (const item of storeRefAsPtr<Pinned<BArray>>(arr)!.getItems()) collectBindingRefs(env, item.binding, f);
      return;
    }
    case BKind.BObject: {
      const obj = data.value;
      for (const p of storeRefAsPtr<Pinned<BObject>>(obj)!.getProperties()) collectBindingRefs(env, p.value, f);
      return;
    }
    case BKind.BMissing:
      return;
  }
}

function catchParamReferencedInNestedFn(builder: Pinned<HirBuilder>, target: AstRef, body: Lasting<Stmt[]>): boolean {
  let found: boolean = false;
  for (const s of body) {
    refsInStmt(builder, s, false, (r, inFunction) => {
      "use noinline";
      const more = inFunction && refEq(builder.resolveRef(r), target);
      found ||= more;
    });
  }
  return found;
}

/** How one statement refers to a binding. `Some(true)`: inside a function in that statement. */
class SeenRef implements Value {
  constructor(
    /** In the patterns of a declaration: a default value, a computed key. */
    readonly inPattern: boolean | null,
    readonly elsewhere: boolean | null,
  ) {}

  withInPattern(value: boolean | null): SeenRef {
    "use inline";
    return new SeenRef(value, this.elsewhere);
  }

  withElsewhere(value: boolean | null): SeenRef {
    "use inline";
    return new SeenRef(this.inPattern, value);
  }

  static default(): SeenRef {
    return new SeenRef(null, null);
  }
}

/** What one statement of a block refers to, of the block's own bindings that are not declared before it. */
class ForwardRefs implements Value {
  constructor(
    /** The index of the statement that declares it. */
    readonly lastDecl: Inline<Pinned<HashMap<AstRef, usize, typeof OfU64>>>,
    public hasFunctions: boolean,
    readonly seen: Inline<Pinned<HashMap<AstRef, SeenRef, typeof OfU64>>>,
  ) {}

  static default(): ForwardRefs {
    "use inline";
    return new ForwardRefs(HashMap.default2(OfU64), false, HashMap.default2(OfU64));
  }

  see(this: Pinned<ForwardRefs>, builder: Pinned<HirBuilder>, at: usize, r: AstRef, inFunction: boolean, inPattern: boolean): void {
    if (!inFunction && !this.hasFunctions) return;
    const target = builder.resolveRef(r);
    const eq2 = this.lastDecl.lookUp(target);
    if (eq2 !== undefined && eq2 >= at) {
      const entry = this.seen.entry(target);
      let one: One<SeenRef>;
      if (entry.kind === EntryKind.Occupied) {
        const it = entry.value;
        const at = it.at;
        one = oneOf(it.rows.values.room, at);
      } else {
        const it = entry.value;
        const at = it.rows.add(it.hash, it.key, SeenRef.default());
        one = oneOf(it.rows.values.room, at);
      }
      const one2 = one;
      const seen: Aim<boolean | null> = inPattern
        ? new ToPlace<boolean | null>(
            () => one2[0].inPattern,
            x => {
              one2[0] = one2[0].withInPattern(x);
            },
          )
        : new ToPlace<boolean | null>(
            () => one2[0].elsewhere,
            x => {
              one2[0] = one2[0].withElsewhere(x);
            },
          );
      const seenAimed: boolean | null = aimed(seen);
      aim<boolean | null>(seen, orderOfOptions(inFunction, seenAimed, (x, y) => bitOf(x) - bitOf(y)) < 0 ? seenAimed : inFunction);
    }
  }
}

/** Calls `onRef` for each identifier in the statement, with whether it is inside a function. */
function refsInStmt(builder: Pinned<HirBuilder>, stmt: Stmt, inFunction: boolean, onRef: (a: AstRef, b: boolean) => void): void {
  if (!builder.env.hasStack()) return;
  const data = stmt.data;
  switch (data.kind) {
    case AstStmtDataKind.SBlock: {
      const stmts = storeRefAsPtr<Pinned<Block>>(data.value)!.stmts;
      for (const s of stmts) refsInStmt(builder, s, inFunction, onRef);
      return;
    }
    case AstStmtDataKind.SExpr:
      refsInExpr(builder, storeRefAsPtr<Pinned<SExpr>>(data.value)!.value, inFunction, onRef);
      return;
    case AstStmtDataKind.SLocal:
      for (const d of storeRefAsPtr<Pinned<Local>>(data.value)!.decls.all()) {
        const v = d.value;
        if (v !== null) refsInExpr(builder, v, inFunction, onRef);
        refsInBinding(builder, d.binding, inFunction, onRef);
      }
      return;
    case AstStmtDataKind.SReturn: {
      const v = storeRefAsPtr<Pinned<Return>>(data.value)!.value;
      if (v !== null) {
        refsInExpr(builder, v, inFunction, onRef);
        return;
      }
      return;
    }
    case AstStmtDataKind.SThrow:
      refsInExpr(builder, storeRefAsPtr<Pinned<Throw>>(data.value)!.value, inFunction, onRef);
      return;
    case AstStmtDataKind.SIf: {
      const i = data.value;
      refsInExpr(builder, storeRefAsPtr<Pinned<AstSIf>>(i)!.test, inFunction, onRef);
      refsInStmt(builder, storeRefAsPtr<Pinned<AstSIf>>(i)!.yes, inFunction, onRef);
      const n = storeRefAsPtr<Pinned<AstSIf>>(i)!.no;
      if (n !== null) {
        refsInStmt(builder, n, inFunction, onRef);
        return;
      }
      return;
    }
    case AstStmtDataKind.SFor: {
      const f = data.value;
      const s = storeRefAsPtr<Pinned<For>>(f)!.init;
      if (s !== null) refsInStmt(builder, s, inFunction, onRef);
      const e = storeRefAsPtr<Pinned<For>>(f)!.test;
      if (e !== null) refsInExpr(builder, e, inFunction, onRef);
      const e2 = storeRefAsPtr<Pinned<For>>(f)!.update;
      if (e2 !== null) refsInExpr(builder, e2, inFunction, onRef);
      refsInStmt(builder, storeRefAsPtr<Pinned<For>>(f)!.body, inFunction, onRef);
      return;
    }
    case AstStmtDataKind.SForIn: {
      const f = data.value;
      refsInStmt(builder, storeRefAsPtr<Pinned<ForIn>>(f)!.init, inFunction, onRef);
      refsInExpr(builder, storeRefAsPtr<Pinned<ForIn>>(f)!.value, inFunction, onRef);
      refsInStmt(builder, storeRefAsPtr<Pinned<ForIn>>(f)!.body, inFunction, onRef);
      return;
    }
    case AstStmtDataKind.SForOf: {
      const f = data.value;
      refsInStmt(builder, storeRefAsPtr<Pinned<ForOf>>(f)!.init, inFunction, onRef);
      refsInExpr(builder, storeRefAsPtr<Pinned<ForOf>>(f)!.value, inFunction, onRef);
      refsInStmt(builder, storeRefAsPtr<Pinned<ForOf>>(f)!.body, inFunction, onRef);
      return;
    }
    case AstStmtDataKind.SWhile: {
      const w = data.value;
      refsInExpr(builder, storeRefAsPtr<Pinned<While>>(w)!.test, inFunction, onRef);
      refsInStmt(builder, storeRefAsPtr<Pinned<While>>(w)!.body, inFunction, onRef);
      return;
    }
    case AstStmtDataKind.SDoWhile: {
      const d = data.value;
      refsInStmt(builder, storeRefAsPtr<Pinned<DoWhile>>(d)!.body, inFunction, onRef);
      refsInExpr(builder, storeRefAsPtr<Pinned<DoWhile>>(d)!.test, inFunction, onRef);
      return;
    }
    case AstStmtDataKind.SSwitch: {
      const sw = data.value;
      refsInExpr(builder, storeRefAsPtr<Pinned<Switch>>(sw)!.test, inFunction, onRef);
      for (const c of storeRefAsPtr<Pinned<Switch>>(sw)!.cases) {
        const v = c.value;
        if (v !== null) refsInExpr(builder, v, inFunction, onRef);
        const stmts = c.body;
        for (const s of stmts) refsInStmt(builder, s, inFunction, onRef);
      }
      return;
    }
    case AstStmtDataKind.STry: {
      const t = data.value;
      const stmts = storeRefAsPtr<Pinned<Try>>(t)!.body;
      for (const s of stmts) refsInStmt(builder, s, inFunction, onRef);
      const c = storeRefAsPtr<Pinned<Try>>(t)!.catch_;
      if (c !== null) {
        const stmts = c.body;
        for (const s of stmts) refsInStmt(builder, s, inFunction, onRef);
      }
      const f = storeRefAsPtr<Pinned<Try>>(t)!.finally_;
      if (f !== null) {
        const stmts = f.stmts;
        for (const s of stmts) refsInStmt(builder, s, inFunction, onRef);
        return;
      }
      return;
    }
    case AstStmtDataKind.SLabel:
      refsInStmt(builder, storeRefAsPtr<Pinned<Label>>(data.value)!.stmt, inFunction, onRef);
      return;
    case AstStmtDataKind.SWith: {
      const w = data.value;
      refsInExpr(builder, storeRefAsPtr<Pinned<With>>(w)!.value, inFunction, onRef);
      refsInStmt(builder, storeRefAsPtr<Pinned<With>>(w)!.body, inFunction, onRef);
      return;
    }
    case AstStmtDataKind.SFunction:
      refsInFunc(builder, storeRefAsPtr<Pinned<SFunction>>(data.value)!.func, onRef);
      return;
    case AstStmtDataKind.SClass:
      refsInClass(builder, storeRefAsPtr<Pinned<AstSClass>>(data.value)!.class_, inFunction, onRef);
      return;
    case AstStmtDataKind.SExportDefault: {
      const x = storeRefAsPtr<Pinned<ExportDefault>>(data.value)!.value;
      if (x.kind === StmtOrExprKind.Stmt) {
        refsInStmt(builder, x.value, inFunction, onRef);
        return;
      }
      refsInExpr(builder, x.value, inFunction, onRef);
      return;
    }
    case AstStmtDataKind.SExportEquals:
      refsInExpr(builder, storeRefAsPtr<Pinned<ExportEquals>>(data.value)!.value, inFunction, onRef);
      return;
    default:
      return;
  }
}

function refsInBinding(builder: Pinned<HirBuilder>, binding: Binding, inFunction: boolean, onRef: (a: AstRef, b: boolean) => void): void {
  if (!builder.env.hasStack()) return;
  const data = binding.data;
  switch (data.kind) {
    case BKind.BArray: {
      const arr = data.value;
      for (const item of storeRefAsPtr<Pinned<BArray>>(arr)!.getItems()) {
        refsInBinding(builder, item.binding, inFunction, onRef);
        const d = item.defaultValue;
        if (d !== null) refsInExpr(builder, d, inFunction, onRef);
      }
      return;
    }
    case BKind.BObject: {
      const obj = data.value;
      for (const p of storeRefAsPtr<Pinned<BObject>>(obj)!.getProperties()) {
        if ((p.flags & (1 << AstProperty.IsComputed)) !== 0) refsInExpr(builder, p.key, inFunction, onRef);
        refsInBinding(builder, p.value, inFunction, onRef);
        const d = p.defaultValue;
        if (d !== null) refsInExpr(builder, d, inFunction, onRef);
      }
      return;
    }
    case BKind.BIdentifier:
    case BKind.BMissing:
      return;
  }
}

function refsInArgsAndBody(
  builder: Pinned<HirBuilder>,
  args: Lasting<Pinned<Arg>[]>,
  body: Lasting<Stmt[]>,
  onRef: (a: AstRef, b: boolean) => void,
): void {
  for (const a of args) {
    const d = a.default_;
    if (d !== null) refsInExpr(builder, d, true, onRef);
    refsInBinding(builder, a.binding, true, onRef);
  }
  for (const s of body) refsInStmt(builder, s, true, onRef);
}

function refsInFunc(builder: Pinned<HirBuilder>, func: Pinned<Fn>, onRef: (a: AstRef, b: boolean) => void): void {
  refsInArgsAndBody(builder, func.args, func.body.stmts, onRef);
}

function refsInProperties(
  builder: Pinned<HirBuilder>,
  properties: Lasting<Pinned<AstGProperty>[]>,
  inFunction: boolean,
  onRef: (a: AstRef, b: boolean) => void,
): void {
  for (const p of properties) {
    const block = p.classStaticBlockRef();
    if (block !== null) {
      for (const s of block.stmts.all()) refsInStmt(builder, s, true, onRef);
      continue;
    }
    if ((p.flags & (1 << AstProperty.IsComputed)) !== 0) {
      const k = p.key;
      if (k !== null) refsInExpr(builder, k, inFunction, onRef);
    }
    const v = p.value;
    if (v !== null) refsInExpr(builder, v, inFunction, onRef);
    const i = p.initializer;
    if (i !== null) refsInExpr(builder, i, inFunction, onRef);
  }
}

function refsInClass(
  builder: Pinned<HirBuilder>,
  class_: Pinned<AstGClass>,
  inFunction: boolean,
  onRef: (a: AstRef, b: boolean) => void,
): void {
  "use inline";
  const e = class_.extends_;
  if (e !== null) refsInExpr(builder, e, inFunction, onRef);
  refsInProperties(builder, class_.properties, inFunction, onRef);
}

function refsInExpr(builder: Pinned<HirBuilder>, e: Expr, inFunction: boolean, onRef: (a: AstRef, b: boolean) => void): void {
  if (!builder.env.hasStack()) return;
  const data = e.data;
  switch (data.kind) {
    case AstExprDataKind.EIdentifier:
      onRef(data.value, inFunction);
      return;
    case AstExprDataKind.EImportIdentifier:
      onRef(data.value, inFunction);
      return;
    case AstExprDataKind.EBinary: {
      const b = data.value;
      refsInExpr(builder, storeRefAsPtr<Pinned<Binary>>(b)!.left, inFunction, onRef);
      refsInExpr(builder, storeRefAsPtr<Pinned<Binary>>(b)!.right, inFunction, onRef);
      return;
    }
    case AstExprDataKind.EUnary:
      refsInExpr(builder, storeRefAsPtr<Pinned<Unary>>(data.value)!.value, inFunction, onRef);
      return;
    case AstExprDataKind.EArrow: {
      const a = data.value;
      refsInArgsAndBody(builder, storeRefAsPtr<Pinned<Arrow>>(a)!.args, storeRefAsPtr<Pinned<Arrow>>(a)!.body.stmts, onRef);
      return;
    }
    case AstExprDataKind.EFunction:
      refsInFunc(builder, storeRefAsPtr<Pinned<EFunction>>(data.value)!.func, onRef);
      return;
    case AstExprDataKind.EClass:
      refsInClass(builder, storeRefAsPtr<Pinned<AstGClass>>(data.value)!, inFunction, onRef);
      return;
    case AstExprDataKind.EArray: {
      const exprs = storeRefAsPtr<EArray>(data.value)!.items.all();
      for (const e of exprs) refsInExpr(builder, e, inFunction, onRef);
      return;
    }
    case AstExprDataKind.EObject:
      refsInProperties(builder, storeRefAsPtr<EObject>(data.value)!.properties.all(), inFunction, onRef);
      return;
    case AstExprDataKind.ESpread:
      refsInExpr(builder, storeRefAsPtr<Pinned<Spread>>(data.value)!.value, inFunction, onRef);
      return;
    case AstExprDataKind.EIf: {
      const c = data.value;
      refsInExpr(builder, storeRefAsPtr<Pinned<AstEIf>>(c)!.test, inFunction, onRef);
      refsInExpr(builder, storeRefAsPtr<Pinned<AstEIf>>(c)!.yes, inFunction, onRef);
      refsInExpr(builder, storeRefAsPtr<Pinned<AstEIf>>(c)!.no, inFunction, onRef);
      return;
    }
    case AstExprDataKind.EDot:
      refsInExpr(builder, storeRefAsPtr<Pinned<Dot>>(data.value)!.target, inFunction, onRef);
      return;
    case AstExprDataKind.EIndex: {
      const i = data.value;
      refsInExpr(builder, storeRefAsPtr<Pinned<Index>>(i)!.target, inFunction, onRef);
      refsInExpr(builder, storeRefAsPtr<Pinned<Index>>(i)!.index, inFunction, onRef);
      return;
    }
    case AstExprDataKind.ECall: {
      const c = data.value;
      refsInExpr(builder, storeRefAsPtr<Pinned<Call>>(c)!.target, inFunction, onRef);
      const exprs = storeRefAsPtr<Pinned<Call>>(c)!.args.all();
      for (const e of exprs) refsInExpr(builder, e, inFunction, onRef);
      return;
    }
    case AstExprDataKind.ENew: {
      const n = data.value;
      refsInExpr(builder, storeRefAsPtr<Pinned<New>>(n)!.target, inFunction, onRef);
      const exprs = storeRefAsPtr<Pinned<New>>(n)!.args.all();
      for (const e of exprs) refsInExpr(builder, e, inFunction, onRef);
      return;
    }
    case AstExprDataKind.EImport: {
      const i = data.value;
      refsInExpr(builder, storeRefAsPtr<Pinned<Import>>(i)!.expr, inFunction, onRef);
      refsInExpr(builder, storeRefAsPtr<Pinned<Import>>(i)!.options, inFunction, onRef);
      return;
    }
    case AstExprDataKind.EAwait:
      refsInExpr(builder, storeRefAsPtr<Pinned<Await>>(data.value)!.value, inFunction, onRef);
      return;
    case AstExprDataKind.EYield: {
      const v = storeRefAsPtr<Pinned<Yield>>(data.value)!.value;
      if (v !== null) {
        refsInExpr(builder, v, inFunction, onRef);
        return;
      }
      return;
    }
    case AstExprDataKind.ETemplate: {
      const t = data.value;
      const tag = storeRefAsPtr<Pinned<Template>>(t)!.tag;
      if (tag !== null) refsInExpr(builder, tag.expr, inFunction, onRef);
      for (const p of storeRefAsPtr<Pinned<Template>>(t)!.getParts()) refsInExpr(builder, p.value, inFunction, onRef);
      return;
    }
    case AstExprDataKind.EJsxElement: {
      const j = data.value;
      const tag = storeRefAsPtr<Pinned<JSXElement>>(j)!.tag;
      if (tag !== null) refsInExpr(builder, tag, inFunction, onRef);
      for (const p of storeRefAsPtr<Pinned<JSXElement>>(j)!.properties.all()) {
        const v = p.value;
        if (v !== null) refsInExpr(builder, v, inFunction, onRef);
        const i = p.initializer;
        if (i !== null) refsInExpr(builder, i, inFunction, onRef);
      }
      const exprs = storeRefAsPtr<Pinned<JSXElement>>(j)!.children.all();
      for (const e of exprs) refsInExpr(builder, e, inFunction, onRef);
      return;
    }
    case AstExprDataKind.EInlinedEnum:
      refsInExpr(builder, storeRefAsPtr<Pinned<InlinedEnum>>(data.value)!.value, inFunction, onRef);
      return;
    default:
      return;
  }
}

function lowerStatement(builder: Pinned<HirBuilder>, stmt: Stmt, label: string | null): void {
  if (!builder.env.hasStack()) throw new ThrownCompilerDiagnostic(nestedTooDeeply());
  const { loc: stmtLoc, data: x } = stmt;
  switch (x.kind) {
    case AstStmtDataKind.SEmpty:
      break;
    case AstStmtDataKind.SDebugger: {
      // no-op
      const loc = convertLoc(stmtLoc);
      const value: InstructionValue = { kind: InstructionValueKind.Debugger, loc };
      let place: Pinned<Place>;
      try {
        place = lowerValueToTemporary(builder, value);
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      break;
    }
    case AstStmtDataKind.SExpr: {
      const exprStmt = x.value;
      let place: Pinned<Place>;
      try {
        place = lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<SExpr>>(exprStmt)!.value);
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      break;
    }
    case AstStmtDataKind.SReturn: {
      const ret = x.value;
      const loc = convertLoc(stmtLoc);
      const arg = storeRefAsPtr<Pinned<Return>>(ret)!.value;
      let value: Pinned<Place>;
      if (arg !== null) {
        let place: Pinned<Place>;
        try {
          place = lowerExpressionToTemporary(builder, arg);
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        const value2 = place;
        value = value2;
      } else {
        const undefinedValue: InstructionValue = {
          kind: InstructionValueKind.Primitive,
          value: { kind: PrimitiveValueKind.Undefined },
          loc: null,
        };
        let place: Pinned<Place>;
        try {
          place = lowerValueToTemporary(builder, undefinedValue);
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        const value2 = place;
        value = value2;
      }
      const fallthrough = pinned(builder.reserve(BlockKind.Block));
      builder.terminateWithContinuation(
        { kind: TerminalKind.Return, value, returnVariant: ReturnVariant.Explicit, id: 0, loc, effects: null },
        fallthrough,
      );
      break;
    }
    case AstStmtDataKind.SThrow: {
      const throw_ = x.value;
      const loc = convertLoc(stmtLoc);
      let place: Pinned<Place>;
      try {
        place = lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<Throw>>(throw_)!.value);
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      const value = place;
      // Check for throw handler (try/catch)
      const handler = builder.resolveThrowHandler();
      if (handler !== null) {
        try {
          builder.recordError(
            new CompilerErrorDetail(
              ErrorCategory.Todo,
              /* reason */ "(BuildHIR::lowerStatement) Support ThrowStatement inside of try/catch",
              /* description */ null,
              loc,
              /* suggestions */ null,
            ),
          );
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
      }
      const fallthrough = pinned(builder.reserve(BlockKind.Block));
      builder.terminateWithContinuation({ kind: TerminalKind.Throw, value, id: 0, loc }, fallthrough);
      break;
    }
    case AstStmtDataKind.SBlock: {
      const block = x.value;
      builder.pushScope(stmtLoc);
      const result = failureOf(() => lowerBlockStatement(builder, storeRefAsPtr<Pinned<Block>>(block)!.stmts), ThrownCompilerDiagnostic);
      builder.popScope();
      if (result instanceof ThrownCompilerDiagnostic) throw result;
      break;
    }
    case AstStmtDataKind.SLocal: {
      const varDecl = x.value;
      // Treat `var` as `let` so references to the variable don't break
      if (storeRefAsPtr<Pinned<Local>>(varDecl)!.kind === Kind.KVar) {
        try {
          builder.recordError(
            new CompilerErrorDetail(
              ErrorCategory.Todo,
              /* reason */ "(BuildHIR::lowerStatement) Handle var kinds in VariableDeclaration",
              /* description */ null,
              convertLoc(stmtLoc),
              /* suggestions */ null,
            ),
          );
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
      }
      const kind2 = storeRefAsPtr<Pinned<Local>>(varDecl)!.kind;
      let kind: InstructionKind;
      switch (kind2) {
        case Kind.KLet:
        case Kind.KVar:
          kind = InstructionKind.Let;
          break;
        case Kind.KConst:
        case Kind.KUsing:
          kind = InstructionKind.Const;
          break;
        default:
          try {
            builder.recordError(
              new CompilerErrorDetail(
                ErrorCategory.Todo,
                /* reason */ "(BuildHIR::lowerStatement) Handle `await using` declarations",
                /* description */ null,
                convertLoc(stmtLoc),
                /* suggestions */ null,
              ),
            );
          } catch (e) {
            if (!(e instanceof ThrownCompilerError)) throw e;
            throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
          }
          kind = InstructionKind.Const;
          break;
      }
      for (const declarator of storeRefAsPtr<Pinned<Local>>(varDecl)!.decls.all()) {
        const stmtLoc = convertLoc(stmt.loc);
        const init = declarator.value;
        if (init !== null) {
          let place: Pinned<Place>;
          try {
            place = lowerExpressionToTemporary(builder, init);
          } catch (e) {
            if (!(e instanceof ThrownCompilerError)) throw e;
            throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
          }
          const value = place;
          const data = declarator.binding.data;
          const assignStyle =
            data.kind === BKind.BObject || data.kind === BKind.BArray ? AssignmentStyle.Destructure : AssignmentStyle.Assignment;
          let place2: Pinned<Place> | null;
          try {
            place2 = lowerAssignmentBinding(builder, stmtLoc, kind, declarator.binding, value, assignStyle);
          } catch (e) {
            if (!(e instanceof ThrownCompilerError)) throw e;
            throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
          }
        } else {
          const data = declarator.binding.data as B;
          if (data.kind === BKind.BIdentifier) {
            const id = data.value;
            // No init: emit DeclareLocal or DeclareContext
            const idLoc = convertLoc(declarator.binding.loc);
            let binding: VariableBinding;
            try {
              binding = builder.resolveIdentifier(storeRefAsPtr<Pinned<Identifier>>(id)!.ref, idLoc);
            } catch (e) {
              if (!(e instanceof ThrownCompilerError)) throw e;
              throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
            }
            const variableBinding = binding as VariableBinding;
            if (variableBinding.kind === VariableBindingKind.Identifier) {
              const identifier = variableBinding.identifier;
              // Update the identifier's loc to the declaration site
              // (it may have been first created at a reference site during hoisting)
              builder.setIdentifierDeclarationLoc(identifier, idLoc);
              const place = pinned(new Place(identifier, Effect.Unknown, /* reactive */ false, idLoc));
              if (builder.isContextIdentifier(storeRefAsPtr<Pinned<Identifier>>(id)!.ref)) {
                if ((kind as InstructionKind) === InstructionKind.Const) {
                  try {
                    builder.recordError(
                      new CompilerErrorDetail(
                        ErrorCategory.Syntax,
                        /* reason */ "Expect `const` declaration not to be reassigned",
                        /* description */ null,
                        idLoc,
                        /* suggestions */ null,
                      ),
                    );
                  } catch (e) {
                    if (!(e instanceof ThrownCompilerError)) throw e;
                    throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
                  }
                }
                let place2: Pinned<Place>;
                try {
                  place2 = lowerValueToTemporary(builder, {
                    kind: InstructionValueKind.DeclareContext,
                    lvalue: new LValue(place.moved(), InstructionKind.Let),
                    loc: idLoc,
                  });
                } catch (e) {
                  if (!(e instanceof ThrownCompilerError)) throw e;
                  throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
                }
              } else {
                let place2: Pinned<Place>;
                try {
                  place2 = lowerValueToTemporary(builder, {
                    kind: InstructionValueKind.DeclareLocal,
                    lvalue: new LValue(place.moved(), kind),
                    loc: idLoc,
                  });
                } catch (e) {
                  if (!(e instanceof ThrownCompilerError)) throw e;
                  throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
                }
              }
            } else {
              try {
                builder.recordError(
                  new CompilerErrorDetail(
                    ErrorCategory.Invariant,
                    /* reason */ "Could not find binding for declaration",
                    /* description */ null,
                    idLoc,
                    /* suggestions */ null,
                  ),
                );
              } catch (e) {
                if (!(e instanceof ThrownCompilerError)) throw e;
                throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
              }
            }
          } else {
            try {
              builder.recordError(
                new CompilerErrorDetail(
                  ErrorCategory.Syntax,
                  /* reason */ "Expected variable declaration to be an identifier if no initializer was provided",
                  /* description */ null,
                  convertLoc(declarator.binding.loc),
                  /* suggestions */ null,
                ),
              );
            } catch (e) {
              if (!(e instanceof ThrownCompilerError)) throw e;
              throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
            }
          }
        }
      }
      break;
    }
    case AstStmtDataKind.SBreak: {
      const brk = x.value;
      const loc = convertLoc(stmtLoc);
      const target = builder.lookupBreak(labelString(builder, storeRefAsPtr<Pinned<Break>>(brk)!.label));
      const fallthrough = pinned(builder.reserve(BlockKind.Block));
      builder.terminateWithContinuation({ kind: TerminalKind.Goto, block: target, variant: GotoVariant.Break, id: 0, loc }, fallthrough);
      break;
    }
    case AstStmtDataKind.SContinue: {
      const cont = x.value;
      const loc = convertLoc(stmtLoc);
      const target = builder.lookupContinue(labelString(builder, storeRefAsPtr<Pinned<Continue>>(cont)!.label));
      const fallthrough = pinned(builder.reserve(BlockKind.Block));
      builder.terminateWithContinuation({ kind: TerminalKind.Goto, block: target, variant: GotoVariant.Continue, id: 0, loc }, fallthrough);
      break;
    }
    case AstStmtDataKind.SIf: {
      const ifStmt = x.value;
      const loc = convertLoc(stmtLoc);
      // Block for code following the if
      const continuationBlock = pinned(builder.reserve(BlockKind.Block));
      const continuationId = continuationBlock.id;
      // Block for the consequent (if the test is truthy)
      const consequentLoc = statementLoc(storeRefAsPtr<Pinned<AstSIf>>(ifStmt)!.yes);
      const consequentBlock = builder.tryEnter(BlockKind.Block, (builder2, blockId) => {
        lowerStatement(builder2, storeRefAsPtr<Pinned<AstSIf>>(ifStmt)!.yes, null);
        return { kind: TerminalKind.Goto, block: continuationId, variant: GotoVariant.Break, id: 0, loc: consequentLoc };
      });
      // Block for the alternate (if the test is not truthy)
      const alternate = storeRefAsPtr<Pinned<AstSIf>>(ifStmt)!.no;
      let alternateBlock: BlockId;
      if (alternate !== null) {
        const alternateLoc = statementLoc(alternate);
        alternateBlock = builder.tryEnter(BlockKind.Block, (builder2, blockId) => {
          lowerStatement(builder2, alternate, null);
          return { kind: TerminalKind.Goto, block: continuationId, variant: GotoVariant.Break, id: 0, loc: alternateLoc };
        });
      } else {
        // If there is no else clause, use the continuation directly
        alternateBlock = continuationId;
      }
      let place: Pinned<Place>;
      try {
        place = lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<AstSIf>>(ifStmt)!.test);
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      const value = place;
      builder.terminateWithContinuation(
        {
          kind: TerminalKind.If,
          test: value,
          consequent: consequentBlock,
          alternate: alternateBlock,
          fallthrough: continuationId,
          id: 0,
          loc,
        },
        continuationBlock,
      );
      break;
    }
    case AstStmtDataKind.SFor: {
      const forStmt = x.value;
      const loc = convertLoc(stmtLoc);
      builder.pushScope(stmtLoc);
      const testBlock = pinned(builder.reserve(BlockKind.Loop));
      const testBlockId = testBlock.id;
      // Block for code following the loop
      const continuationBlock = pinned(builder.reserve(BlockKind.Block));
      const continuationId = continuationBlock.id;
      // Init block: lower init expression/declaration, then goto test
      const initBlock = builder.tryEnter(BlockKind.Loop, (builder2, blockId) => {
        const init = storeRefAsPtr<Pinned<For>>(forStmt)!.init;
        let initLoc: SourceLocation | null;
        if (init === null) {
          // No init expression (e.g., `for (; ...)`), add a placeholder
          const placeholder: InstructionValue = {
            kind: InstructionValueKind.Primitive,
            value: { kind: PrimitiveValueKind.Undefined },
            loc,
          };
          let place: Pinned<Place>;
          try {
            place = lowerValueToTemporary(builder2, placeholder);
          } catch (e) {
            if (!(e instanceof ThrownCompilerError)) throw e;
            throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
          }
          initLoc = loc;
        } else {
          const data = init.data;
          if (data.kind === AstStmtDataKind.SLocal) {
            const initLoc2 = convertLoc(init.loc);
            lowerStatement(builder2, init, null);
            initLoc = initLoc2;
          } else if (data.kind === AstStmtDataKind.SExpr) {
            const expr = data.value;
            const initLoc2 = convertLoc(storeRefAsPtr<Pinned<SExpr>>(expr)!.value.loc);
            try {
              builder2.recordError(
                new CompilerErrorDetail(
                  ErrorCategory.Todo,
                  /* reason */ "(BuildHIR::lowerStatement) Handle non-variable initialization in ForStatement",
                  /* description */ null,
                  loc,
                  /* suggestions */ null,
                ),
              );
            } catch (e) {
              if (!(e instanceof ThrownCompilerError)) throw e;
              throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
            }
            let place: Pinned<Place>;
            try {
              place = lowerExpressionToTemporary(builder2, storeRefAsPtr<Pinned<SExpr>>(expr)!.value);
            } catch (e) {
              if (!(e instanceof ThrownCompilerError)) throw e;
              throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
            }
            initLoc = initLoc2;
          } else {
            lowerStatement(builder2, init, null);
            initLoc = convertLoc(init.loc);
          }
        }
        return { kind: TerminalKind.Goto, block: testBlockId, variant: GotoVariant.Break, id: 0, loc: initLoc };
      });
      // Update block (optional)
      const update = storeRefAsPtr<Pinned<For>>(forStmt)!.update;
      let updateBlockId: BlockId | null;
      if (update !== null) {
        const updateLoc = convertLoc(update.loc);
        updateBlockId = builder.tryEnter(BlockKind.Loop, (builder2, blockId) => {
          let place: Pinned<Place>;
          try {
            place = lowerExpressionToTemporary(builder2, update);
          } catch (e) {
            if (!(e instanceof ThrownCompilerError)) throw e;
            throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
          }
          return { kind: TerminalKind.Goto, block: testBlockId, variant: GotoVariant.Break, id: 0, loc: updateLoc };
        });
      } else {
        updateBlockId = null;
      }
      // Loop body block
      const continueTarget = updateBlockId ?? testBlockId;
      const bodyLoc = statementLoc(storeRefAsPtr<Pinned<For>>(forStmt)!.body);
      const bodyBlock = builder.tryEnter(BlockKind.Block, (builder2, blockId) =>
        builder2.loopScope(label, continueTarget, continuationId, builder3 => {
          lowerStatement(builder3, storeRefAsPtr<Pinned<For>>(forStmt)!.body, null);
          return { kind: TerminalKind.Goto, block: continueTarget, variant: GotoVariant.Continue, id: 0, loc: bodyLoc };
        }),
      );
      // Emit For terminal, then fill in the test block
      builder.terminateWithContinuation(
        {
          kind: TerminalKind.For,
          init: initBlock,
          test: testBlockId,
          update: updateBlockId,
          loopBlock: bodyBlock,
          fallthrough: continuationId,
          id: 0,
          loc,
        },
        testBlock,
      );
      // Fill in the test block
      const testExpr = storeRefAsPtr<Pinned<For>>(forStmt)!.test;
      if (testExpr !== null) {
        let place: Pinned<Place>;
        try {
          place = lowerExpressionToTemporary(builder, testExpr);
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        const value = place;
        builder.terminateWithContinuation(
          {
            kind: TerminalKind.Branch,
            test: value,
            consequent: bodyBlock,
            alternate: continuationId,
            fallthrough: continuationId,
            id: 0,
            loc,
          },
          continuationBlock,
        );
      } else {
        // The parser drops a test that is always true, so this may have been `for (let i = 0; true; i++)`, which
        // upstream compiles. `bun lint` sees the source as written, and reports what upstream reports.
        if (builder.env.outputMode === OutputMode.Lint) {
          try {
            builder.recordError(
              new CompilerErrorDetail(
                ErrorCategory.Todo,
                /* reason */ "(BuildHIR::lowerStatement) Handle empty test in ForStatement",
                /* description */ null,
                loc,
                /* suggestions */ null,
              ),
            );
          } catch (e) {
            if (!(e instanceof ThrownCompilerError)) throw e;
            throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
          }
        }
        const trueVal: InstructionValue = {
          kind: InstructionValueKind.Primitive,
          value: { kind: PrimitiveValueKind.Boolean, value: true },
          loc,
        };
        let place: Pinned<Place>;
        try {
          place = lowerValueToTemporary(builder, trueVal);
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        const value = place;
        builder.terminateWithContinuation(
          {
            kind: TerminalKind.Branch,
            test: value,
            consequent: bodyBlock,
            alternate: continuationId,
            fallthrough: continuationId,
            id: 0,
            loc,
          },
          continuationBlock,
        );
      }
      builder.popScope();
      break;
    }
    case AstStmtDataKind.SWhile: {
      const whileStmt = x.value;
      const loc = convertLoc(stmtLoc);
      // Block used to evaluate whether to (re)enter or exit the loop
      const conditionalBlock = pinned(builder.reserve(BlockKind.Loop));
      const conditionalId = conditionalBlock.id;
      // Block for code following the loop
      const continuationBlock = pinned(builder.reserve(BlockKind.Block));
      const continuationId = continuationBlock.id;
      // Loop body
      const bodyLoc = statementLoc(storeRefAsPtr<Pinned<While>>(whileStmt)!.body);
      const loopBlock = builder.tryEnter(BlockKind.Block, (builder2, blockId) =>
        builder2.loopScope(label, conditionalId, continuationId, builder3 => {
          lowerStatement(builder3, storeRefAsPtr<Pinned<While>>(whileStmt)!.body, null);
          return { kind: TerminalKind.Goto, block: conditionalId, variant: GotoVariant.Continue, id: 0, loc: bodyLoc };
        }),
      );
      // Emit While terminal, jumping to the conditional block
      builder.terminateWithContinuation(
        { kind: TerminalKind.While, test: conditionalId, loopBlock, fallthrough: continuationId, id: 0, loc },
        conditionalBlock,
      );
      // Fill in the conditional block: lower test, branch
      let place: Pinned<Place>;
      try {
        place = lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<While>>(whileStmt)!.test);
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      const value = place;
      builder.terminateWithContinuation(
        {
          kind: TerminalKind.Branch,
          test: value,
          consequent: loopBlock,
          alternate: continuationId,
          fallthrough: conditionalId,
          id: 0,
          loc,
        },
        continuationBlock,
      );
      break;
    }
    case AstStmtDataKind.SDoWhile: {
      const doWhileStmt = x.value;
      const loc = convertLoc(stmtLoc);
      // Block used to evaluate whether to (re)enter or exit the loop
      const conditionalBlock = pinned(builder.reserve(BlockKind.Loop));
      const conditionalId = conditionalBlock.id;
      // Block for code following the loop
      const continuationBlock = pinned(builder.reserve(BlockKind.Block));
      const continuationId = continuationBlock.id;
      // Loop body, executed at least once unconditionally prior to exit
      const bodyLoc = statementLoc(storeRefAsPtr<Pinned<DoWhile>>(doWhileStmt)!.body);
      const loopBlock = builder.tryEnter(BlockKind.Block, (builder2, blockId) =>
        builder2.loopScope(label, conditionalId, continuationId, builder3 => {
          lowerStatement(builder3, storeRefAsPtr<Pinned<DoWhile>>(doWhileStmt)!.body, null);
          return { kind: TerminalKind.Goto, block: conditionalId, variant: GotoVariant.Continue, id: 0, loc: bodyLoc };
        }),
      );
      // Jump to the conditional block
      builder.terminateWithContinuation(
        { kind: TerminalKind.DoWhile, loopBlock, test: conditionalId, fallthrough: continuationId, id: 0, loc },
        conditionalBlock,
      );
      // Fill in the conditional block: lower test, branch
      let place: Pinned<Place>;
      try {
        place = lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<DoWhile>>(doWhileStmt)!.test);
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      const value = place;
      builder.terminateWithContinuation(
        {
          kind: TerminalKind.Branch,
          test: value,
          consequent: loopBlock,
          alternate: continuationId,
          fallthrough: conditionalId,
          id: 0,
          loc,
        },
        continuationBlock,
      );
      break;
    }
    case AstStmtDataKind.SForIn: {
      const forIn = x.value;
      const loc = convertLoc(stmtLoc);
      builder.pushScope(stmtLoc);
      const continuationBlock = pinned(builder.reserve(BlockKind.Block));
      const continuationId = continuationBlock.id;
      const initBlock = pinned(builder.reserve(BlockKind.Loop));
      const initBlockId = initBlock.id;
      const bodyLoc = statementLoc(storeRefAsPtr<Pinned<ForIn>>(forIn)!.body);
      const loopBlock = builder.tryEnter(BlockKind.Block, (builder2, blockId) =>
        builder2.loopScope(label, initBlockId, continuationId, builder3 => {
          lowerStatement(builder3, storeRefAsPtr<Pinned<ForIn>>(forIn)!.body, null);
          return { kind: TerminalKind.Goto, block: initBlockId, variant: GotoVariant.Continue, id: 0, loc: bodyLoc };
        }),
      );
      let place: Pinned<Place>;
      try {
        place = lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<ForIn>>(forIn)!.value);
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      const value = place;
      builder.terminateWithContinuation(
        { kind: TerminalKind.ForIn, init: initBlockId, loopBlock, fallthrough: continuationId, id: 0, loc },
        initBlock,
      );
      // Lower the init: NextPropertyOf + assignment
      const leftLoc = convertLoc(storeRefAsPtr<Pinned<ForIn>>(forIn)!.init.loc) ?? loc;
      let place2: Pinned<Place>;
      try {
        place2 = lowerValueToTemporary(builder, { kind: InstructionValueKind.NextPropertyOf, value, loc: leftLoc });
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      const nextProperty = place2;
      const assignResult = lowerForInOfLeft(
        builder,
        storeRefAsPtr<Pinned<ForIn>>(forIn)!.init,
        leftLoc,
        nextProperty.clone(),
        "ForInStatement",
      );
      // Use the assign result (StoreLocal temp) as the test, matching TS behavior
      const testValue = assignResult ?? nextProperty;
      let place3: Pinned<Place>;
      try {
        place3 = lowerValueToTemporary(builder, { kind: InstructionValueKind.LoadLocal, place: testValue, loc: leftLoc });
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      builder.terminateWithContinuation(
        {
          kind: TerminalKind.Branch,
          test: place3,
          consequent: loopBlock,
          alternate: continuationId,
          fallthrough: continuationId,
          id: 0,
          loc,
        },
        continuationBlock,
      );
      builder.popScope();
      break;
    }
    case AstStmtDataKind.SForOf: {
      const forOf = x.value;
      const loc = convertLoc(stmtLoc);
      builder.pushScope(stmtLoc);
      const continuationBlock = pinned(builder.reserve(BlockKind.Block));
      const continuationId = continuationBlock.id;
      const initBlock = pinned(builder.reserve(BlockKind.Loop));
      const initBlockId = initBlock.id;
      const testBlock = pinned(builder.reserve(BlockKind.Loop));
      const testBlockId = testBlock.id;
      if (storeRefAsPtr<Pinned<ForOf>>(forOf)!.isAwait) {
        try {
          builder.recordError(
            new CompilerErrorDetail(
              ErrorCategory.Todo,
              /* reason */ "(BuildHIR::lowerStatement) Handle for-await loops",
              /* description */ null,
              loc,
              /* suggestions */ null,
            ),
          );
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        builder.popScope();
        return;
      }
      const bodyLoc = statementLoc(storeRefAsPtr<Pinned<ForOf>>(forOf)!.body);
      const loopBlock = builder.tryEnter(BlockKind.Block, (builder2, blockId) =>
        builder2.loopScope(label, initBlockId, continuationId, builder3 => {
          lowerStatement(builder3, storeRefAsPtr<Pinned<ForOf>>(forOf)!.body, null);
          return { kind: TerminalKind.Goto, block: initBlockId, variant: GotoVariant.Continue, id: 0, loc: bodyLoc };
        }),
      );
      let place: Pinned<Place>;
      try {
        place = lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<ForOf>>(forOf)!.value);
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      const value = place;
      builder.terminateWithContinuation(
        { kind: TerminalKind.ForOf, init: initBlockId, test: testBlockId, loopBlock, fallthrough: continuationId, id: 0, loc },
        initBlock,
      );
      // Init block: GetIterator, goto test
      let place2: Pinned<Place>;
      try {
        place2 = lowerValueToTemporary(builder, {
          kind: InstructionValueKind.GetIterator,
          collection: pinned(value.clone()),
          loc: value.loc,
        });
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      const nextProperty = place2;
      builder.terminateWithContinuation({ kind: TerminalKind.Goto, block: testBlockId, variant: GotoVariant.Break, id: 0, loc }, testBlock);
      // Test block: IteratorNext, assign, branch
      const leftLoc = convertLoc(storeRefAsPtr<Pinned<ForOf>>(forOf)!.init.loc) ?? loc;
      let place3: Pinned<Place>;
      try {
        place3 = lowerValueToTemporary(builder, {
          kind: InstructionValueKind.IteratorNext,
          iterator: nextProperty,
          collection: value,
          loc: leftLoc,
        });
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      const assignResult = lowerForInOfLeft(builder, storeRefAsPtr<Pinned<ForOf>>(forOf)!.init, leftLoc, place3.clone(), "ForOfStatement");
      // Use the assign result (StoreLocal temp) as the test, matching TS behavior
      const testValue = assignResult ?? place3;
      let test: Pinned<Place>;
      try {
        test = lowerValueToTemporary(builder, { kind: InstructionValueKind.LoadLocal, place: testValue, loc: leftLoc });
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      builder.terminateWithContinuation(
        { kind: TerminalKind.Branch, test, consequent: loopBlock, alternate: continuationId, fallthrough: continuationId, id: 0, loc },
        continuationBlock,
      );
      builder.popScope();
      break;
    }
    case AstStmtDataKind.SSwitch: {
      const switchStmt = x.value;
      const loc = convertLoc(stmtLoc);
      builder.pushScope(storeRefAsPtr<Pinned<Switch>>(switchStmt)!.bodyLoc);
      const continuationBlock = pinned(builder.reserve(BlockKind.Block));
      const continuationId = continuationBlock.id;
      // Iterate through cases in reverse order so that previous blocks can
      // fallthrough to successors
      let fallthrough: BlockId = continuationId;
      const cases = pinned(astAllocVec2<Pinned<Case>>());
      let hasDefault: boolean = false;
      const end = storeRefAsPtr<Pinned<Switch>>(switchStmt)!.cases.length;
      for (let ii = end - 1; ii >= 0; ii--) {
        const case_ = storeRefAsPtr<Pinned<Switch>>(switchStmt)!.cases[ii];
        const caseLoc = convertLoc(case_.loc);
        if (case_.value === null) {
          if (hasDefault) {
            try {
              builder.recordError(
                new CompilerErrorDetail(
                  ErrorCategory.Syntax,
                  /* reason */ "Expected at most one `default` branch in a switch statement",
                  /* description */ null,
                  caseLoc,
                  /* suggestions */ null,
                ),
              );
            } catch (e) {
              if (!(e instanceof ThrownCompilerError)) throw e;
              throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
            }
            break;
          }
          hasDefault = true;
        }
        const fallthroughTarget = fallthrough;
        const block = builder.tryEnter(BlockKind.Block, (builder2, blockId) =>
          builder2.switchScope(label, continuationId, builder3 => {
            for (const consequent of case_.body) lowerStatement(builder3, consequent, null);
            return { kind: TerminalKind.Goto, block: fallthroughTarget, variant: GotoVariant.Break, id: 0, loc: caseLoc };
          }),
        );
        const testExpr = case_.value;
        let test: Pinned<Place> | null;
        if (testExpr !== null) {
          let place: Pinned<Place>;
          try {
            place = lowerReorderableExpression(builder, testExpr);
          } catch (e) {
            if (!(e instanceof ThrownCompilerError)) throw e;
            throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
          }
          const value = place;
          test = value;
        } else {
          test = null;
        }
        cases.push(new Case(test, block, caseLoc));
        fallthrough = block;
      }
      // Reverse back to original order
      reverseRecords(cases.room, 0, cases.length);
      // If no default case, add one that jumps to continuation
      if (!hasDefault) cases.push(new Case(null, continuationId, null));
      builder.popScope();
      let place: Pinned<Place>;
      try {
        place = lowerExpressionToTemporary(builder, storeRefAsPtr<Pinned<Switch>>(switchStmt)!.test);
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      const value = place;
      builder.terminateWithContinuation(
        { kind: TerminalKind.Switch, test: value, cases, fallthrough: continuationId, id: 0, loc },
        continuationBlock,
      );
      break;
    }
    case AstStmtDataKind.STry: {
      const tryStmt = x.value;
      const loc = convertLoc(stmtLoc);
      const continuationBlock = pinned(builder.reserve(BlockKind.Block));
      const continuationId = continuationBlock.id;
      const h = storeRefAsPtr<Pinned<Try>>(tryStmt)!.catch_;
      if (h === null) {
        try {
          builder.recordError(
            new CompilerErrorDetail(
              ErrorCategory.Todo,
              /* reason */ "(BuildHIR::lowerStatement) Handle TryStatement without a catch clause",
              /* description */ null,
              loc,
              /* suggestions */ null,
            ),
          );
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        return;
      }
      if (storeRefAsPtr<Pinned<Try>>(tryStmt)!.finally_ !== null) {
        try {
          builder.recordError(
            new CompilerErrorDetail(
              ErrorCategory.Todo,
              /* reason */ "(BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause",
              /* description */ null,
              loc,
              /* suggestions */ null,
            ),
          );
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
      }
      // Set up handler binding if catch has a param
      const param = h.binding;
      let handlerBindingInfo: [Pinned<Place>, Binding] | null;
      if (param !== null) {
        const data = param.data;
        const isDestructuring = data.kind === BKind.BObject || data.kind === BKind.BArray;
        // Check for destructuring in catch clause params.
        // Match TS behavior: Babel doesn't register destructured catch bindings
        // in its scope, so resolveIdentifier fails and records an invariant error.
        if (isDestructuring) {
          // Iterate the pattern to find all identifier locs for error reporting
          const idLocs = pinned(new Vec<SourceLocation | null>());
          collectIdentifierLocs(builder.env, param, idLocs);
          for (const idLoc of idLocs.all()) {
            try {
              builder.recordError(
                new CompilerErrorDetail(
                  ErrorCategory.Invariant,
                  /* reason */ "(BuildHIR::lowerAssignment) Could not find binding for declaration.",
                  /* description */ null,
                  idLoc,
                  /* suggestions */ null,
                ),
              );
            } catch (e) {
              if (!(e instanceof ThrownCompilerError)) throw e;
              throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
            }
          }
          handlerBindingInfo = null;
        } else {
          const paramLoc = convertLoc(param.loc);
          const id = builder.makeTemporary(paramLoc);
          promoteTemporary(builder, id);
          const place = pinned(new Place(/* identifier */ id, Effect.Unknown, /* reactive */ false, paramLoc));
          // Emit DeclareLocal for the catch binding
          let place2: Pinned<Place>;
          try {
            place2 = lowerValueToTemporary(builder, {
              kind: InstructionValueKind.DeclareLocal,
              lvalue: new LValue(place.clone(), InstructionKind.Catch),
              loc: paramLoc,
            });
          } catch (e) {
            if (!(e instanceof ThrownCompilerError)) throw e;
            throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
          }
          handlerBindingInfo = [place, param];
        }
      } else {
        handlerBindingInfo = null;
      }
      // Create the handler (catch) block
      const handlerBindingForBlock: [Pinned<Place>, Binding] | null =
        handlerBindingInfo !== null ? [handlerBindingInfo[0].clone(), handlerBindingInfo[1]] : null;
      const handlerLoc = convertLoc(h.loc);
      // Use the catch param's loc for the assignment, matching TS: handlerBinding.path.node.loc
      const binding = h.binding;
      const handlerParamLoc: SourceLocation | null = binding !== null ? convertLoc(binding.loc) : null;
      const handlerBlock = builder.tryEnter(BlockKind.Catch, (builder2, blockId) => {
        builder2.pushScope(h.loc);
        if (handlerBindingForBlock !== null) {
          const [place, pattern] = handlerBindingForBlock;
          let place2: Pinned<Place> | null;
          try {
            place2 = lowerAssignmentBinding(
              builder2,
              handlerParamLoc ?? handlerLoc,
              InstructionKind.Catch,
              pattern,
              place.clone(),
              AssignmentStyle.Assignment,
            );
          } catch (e) {
            if (!(e instanceof ThrownCompilerError)) throw e;
            throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
          }
        }
        // Lower the catch body using lower_block_statement to get hoisting support.
        // Match TS behavior where `lowerStatement(builder, handlerPath.get('body'))`
        // processes the catch body as a BlockStatement (with hoisting).
        builder2.pushScope(h.bodyLoc);
        if (handlerBindingForBlock !== null) {
          const pattern = handlerBindingForBlock[1];
          const data = pattern.data;
          if (data.kind === BKind.BIdentifier) {
            const id = data.value;
            const target = builder2.resolveRef(storeRefAsPtr<Pinned<Identifier>>(id)!.ref);
            if (
              !builder2.isContextIdentifier(storeRefAsPtr<Pinned<Identifier>>(id)!.ref) &&
              catchParamReferencedInNestedFn(builder2, target, h.body)
            ) {
              const idLoc = convertLoc(pattern.loc);
              let variableBinding: VariableBinding;
              try {
                variableBinding = builder2.resolveIdentifier(storeRefAsPtr<Pinned<Identifier>>(id)!.ref, idLoc);
              } catch (e) {
                if (!(e instanceof ThrownCompilerError)) throw e;
                throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
              }
              if (variableBinding.kind === VariableBindingKind.Identifier) {
                const hoistPlace = pinned(new Place(variableBinding.identifier, Effect.Unknown, /* reactive */ false, idLoc));
                let place: Pinned<Place>;
                try {
                  place = lowerValueToTemporary(builder2, {
                    kind: InstructionValueKind.DeclareContext,
                    lvalue: new LValue(hoistPlace.moved(), InstructionKind.HoistedLet),
                    loc: idLoc,
                  });
                } catch (e) {
                  if (!(e instanceof ThrownCompilerError)) throw e;
                  throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
                }
                builder2.addContextIdentifier(storeRefAsPtr<Pinned<Identifier>>(id)!.ref);
                builder2.env.addHoistedIdentifier(refInnerIndex(storeRefAsPtr<Pinned<Identifier>>(id)!.ref));
              }
            }
          }
        }
        lowerBlockStatementWithScope(builder2, h.body);
        builder2.popScope();
        builder2.popScope();
        return { kind: TerminalKind.Goto, block: continuationId, variant: GotoVariant.Break, id: 0, loc: handlerLoc };
      });
      // Create the try block
      // Use lower_block_statement to get hoisting support for bindings
      // declared inside the try body.
      const tryBodyLoc = convertLoc(storeRefAsPtr<Pinned<Try>>(tryStmt)!.bodyLoc);
      const tryBlock = builder.tryEnter(BlockKind.Block, (builder2, blockId) => {
        builder2.pushScope(stmtLoc);
        builder2.tryEnterTryCatch(handlerBlock, builder => {
          lowerBlockStatement(builder, storeRefAsPtr<Pinned<Try>>(tryStmt)!.body);
        });
        builder2.popScope();
        return { kind: TerminalKind.Goto, block: continuationId, variant: GotoVariant.Try, id: 0, loc: tryBodyLoc };
      });
      builder.terminateWithContinuation(
        {
          kind: TerminalKind.Try,
          block: tryBlock,
          handlerBinding: handlerBindingInfo !== null ? handlerBindingInfo[0] : null,
          handler: handlerBlock,
          handlerLoc,
          handlerBodyLoc: convertLoc(h.bodyLoc),
          fallthrough: continuationId,
          id: 0,
          loc,
        },
        continuationBlock,
      );
      break;
    }
    case AstStmtDataKind.SLabel: {
      const labeledStmt = x.value;
      let x2: string;
      try {
        const builderLabelString = labelString(builder, storeRefAsPtr<Pinned<Label>>(labeledStmt)!.name);
        if (builderLabelString === null) throw new ThrownCompilerError(coldTodo("Unresolved label reference", null));
        x2 = builderLabelString;
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      const labelName = x2;
      const loc = convertLoc(stmtLoc);
      // Check if the body is a loop statement - if so, delegate with label
      switch (storeRefAsPtr<Pinned<Label>>(labeledStmt)!.stmt.data.kind) {
        case AstStmtDataKind.SFor:
        case AstStmtDataKind.SWhile:
        case AstStmtDataKind.SDoWhile:
        case AstStmtDataKind.SForIn:
        case AstStmtDataKind.SForOf:
          // Labeled loops are special because of continue, push the label down
          lowerStatement(builder, storeRefAsPtr<Pinned<Label>>(labeledStmt)!.stmt, labelName);
          break;
        default: {
          // All other statements create a continuation block to allow `break`
          const continuationBlock = pinned(builder.reserve(BlockKind.Block));
          const continuationId = continuationBlock.id;
          const bodyLoc = statementLoc(storeRefAsPtr<Pinned<Label>>(labeledStmt)!.stmt);
          const block = builder.tryEnter(BlockKind.Block, (builder2, blockId) => {
            builder2.labelScope(labelName, continuationId, builder => {
              lowerStatement(builder, storeRefAsPtr<Pinned<Label>>(labeledStmt)!.stmt, null);
            });
            return { kind: TerminalKind.Goto, block: continuationId, variant: GotoVariant.Break, id: 0, loc: bodyLoc };
          });
          builder.terminateWithContinuation(
            { kind: TerminalKind.Label, block, fallthrough: continuationId, id: 0, loc },
            continuationBlock,
          );
        }
      }
      break;
    }
    case AstStmtDataKind.SWith: {
      const loc = convertLoc(stmtLoc);
      try {
        builder.recordError(
          new CompilerErrorDetail(
            ErrorCategory.UnsupportedSyntax,
            /* reason */ "JavaScript 'with' syntax is not supported",
            /* description */ "'with' syntax is considered deprecated and removed from JavaScript standards, consider alternatives",
            loc,
            /* suggestions */ null,
          ),
        );
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      let place: Pinned<Place>;
      try {
        place = lowerValueToTemporary(builder, { kind: InstructionValueKind.UnsupportedNode, nodeType: "WithStatement", loc });
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      break;
    }
    case AstStmtDataKind.SFunction: {
      const funcDecl = x.value;
      try {
        lowerFunctionDeclaration(builder, storeRefAsPtr<Pinned<SFunction>>(funcDecl)!.func, stmtLoc);
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      break;
    }
    case AstStmtDataKind.SClass: {
      const loc = convertLoc(stmtLoc);
      try {
        builder.recordError(
          new CompilerErrorDetail(
            ErrorCategory.UnsupportedSyntax,
            /* reason */ "Inline `class` declarations are not supported",
            /* description */ "Move class declarations outside of components/hooks",
            loc,
            /* suggestions */ null,
          ),
        );
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      let place: Pinned<Place>;
      try {
        place = lowerValueToTemporary(builder, { kind: InstructionValueKind.UnsupportedNode, nodeType: "ClassDeclaration", loc });
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      break;
    }
    case AstStmtDataKind.SImport:
    case AstStmtDataKind.SExportClause:
    case AstStmtDataKind.SExportDefault:
    case AstStmtDataKind.SExportFrom:
    case AstStmtDataKind.SExportStar:
    case AstStmtDataKind.SExportEquals: {
      const loc = convertLoc(stmtLoc);
      const data = stmt.data as Data;
      let nodeTypeName: string;
      switch (data.kind) {
        case AstStmtDataKind.SImport:
          nodeTypeName = "ImportDeclaration";
          break;
        case AstStmtDataKind.SExportDefault:
          nodeTypeName = "ExportDefaultDeclaration";
          break;
        case AstStmtDataKind.SExportStar:
          nodeTypeName = "ExportAllDeclaration";
          break;
        default:
          nodeTypeName = "ExportNamedDeclaration";
      }
      try {
        builder.recordError(
          new CompilerErrorDetail(
            ErrorCategory.Syntax,
            /* reason */ "JavaScript `import` and `export` statements may only appear at the top level of a module",
            /* description */ null,
            loc,
            /* suggestions */ null,
          ),
        );
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      let place: Pinned<Place>;
      try {
        place = lowerValueToTemporary(builder, { kind: InstructionValueKind.UnsupportedNode, nodeType: nodeTypeName, loc });
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      break;
    }
    case AstStmtDataKind.SEnum: {
      const loc = convertLoc(stmtLoc);
      let place: Pinned<Place>;
      try {
        place = lowerValueToTemporary(builder, { kind: InstructionValueKind.UnsupportedNode, nodeType: "TSEnumDeclaration", loc });
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      break;
    }
    case AstStmtDataKind.STypeScript:
    case AstStmtDataKind.SComment:
    case AstStmtDataKind.SDirective:
      break;
    case AstStmtDataKind.SNamespace: {
      // TypeScript/Flow type declarations are type-only, skip them
      const loc = convertLoc(stmtLoc);
      try {
        builder.recordError(
          new CompilerErrorDetail(
            ErrorCategory.Todo,
            /* reason */ "Unsupported statement kind 'SNamespace'",
            /* description */ null,
            loc,
            /* suggestions */ null,
          ),
        );
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      let place: Pinned<Place>;
      try {
        place = lowerValueToTemporary(builder, { kind: InstructionValueKind.UnsupportedNode, nodeType: "TSModuleDeclaration", loc });
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      break;
    }
    case AstStmtDataKind.SLazyExport: {
      const loc = convertLoc(stmtLoc);
      try {
        builder.recordError(
          new CompilerErrorDetail(
            ErrorCategory.Todo,
            /* reason */ "Unsupported statement kind 'SLazyExport'",
            /* description */ null,
            loc,
            /* suggestions */ null,
          ),
        );
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      break;
    }
  }
}

function collectIdentifierLocs(env: Pinned<Environment>, pat: Binding, locs: Pinned<Vec<SourceLocation | null>>): void {
  if (!env.hasStack()) return;
  const data = pat.data;
  switch (data.kind) {
    case BKind.BIdentifier:
      locs.push(convertLoc(pat.loc));
      return;
    case BKind.BObject: {
      const obj = data.value;
      for (const prop of storeRefAsPtr<Pinned<BObject>>(obj)!.getProperties()) collectIdentifierLocs(env, prop.value, locs);
      return;
    }
    case BKind.BArray: {
      const arr = data.value;
      for (const elem of storeRefAsPtr<Pinned<BArray>>(arr)!.getItems()) collectIdentifierLocs(env, elem.binding, locs);
      return;
    }
    case BKind.BMissing:
      return;
  }
}

function labelString(builder: Pinned<HirBuilder>, label: LocRef | null): string | null {
  if (label !== null && refIsValid(label.ref_)) {
    const r = label.ref_;
    try {
      return builder.refName(r);
    } catch (e) {
      if (!(e instanceof ThrownCompilerError)) throw e;
      throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
    }
  }
  return null;
}

function lowerForInOfLeft(
  builder: Pinned<HirBuilder>,
  init: Stmt,
  leftLoc: SourceLocation | null,
  value: Pinned<Place>,
  stmtKind: string,
): Pinned<Place> | null {
  const data = init.data;
  if (data.kind === AstStmtDataKind.SLocal) {
    const varDecl = data.value;
    if (storeRefAsPtr<Pinned<Local>>(varDecl)!.decls.length !== 1) {
      try {
        builder.recordError(
          new CompilerErrorDetail(
            ErrorCategory.Invariant,
            /* reason */ `Expected only one declaration in ${stmtKind} init, got ${storeRefAsPtr<Pinned<Local>>(varDecl)!.decls.length}`,
            /* description */ null,
            leftLoc,
            /* suggestions */ null,
          ),
        );
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
    }
    const all = storeRefAsPtr<Pinned<Local>>(varDecl)!.decls;
    if (all.length > 0) {
      const declarator = all.room[0];
      try {
        return lowerAssignmentBinding(builder, leftLoc, InstructionKind.Let, declarator.binding, value, AssignmentStyle.Assignment);
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
    }
    return null;
  }
  if (data.kind === AstStmtDataKind.SExpr) {
    const expr = data.value;
    try {
      return lowerAssignment(
        builder,
        leftLoc,
        InstructionKind.Reassign,
        storeRefAsPtr<Pinned<SExpr>>(expr)!.value,
        value,
        AssignmentStyle.Assignment,
      );
    } catch (e) {
      if (!(e instanceof ThrownCompilerError)) throw e;
      throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
    }
  }
  try {
    builder.recordError(
      new CompilerErrorDetail(
        ErrorCategory.Invariant,
        /* reason */ `Unexpected ${stmtKind} init statement kind`,
        /* description */ null,
        leftLoc,
        /* suggestions */ null,
      ),
    );
  } catch (e) {
    if (!(e instanceof ThrownCompilerError)) throw e;
    throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
  }
  return null;
}

export function lowerAssignmentBinding(
  builder: Pinned<HirBuilder>,
  loc: SourceLocation | null,
  kind: InstructionKind,
  target: Binding,
  value: Pinned<Place>,
  assignmentStyle: AssignmentStyle,
): Pinned<Place> | null {
  if (!builder.env.hasStack()) throw new ThrownCompilerError(CompilerError.from(nestedTooDeeply()));
  const data = target.data;
  switch (data.kind) {
    case BKind.BIdentifier: {
      const id = data.value;
      const idLoc = convertLoc(target.loc);
      const result = lowerIdentifierForAssignment(builder, loc, idLoc, kind, storeRefAsPtr<Pinned<Identifier>>(id)!.ref);
      if (result === null) return null;
      if (result !== null && result.kind === IdentifierForAssignmentKind.Global) {
        const temp = pinned(
          lowerValueToTemporary(builder, { kind: InstructionValueKind.StoreGlobal, name: result.name, ref_: result.ref_, value, loc }),
        );
        return temp;
      }
      if (!(result !== null && result.kind === IdentifierForAssignmentKind.Place)) unreachable();
      const place = result.value;
      if (builder.isContextIdentifier(storeRefAsPtr<Pinned<Identifier>>(id)!.ref)) {
        const isHoisted = builder.env.isHoistedIdentifier(refInnerIndex(storeRefAsPtr<Pinned<Identifier>>(id)!.ref));
        if (kind === InstructionKind.Const && !isHoisted)
          builder.recordError(
            new CompilerErrorDetail(
              ErrorCategory.Syntax,
              /* reason */ "Expected `const` declaration not to be reassigned",
              /* description */ null,
              loc,
              /* suggestions */ null,
            ),
          );
        if (
          kind !== InstructionKind.Const &&
          kind !== InstructionKind.Reassign &&
          kind !== InstructionKind.Let &&
          kind !== InstructionKind.Function
        ) {
          builder.recordError(
            new CompilerErrorDetail(
              ErrorCategory.Syntax,
              /* reason */ "Unexpected context variable kind",
              /* description */ null,
              loc,
              /* suggestions */ null,
            ),
          );
          const temp = pinned(lowerValueToTemporary(builder, { kind: InstructionValueKind.UnsupportedNode, nodeType: "Identifier", loc }));
          return temp;
        }
        const temp = pinned(
          lowerValueToTemporary(builder, {
            kind: InstructionValueKind.StoreContext,
            lvalue: new LValue(place.moved(), kind),
            value,
            loc,
          }),
        );
        return temp;
      }
      const temp = pinned(
        lowerValueToTemporary(builder, {
          kind: InstructionValueKind.StoreLocal,
          lvalue: new LValue(place.moved(), kind),
          value,
          typeAnnotation: null,
          loc,
        }),
      );
      return temp;
    }
    case BKind.BArray: {
      const pattern = data.value;
      const items = pinned(astAllocVec<ArrayPatternElement>());
      const followups = pinned(new Vec<[Pinned<Place>, Binding, Expr | null]>());
      const elements = storeRefAsPtr<Pinned<BArray>>(pattern)!.getItems();
      const lastIdx = wrappingSub(elements.length, 1);
      for (let i = 0; i < elements.length; i++) {
        const element = elements[i];
        const isSpread = storeRefAsPtr<Pinned<BArray>>(pattern)!.hasSpread && i === lastIdx;
        const data = element.binding.data;
        if (data.kind === BKind.BMissing) {
          items.push({ kind: ArrayPatternElementKind.Hole });
        } else {
          if (
            data.kind === BKind.BIdentifier &&
            element.defaultValue === null &&
            (assignmentStyle === AssignmentStyle.Assignment ||
              !builder.isContextIdentifier(storeRefAsPtr<Pinned<Identifier>>(data.value)!.ref))
          ) {
            const id = data.value;
            const elemLoc = convertLoc(element.binding.loc);
            const lowerIdentifier = lowerIdentifierForAssignment(
              builder,
              elemLoc,
              elemLoc,
              kind,
              storeRefAsPtr<Pinned<Identifier>>(id)!.ref,
            );
            if (lowerIdentifier !== null && lowerIdentifier.kind === IdentifierForAssignmentKind.Place) {
              const place = lowerIdentifier.value;
              if (isSpread) items.push({ kind: ArrayPatternElementKind.Spread, value: new SpreadPattern(place.moved()) });
              else items.push({ kind: ArrayPatternElementKind.Place, value: place });
            } else if (lowerIdentifier !== null && lowerIdentifier.kind === IdentifierForAssignmentKind.Global) {
              const temp = pinned(buildTemporaryPlace(builder, elemLoc));
              promoteTemporary(builder, temp.identifier);
              if (isSpread) items.push({ kind: ArrayPatternElementKind.Spread, value: new SpreadPattern(temp.clone()) });
              else items.push({ kind: ArrayPatternElementKind.Place, value: pinned(temp.clone()) });
              followups.push([temp, element.binding, null]);
            } else if (!isSpread) {
              items.push({ kind: ArrayPatternElementKind.Hole });
            }
          } else {
            // Nested pattern, default value, or context variable: use temporary + followup
            const elemLoc = convertLoc(builder.withDefault(element.binding.loc));
            const temp = pinned(buildTemporaryPlace(builder, elemLoc));
            promoteTemporary(builder, temp.identifier);
            if (isSpread) items.push({ kind: ArrayPatternElementKind.Spread, value: new SpreadPattern(temp.clone()) });
            else items.push({ kind: ArrayPatternElementKind.Place, value: pinned(temp.clone()) });
            followups.push([temp, element.binding, element.defaultValue]);
          }
        }
      }
      const temporary = pinned(
        lowerValueToTemporary(builder, {
          kind: InstructionValueKind.Destructure,
          lvalue: new LValuePattern({ kind: PatternKind.Array, value: new ArrayPattern(items.moved(), convertLoc(target.loc)) }, kind),
          value,
          loc,
        }),
      );
      const all = followups.all();
      for (const [place, path, default_] of all) {
        const followupLoc = convertLoc(builder.withDefault(path.loc)) ?? loc;
        const resolved = default_ !== null ? pinned(lowerDefaultValue(builder, followupLoc, place, default_)) : place;
        lowerAssignmentBinding(builder, followupLoc, kind, path, resolved, assignmentStyle);
      }
      return temporary;
    }
    case BKind.BObject: {
      const pattern = data.value;
      const properties = pinned(astAllocVec<ObjectPropertyOrSpread>());
      const followups = pinned(new Vec<[Pinned<Place>, Binding, Expr | null]>());
      for (const prop of storeRefAsPtr<Pinned<BObject>>(pattern)!.getProperties()) {
        const propLoc = convertLoc(builder.withDefault(prop.value.loc));
        if ((prop.flags & (1 << AstProperty.IsSpread)) !== 0) {
          const data = prop.value.data;
          if (
            data.kind === BKind.BIdentifier &&
            prop.defaultValue === null &&
            (assignmentStyle === AssignmentStyle.Assignment ||
              !builder.isContextIdentifier(storeRefAsPtr<Pinned<Identifier>>(data.value)!.ref))
          ) {
            const lowerIdentifier = lowerIdentifierForAssignment(
              builder,
              propLoc,
              propLoc,
              kind,
              storeRefAsPtr<Pinned<Identifier>>(data.value)!.ref,
            );
            if (lowerIdentifier !== null && lowerIdentifier.kind === IdentifierForAssignmentKind.Place) {
              const place = lowerIdentifier.value;
              properties.push({ kind: ObjectPropertyOrSpreadKind.Spread, value: new SpreadPattern(place.moved()) });
            } else if (lowerIdentifier !== null && lowerIdentifier.kind === IdentifierForAssignmentKind.Global) {
              builder.recordError(
                new CompilerErrorDetail(
                  ErrorCategory.Todo,
                  /* reason */ "Expected reassignment of globals to enable forceTemporaries",
                  /* description */ null,
                  propLoc,
                  /* suggestions */ null,
                ),
              );
            }
          } else if (data.kind === BKind.BIdentifier) {
            const temp = pinned(buildTemporaryPlace(builder, propLoc));
            promoteTemporary(builder, temp.identifier);
            properties.push({ kind: ObjectPropertyOrSpreadKind.Spread, value: new SpreadPattern(temp.clone()) });
            followups.push([temp, prop.value, prop.defaultValue]);
          } else {
            builder.recordError(
              new CompilerErrorDetail(
                ErrorCategory.Todo,
                /* reason */ "(BuildHIR::lowerAssignment) Handle non-identifier rest element in ObjectPattern",
                /* description */ null,
                propLoc,
                /* suggestions */ null,
              ),
            );
          }
          continue;
        }
        if ((prop.flags & (1 << AstProperty.IsComputed)) !== 0) {
          builder.recordError(
            new CompilerErrorDetail(
              ErrorCategory.Todo,
              /* reason */ "(BuildHIR::lowerAssignment) Handle computed properties in ObjectPattern",
              /* description */ null,
              convertLoc(prop.key.loc),
              /* suggestions */ null,
            ),
          );
          continue;
        }
        const k = lowerObjectPropertyKey(builder, prop.key, false);
        if (k === null) continue;
        const data = prop.value.data;
        if (
          data.kind === BKind.BIdentifier &&
          prop.defaultValue === null &&
          (assignmentStyle === AssignmentStyle.Assignment ||
            !builder.isContextIdentifier(storeRefAsPtr<Pinned<Identifier>>(data.value)!.ref))
        ) {
          const lowerIdentifier = lowerIdentifierForAssignment(
            builder,
            propLoc,
            propLoc,
            kind,
            storeRefAsPtr<Pinned<Identifier>>(data.value)!.ref,
          );
          if (lowerIdentifier !== null && lowerIdentifier.kind === IdentifierForAssignmentKind.Place) {
            const place = lowerIdentifier.value;
            properties.push({
              kind: ObjectPropertyOrSpreadKind.Property,
              value: new ObjectProperty(k, ObjectPropertyType.Property, place.moved()),
            });
          } else if (lowerIdentifier !== null && lowerIdentifier.kind === IdentifierForAssignmentKind.Global) {
            builder.recordError(
              new CompilerErrorDetail(
                ErrorCategory.Todo,
                /* reason */ "Expected reassignment of globals to enable forceTemporaries",
                /* description */ null,
                propLoc,
                /* suggestions */ null,
              ),
            );
          } else {
            continue;
          }
        } else {
          // Nested pattern, default value, or context variable: use temporary + followup
          const temp = pinned(buildTemporaryPlace(builder, propLoc));
          promoteTemporary(builder, temp.identifier);
          properties.push({
            kind: ObjectPropertyOrSpreadKind.Property,
            value: new ObjectProperty(k, ObjectPropertyType.Property, temp.clone()),
          });
          followups.push([temp, prop.value, prop.defaultValue]);
        }
      }
      const temporary = pinned(
        lowerValueToTemporary(builder, {
          kind: InstructionValueKind.Destructure,
          lvalue: new LValuePattern(
            { kind: PatternKind.Object, value: new ObjectPattern(properties.moved(), convertLoc(target.loc)) },
            kind,
          ),
          value,
          loc,
        }),
      );
      const places = followups.all();
      for (const [place, path, default_] of places) {
        const followupLoc = convertLoc(builder.withDefault(path.loc)) ?? loc;
        const resolved = default_ !== null ? pinned(lowerDefaultValue(builder, followupLoc, place, default_)) : place;
        lowerAssignmentBinding(builder, followupLoc, kind, path, resolved, assignmentStyle);
      }
      return temporary;
    }
    case BKind.BMissing:
      // Error already recorded
      return null;
  }
}

/**
 * Port of upstream `PatternLike::AssignmentPattern` arm: emit
 * `value === undefined ? default : value` as a Ternary terminal and return
 * the temporary holding the resolved value.
 */
function lowerDefaultValue(builder: Pinned<HirBuilder>, patLoc: SourceLocation | null, value: Pinned<Place>, default_: Expr): Place {
  const temp = pinned(buildTemporaryPlace(builder, patLoc));
  const testBlock = pinned(builder.reserve(BlockKind.Value));
  const continuationBlock = pinned(builder.reserve(builder.current.kind));
  const continuationId = continuationBlock.id;
  // Consequent: use default value
  let consequent: BlockId | ThrownCompilerDiagnostic;
  try {
    consequent = builder.tryEnter(BlockKind.Value, (builder2, given) => {
      let place: Pinned<Place>;
      try {
        place = lowerReorderableExpression(builder2, default_);
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      let place2: Pinned<Place>;
      try {
        place2 = lowerValueToTemporary(builder2, {
          kind: InstructionValueKind.StoreLocal,
          lvalue: new LValue(temp.clone(), InstructionKind.Const),
          value: place,
          typeAnnotation: null,
          loc: patLoc,
        });
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      return { kind: TerminalKind.Goto, block: continuationId, variant: GotoVariant.Break, id: 0, loc: patLoc };
    });
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    consequent = e;
  }
  // Alternate: use the original value
  let alternate: BlockId | ThrownCompilerDiagnostic;
  try {
    alternate = builder.tryEnter(BlockKind.Value, (builder2, given) => {
      let place: Pinned<Place>;
      try {
        place = lowerValueToTemporary(builder2, {
          kind: InstructionValueKind.StoreLocal,
          lvalue: new LValue(temp.clone(), InstructionKind.Const),
          value: pinned(value.clone()),
          typeAnnotation: null,
          loc: patLoc,
        });
      } catch (e) {
        if (!(e instanceof ThrownCompilerError)) throw e;
        throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
      }
      return { kind: TerminalKind.Goto, block: continuationId, variant: GotoVariant.Break, id: 0, loc: patLoc };
    });
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    alternate = e;
  }
  // Ternary terminal
  builder.terminateWithContinuation(
    { kind: TerminalKind.Ternary, test: testBlock.id, fallthrough: continuationId, id: 0, loc: patLoc },
    testBlock,
  );
  // In test block: check if value === undefined
  const undef = pinned(
    lowerValueToTemporary(builder, { kind: InstructionValueKind.Primitive, value: { kind: PrimitiveValueKind.Undefined }, loc: patLoc }),
  );
  const test = pinned(
    lowerValueToTemporary(builder, {
      kind: InstructionValueKind.BinaryExpression,
      operator: BinaryOperator.StrictEqual,
      left: value,
      right: undef,
      loc: patLoc,
    }),
  );
  let blockId: BlockId;
  try {
    if (consequent instanceof ThrownCompilerDiagnostic) throw consequent;
    blockId = consequent;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  let blockId3: BlockId;
  try {
    if (alternate instanceof ThrownCompilerDiagnostic) throw alternate;
    blockId3 = alternate;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  builder.terminateWithContinuation(
    { kind: TerminalKind.Branch, test, consequent: blockId, alternate: blockId3, fallthrough: continuationId, id: 0, loc: patLoc },
    continuationBlock,
  );
  return temp.moved();
}

// From src/react_compiler/lowering/build_hir/stmt.rs:
// Port of build_hir.rs lines 2304–4256 — see mod.rs.
