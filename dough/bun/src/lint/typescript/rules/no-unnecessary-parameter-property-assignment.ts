"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isSame, startsWithText } from "../../../../rust/bytes.ts";
import { type Aim, oneOf } from "../../../../rust/pointers.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { sortSliceByKey } from "../../../collections/index-sort.ts";
import { u32AndReverseU32CmpOrd2, u32Cmp } from "../../../common/answers.ts";
import { type Class, Func, type Member, OfDeclClass, Param } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import { type Name, OfNameName } from "../../ast/name.ts";
import { nodeAsExpr, nodeSpan } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { collectSortedByKey } from "../../index.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  type Scope,
  newDeclaration,
  nodeScope,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { IdMap } from "../../types/id-set.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { asFunction_AstNodeNode, getStaticStringValue } from "../../utils/ast-utils.ts";
import { estreeTypeName, isAssignmentTarget, isExpressionStatement } from "../../utils/estree-compat.ts";
import { type Cow, CowKind, OfCowU8s, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { EntryKind, HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, ExprTag, FnKind, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Disallow unnecessary assignment of constructor property parameter. */
export class NoUnnecessaryParameterPropertyAssignment implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unnecessary-parameter-property-assignment", Kind.Suggestion).reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign]).finish();
  }

  /** Records whether `e` is a `this.x = x`. Without one there's nothing to report. */
  lookForCopy(e: Expr, cx: Pinned<Cx<NoUnnecessaryParameterPropertyAssignment, State>>): void {
    if (!cx.state.hasCopy) {
      const assign = e.asAssign();
      if (assign !== null) {
        const target = assign[1];
        const identifier = getIdentifier(assign[2]);
        if (identifier !== null) {
          const rightName = identifier[1];
          const cow = getPropertyName(target);
          if (cow !== null && isSame(rightName.bytes(), cowDeref_U8s(cow))) {
            const file = cx.base.file;
            if (cx.state.parameterProperties === null) {
              const end = file.hir.fns.length;
              const set = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
              for (let i = 0; i < end; i++) {
                const fromRaw = Func.fromRaw(file, i >>> 0);
                if (!fromRaw.isInTree()) continue;
                if (fromRaw.kind() !== FnKind.Constructor) continue;
                for (const param of fromRaw.params().each(Param)) {
                  if (!param.isParameterProperty()) continue;
                  const value = param.pat().asIdent();
                  if (value === null) continue;
                  set.insert(value);
                }
              }
              cx.state = cx.state.withParameterProperties(set);
            }
            const parameterProperties = cx.state.parameterProperties!;
            const next = parameterProperties.has(rightName);
            cx.state = cx.state.withHasCopy(next);
          }
        }
      }
    }
  }

  static new(given: Lasting<Json[]>): NoUnnecessaryParameterPropertyAssignment {
    return new NoUnnecessaryParameterPropertyAssignment();
  }

  start(file: File): State | null {
    "use inline";
    return file.hasClasses() && file.hasExprs([ExprTag.Assign]) ? State.default() : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoUnnecessaryParameterPropertyAssignment, State>>): void {
    this.lookForCopy(e, cx);
  }

  finish(cx: Pinned<Cx<NoUnnecessaryParameterPropertyAssignment, State>>): void {
    if (!cx.state.hasCopy) return;
    // Assignments to a variable or to a property of `this`.
    const all = cx.base.file.exprsOf(ExprTag.Assign);
    const assignments = pinned(new Vec<Expr>());
    for (const item of all) {
      const expr = groupedExpr(cx.base.file, item);
      const assign = expr.asAssign();
      if (!(assign !== null && (assign[1].tag() === ExprTag.Ident || isThisMemberExpression(assign[1])) && !isAssignmentTarget(expr)))
        continue;
      assignments.push(expr);
    }
    sortSliceByKey(assignments.all(), (it: Expr): [u32, u32] => [it.spannedSpan().start, it.spannedSpan().end], u32AndReverseU32CmpOrd2);
    const infos = pinned(HashMap.default2_2<Class, Pinned<ReportInfo>, typeof OfDeclClass>(OfDeclClass));
    const memo = pinned(Memo.default());
    for (const e of assignments.all()) {
      const class_ = enclosingClassBody(e, memo);
      if (class_ === null) continue;
      const info = infos.getOrInsertWith(class_, () => ReportInfo.default());
      const function_ = getUpperFunction(e, memo);
      const call = function_ !== null ? arrowIifeCall(function_) : null;
      const constructor_ = call !== null ? getUpperFunction(call, memo) : function_;
      if (constructor_ !== null && isConstructorFunctionExpression(constructor_)) checkInConstructor(e, constructor_, info, memo);
      const assign = e.asAssign();
      if (assign !== null) {
        const target = assign[1];
        const name = getPropertyName(target);
        if (name !== null && isInFieldInitializer(e, function_, memo)) info.assignedBeforeConstructor.insert(name);
      }
    }
    const list = pinned(
      collectSortedByKey<
        u32,
        Pinned<HashMap<Class, Pinned<ReportInfo>, typeof OfDeclClass, Records<ReportInfo>>>,
        Class,
        Pinned<ReportInfo>,
        ReportInfo,
        Records<ReportInfo>
      >(infos, it => it[0].spannedSpan().start, u32Cmp),
    );
    const classs = list.all();
    for (const [, info] of classs) {
      const cows = info.unnecessaryAssignments.all();
      for (const [name, e] of cows) {
        const state = fxBuildHasherBuildHasher();
        const all = cowDeref_U8s(name);
        state.writeUsize(all.length);
        state.write(all);
        if (
          info.assignedBeforeConstructor.places.find(state.finish(), i =>
            isSame(cowDeref_U8s(info.assignedBeforeConstructor.all.room[i]), cowDeref_U8s(name)),
          ) === null
        ) {
          const report = pinned(cx.report(e, UNNECESSARY_ASSIGN));
          let reportLives = true;
          try {
            // oxlint suggests removing the statement, if the assignment is one.
            if (cx.base.file.language.isOxlint && !e.isParenthesized()) {
              const parent = e.parent();
              if (parent.kind === NodeKind.Stmt) {
                const statement = parent.value;
                if (isExpressionStatement(statement)) {
                  reportLives = false;
                  report.fix(fixer => pinned(fixerRemove(fixer, statement))).drop();
                }
              }
            }
          } finally {
            if (reportLives) report.drop();
          }
        }
      }
    }
  }
}

const UNNECESSARY_ASSIGN: Message = Message.new(
  "unnecessaryAssign",
  "This assignment is unnecessary since it is already assigned by a parameter property.",
);

/** What's been collected about a class body. */
class ReportInfo implements Value {
  constructor(
    readonly assignedBeforeConstructor: Inline<Pinned<HashSet<Cow<Bytes, Pinned<Buf>>, typeof OfCowU8s>>>,
    readonly assignedBeforeUnnecessary: Inline<Pinned<HashSet<Cow<Bytes, Pinned<Buf>>, typeof OfCowU8s>>>,
    readonly unnecessaryAssignments: Inline<Pinned<Vec<[Cow<Bytes, Pinned<Buf>>, Expr]>>>,
  ) {}

  moved(): ReportInfo {
    return new ReportInfo(
      this.assignedBeforeConstructor.moved(),
      this.assignedBeforeUnnecessary.moved(),
      this.unnecessaryAssignments.moved(),
    );
  }

  become(this: Pinned<ReportInfo>, other: ReportInfo): void {
    this.assignedBeforeConstructor.become(other.assignedBeforeConstructor);
    this.assignedBeforeUnnecessary.become(other.assignedBeforeUnnecessary);
    this.unnecessaryAssignments.become(other.unnecessaryAssignments);
  }

  static default(): ReportInfo {
    "use inline";
    return new ReportInfo(HashSet.default2(OfCowU8s), HashSet.default2(OfCowU8s), new Vec<[Cow<Bytes, Pinned<Buf>>, Expr]>());
  }
}

/** Lookups that are needed for every assignment, cached. */
class Memo implements Value {
  constructor(
    /** For each name a scope refers to: true if the first reference is to a parameter. */
    readonly fromParameter: Inline<Pinned<IdMap<Scope, Pinned<HashMap<Name, boolean, typeof OfNameName>>>>>,
    /** The names of a constructor's parameter properties. */
    readonly parameterProperties: Inline<Pinned<IdMap<Func, Pinned<HashSet<Name, typeof OfNameName>>>>>,
    /** Memoized ancestor lookups: the property definition, the function, and the class whose body contains a node. */
    readonly propertyDefinitions: Inline<Pinned<AncestorMemo<Member>>>,
    readonly functions: Inline<Pinned<AncestorMemo<Func>>>,
    readonly classBodies: Inline<Pinned<AncestorMemo<Class>>>,
  ) {}

  static default(): Memo {
    "use inline";
    return new Memo(
      /* fromParameter */ IdMap.default(() =>
        HashMap.default2<u32, Pinned<HashMap<Name, boolean, typeof OfNameName>>, typeof ManualsOfU32>(ManualsOfU32),
      ),
      /* parameterProperties */ IdMap.default(() =>
        HashMap.default2<u32, Pinned<HashSet<Name, typeof OfNameName>>, typeof ManualsOfU32>(ManualsOfU32),
      ),
      /* propertyDefinitions */ AncestorMemo.default(),
      /* functions */ AncestorMemo.default(),
      /* classBodies */ AncestorMemo.default(),
    );
  }

  isReferenceFromParameter(this: Pinned<Memo>, identifier: Expr, name: Name): boolean {
    // oxlint checks what the identifier itself refers to.
    if (identifier.file.language.isOxlint) {
      const it = identifier.symbol();
      let declaration: Declaration | null;
      if (it !== null) {
        const file = it.file;
        const variable = it.variable();
        const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
        const file2 = it.file;
        const variable2 = it.variable();
        const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
        let found: Declaration | null = null;
        for (const decl of decls) {
          found = newDeclaration(file2, decl);
          break;
        }
        declaration = found;
      } else {
        declaration = null;
      }
      if (declaration !== null && declaration.kind === DeclarationTag.Param) return true;
      return false;
    }
    const scope = nodeScope({ kind: NodeKind.Expr, value: identifier });
    const firstReferences = this.fromParameter.getOrInsertWith(scope, () => {
      const firstReferences2 = pinned(HashMap.default2<Name, boolean, typeof OfNameName>(OfNameName));
      const all = referenceList(scope.file).inScopes(scope.file, scope.id, scope.id);
      const list = referenceList(scope.file).all.all();
      for (const item of all) {
        const reference = new Reference(scope.file, list[item]);
        const entry = firstReferences2.entry(reference.getName());
        let x: Aim<boolean>;
        if (entry.kind === EntryKind.Occupied) {
          const it = entry.value;
          const at = it.at;
          x = oneOf(it.rows.values.room, at);
        } else {
          const it = entry.value;
          const referenceIt = reference.symbol();
          let declaration: Declaration | null;
          if (referenceIt !== null) {
            const file = referenceIt.file;
            const variable = referenceIt.variable();
            const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
            const referenceItFile = referenceIt.file;
            const referenceItVariable = referenceIt.variable();
            const decls2: Lasting<Decl[]> =
              referenceItVariable !== null ? variables(referenceItFile).declarationsOf(referenceItVariable) : [];
            let found: Declaration | null = null;
            for (const item of decls2) {
              found = newDeclaration(referenceItFile, item);
              break;
            }
            declaration = found;
          } else {
            declaration = null;
          }
          const at = it.rows.add(it.hash, it.key, declaration !== null && declaration.kind === DeclarationTag.Param);
          x = oneOf(it.rows.values.room, at);
        }
      }
      return firstReferences2;
    });
    const eq2 = firstReferences.lookUp(name);
    return eq2 !== undefined && eq2;
  }

  hasParameterProperty(this: Pinned<Memo>, constructor_: Func, name: Name): boolean {
    const names = this.parameterProperties.getOrInsertWith(constructor_, () => {
      const iterator: Pinned<Iter<Param>> = constructor_.params().iter();
      const set = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
      for (let next: Param | null = iterator.next(Param); next !== null; next = iterator.next(Param)) {
        if (!next.isParameterProperty()) continue;
        const value = next.pat().asIdent();
        if (value === null) continue;
        set.insert(value);
      }
      return set;
    });
    return names.has(name);
  }
}

function isThisMemberExpression(e: Expr): boolean {
  "use inline";
  const object2 = e.object();
  return object2 !== null && object2.tag() === ExprTag.This;
}

/** The `x` in `this.x` and `this["x"]`. Never empty. */
function getPropertyName(e: Expr): Cow<Bytes, Pinned<Buf>> | null {
  if (!isThisMemberExpression(e)) return null;
  const kind = e.kind();
  let name: Cow<Bytes, Pinned<Buf>>;
  if (kind.kind === ExprKindTag.Dot && !startsWithText(kind.name.bytes(), "#")) {
    name = { kind: CowKind.Borrowed, value: kind.name.bytes() };
  } else if (kind.kind === ExprKindTag.Index) {
    const staticStringValue = getStaticStringValue(kind.index);
    if (staticStringValue === null) return null;
    name = staticStringValue;
  } else {
    return null;
  }
  return cowDeref_U8s(name).length !== 0 ? name : null;
}

function findParentPropertyDefinition(e: Expr, memo: Pinned<Memo>): Member | null {
  return memo.propertyDefinitions.find({ kind: NodeKind.Expr, value: e }, (given: Node, it: Node): Member | null => {
    if (it.kind === NodeKind.Member) {
      const member = it.value;
      if (estreeTypeName(it) === "PropertyDefinition") return member;
    }
    return null;
  });
}

/** ESLint's `getUpperFunction`, for a node that isn't a function. */
function getUpperFunction(e: Expr, memo: Pinned<Memo>): Func | null {
  "use inline";
  return memo.functions.find({ kind: NodeKind.Expr, value: e }, (given: Node, it: Node): Func | null => asFunction_AstNodeNode(it));
}

function isConstructorFunctionExpression(func: Func): boolean {
  if (func.kind() !== FnKind.Constructor) return false;
  const owner = func.owner();
  return owner.kind === NodeKind.Member && owner.value.isConstructor();
}

function getIdentifier(e: Expr): [Expr, Name] | null {
  // oxlint's `getInnerExpression` looks through all TypeScript-only wrappers.
  const isOxlint = e.file.language.isOxlint;
  for (;;) {
    const kind = e.kind();
    let expr: Expr;
    switch (kind.kind) {
      case ExprKindTag.Ident: {
        const name = kind.value;
        return [e, name];
      }
      case ExprKindTag.As: {
        const expr2 = kind.expr;
        if (isOxlint || !e.isAngleBracketAssertion()) {
          expr = expr2;
          break;
        }
        return null;
      }
      case ExprKindTag.AsConst: {
        const expr2 = kind.value;
        if (isOxlint || !e.isAngleBracketAssertion()) {
          expr = expr2;
          break;
        }
        return null;
      }
      case ExprKindTag.Satisfies: {
        const expr2 = kind.expr;
        if (isOxlint) {
          expr = expr2;
          break;
        }
        return null;
      }
      case ExprKindTag.NonNull:
        expr = kind.value;
        break;
      default:
        return null;
    }
    e = expr;
  }
}

/** `isArrowIIFE`: returns the call whose callee is the arrow function `func`. */
function arrowIifeCall(func: Func): Expr | null {
  "use inline";
  if (!func.isArrow()) return null;
  return iifeCall(func);
}

function iifeCall(func: Func): Expr | null {
  const expr = nodeAsExpr(func.owner());
  if (expr === null) return null;
  const expr2 = nodeAsExpr(expr.parent());
  return expr2 !== null && expr2.tag() === ExprTag.Call ? expr2 : null;
}

/** Returns the innermost class whose body contains `e`. */
function enclosingClassBody(e: Expr, memo: Pinned<Memo>): Class | null {
  return memo.classBodies.find({ kind: NodeKind.Expr, value: e }, (child: Node, it: Node): Class | null => {
    if (it.kind === NodeKind.Class) {
      const class_ = it.value;
      if (class_.bodySpan().contains(nodeSpan(child))) return class_;
    }
    return null;
  });
}

/** True if oxc records a write for the name `e`. It looks through `as`, `satisfies` and `!`, but not `<T>`. */
function isWrittenForOxc(e: Expr): boolean {
  for (;;) {
    const parent2 = e.parent();
    if (parent2.kind !== NodeKind.Expr) return isAssignmentTarget(e);
    const parent = parent2.value;
    const kind = parent.kind();
    switch (kind.kind) {
      case ExprKindTag.As:
      case ExprKindTag.AsConst:
        if (!parent.isAngleBracketAssertion()) {
          e = parent;
          continue;
        }
        break;
      case ExprKindTag.Satisfies:
      case ExprKindTag.NonNull:
        e = parent;
        continue;
      case ExprKindTag.Assign:
        return kind.target.eq2(e);
      case ExprKindTag.Unary:
        if (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) return true;
        break;
    }
    return isAssignmentTarget(e);
  }
}

/**
 * For oxlint: true if something in `constructor` writes to the variable `parameter` refers to before `before`. The
 * write can be in an immediately invoked arrow function.
 */
function isWrittenBefore(parameter: Expr, before: u32, constructor_: Func, memo: Pinned<Memo>): boolean {
  const symbol = parameter.symbol();
  if (symbol === null) return false;
  const all = referenceList(symbol.file).ofVariable(symbol.index);
  const list = referenceList(symbol.file).all.all();
  let found: boolean = false;
  for (const item of all) {
    const it: Expr | null = new Reference(symbol.file, list[item]).expr();
    if (it === null) continue;
    if (!(it.span().start >= before || !isWrittenForOxc(it))) {
      const function_ = getUpperFunction(it, memo);
      const call = function_ !== null ? arrowIifeCall(function_) : null;
      const function2 = call !== null ? getUpperFunction(call, memo) : function_;
      if (function2 !== null && function2.eq(constructor_)) {
        found = true;
        break;
      }
    }
  }
  return found;
}

/** Handles the assignment `e`, which is in `constructor`, possibly inside an immediately invoked arrow function. */
function checkInConstructor(e: Expr, constructor_: Func, info: Pinned<ReportInfo>, memo: Pinned<Memo>): void {
  const assign = e.asAssign();
  if (assign === null) return;
  const [op, target, value] = assign;
  // After a write to the parameter, `this.x = x` may copy a different value than the parameter property got.
  const name = target.asIdent();
  if (name !== null) {
    if (memo.isReferenceFromParameter(target, name)) info.assignedBeforeUnnecessary.insert({ kind: CowKind.Borrowed, value: name.bytes() });
    return;
  }
  const leftName = getPropertyName(target);
  if (leftName === null) return;
  if (!(op === null || (op !== null && (op === BinOp.Nullish || op === BinOp.And || op === BinOp.Or)))) {
    info.assignedBeforeUnnecessary.insert(leftName);
    return;
  }
  const identifier = getIdentifier(value);
  if (identifier === null) return;
  const [right, rightName] = identifier;
  if (!isSame(rightName.bytes(), cowDeref_U8s(leftName)) || !memo.isReferenceFromParameter(right, rightName)) return;
  if (memo.hasParameterProperty(constructor_, rightName)) {
    const state = fxBuildHasherBuildHasher();
    const all = cowDeref_U8s(leftName);
    state.writeUsize(all.length);
    state.write(all);
    if (
      info.assignedBeforeUnnecessary.places.find(state.finish(), i =>
        isSame(cowDeref_U8s(info.assignedBeforeUnnecessary.all.room[i]), cowDeref_U8s(leftName)),
      ) === null &&
      !(e.file.language.isOxlint && isWrittenBefore(right, e.span().start, constructor_, memo))
    ) {
      info.unnecessaryAssignments.push([leftName, e]);
    }
  }
}

/** True if the assignment `e`, whose innermost function is `function`, runs while a field is initialized. */
function isInFieldInitializer(e: Expr, function_: Func | null, memo: Pinned<Memo>): boolean {
  const field = findParentPropertyDefinition(e, memo);
  if (field === null) return false;
  if (function_ === null) return true;
  if (function_ !== null && (function_.isArrow() || function_.file.language.isOxlint)) {
    // For oxlint it can also be a function expression.
    const call = iifeCall(function_);
    return call !== null && field.init()?.eq2(call) === true && !call.isChainRoot();
  }
  return false;
}

export class State implements Value {
  constructor(
    /** True if there's a `this.x = x` for an `x` that's a parameter property. */
    readonly hasCopy: boolean,
    /** The names of all parameter properties. Collected at the first `this.x = x`. */
    readonly parameterProperties: Pinned<HashSet<Name, typeof OfNameName>> | null,
  ) {}

  withParameterProperties(value: Pinned<HashSet<Name, typeof OfNameName>> | null): State {
    "use inline";
    return new State(this.hasCopy, value);
  }

  withHasCopy(value: boolean): State {
    "use inline";
    return new State(value, this.parameterProperties);
  }

  static default(): State {
    return new State(false, null);
  }
}
