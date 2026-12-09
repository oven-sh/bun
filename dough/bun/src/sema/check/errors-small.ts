"use on demand";
"use among threads";
import { isText } from "../../../rust/bytes.ts";
import { holdsFor } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { floatOf, rawEquals } from "dough";
import { ThrownU32 } from "../../common/records.ts";
import { Held } from "../../model/held.ts";
import "../../model/rustc-hash.ts";
import { IntrinsicElements, type SemaAtom } from "../atom.ts";
import {
  type Decl,
  DeclKind,
  type Parent,
  ParentKind,
  PatParentKind,
  SYMBOL_ID_NONE,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_ENUM,
  SYM_FLAGS_FUNCTION_SCOPED_VARIABLE,
  SYM_FLAGS_INTERFACE,
  SYM_FLAGS_NAMESPACE,
  SYM_FLAGS_SET_ACCESSOR,
  SYM_FLAGS_TYPE,
  SYM_FLAGS_VARIABLE,
  type ScopeId,
  ScopeKindTag,
  type SymbolId,
  getValueOfDecl,
  isModuleExportsInsideParentheses,
  scopeIdIsSome,
  symbolIdIsNone,
  symbolIdIsSome,
  symbolIdSome,
} from "../bind/index.ts";
import { reportsNullChecks } from "./aot/compiled-file.ts";
import { earlyErrorAt } from "./aot/early-errors/sink.ts";
import { declaredType, sigOfFn, sigThisParameter, typeFromNode } from "./decl.ts";
import { enclosingScopeOfExpr } from "./enclosing-declaration.ts";
import { spanOfParenthesizedExpr, startInsideParentheses } from "./errors.ts";
import { moduleClone } from "./errors-declaration-emit.ts";
import { isCheckedNoLaterThan } from "./errors-duplicates.ts";
import { checkExpressionEx, isDefiniteAssignmentTarget, resolveIdentifier, symbolOfIdentifier, typeOfExpr } from "./expr.ts";
import type { Checker } from "./flow.ts";
import {
  type Query,
  QueryKind,
  atoms,
  checkerBound,
  checkerHir,
  data,
  intern,
  isAny,
  isDeferred,
  isObjectType,
  isPrimitive,
  isRechecking,
  isStackLow,
  stringLiteral,
} from "./index.ts";
import { couldContainTypeVariables } from "./infer.ts";
import { compose, instantiate } from "./instantiate.ts";
import { jsxIntrinsicTagName, jsxType } from "./jsx.ts";
import { typeNamesForErrorDisplay } from "./print.ts";
import { baseConstraintOrType, isAssignable } from "./relate.ts";
import {
  apparentType,
  applicableIndexInfoForName,
  flagsOfProperty,
  getPropertyOfType,
  isApplicableIndexType,
  isThislessForThisMapper,
  membersForIndexInfos,
  propRef,
  reduced,
  signatures,
  structuredMembers,
  typeWithThisArgument,
} from "./shape.ts";
import { type Arg, ArgKind, Reported, addDiagnosticOf, error, errorAt, newDiagnostic } from "./sink.ts";
import { endInsideParentheses, getErrorRangeForNode } from "./spans.ts";
import { awaitedOrNone, thenableValue, typeOfPat, typeOfSymbol } from "./symbols.ts";
import { mapType } from "./unions.ts";
import {
  BinOp,
  type EnumId,
  type EnumMemberId,
  type ExprId,
  ExprKindTag,
  FLAGS_CONST,
  type FnId,
  FnKind,
  type MemberId,
  type PatId,
  PatKindTag,
  type PropId,
  PropKeyKind,
  type StmtId,
  StmtKindTag,
  type TypeNodeId,
  TypeNodeKindTag,
  VarKind,
  enumMemberIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  fileInIsInWith,
  fnIdSome,
  isParenthesized,
  stmtIdIsSome,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import {
  Kind,
  NODE_NONE,
  type Node,
  NodeDataKind,
  Part,
  enumIdToNode,
  enumMemberIdToNode,
  exprIdToNode,
  fnIdToNode,
  kindIsFunctionLike,
  nodeIsNone,
  nodeIsSome,
  nodeToNode,
  parentToNode,
  patIdToNode,
  propIdToNode,
  stmtIdToNode,
  typeNodeIdToNode,
} from "../node.ts";
import type { FileId, Sym } from "../program.ts";
import {
  EnumValueKind,
  MAPPER_ID_IDENTITY,
  type MapperId,
  OriginKind,
  type PropSource,
  PropSourceKind,
  type SigId,
  TYPE_ID_BIGINT,
  TYPE_ID_BOOLEAN,
  TYPE_ID_NULL,
  TYPE_ID_NUMBER,
  TYPE_ID_OBJECT,
  TYPE_ID_STRING,
  TYPE_ID_SYMBOL,
  TYPE_ID_UNDEFINED,
  TYPE_ID_VOID,
  TypeDataKind,
  type TypeId,
  equalsPropSource,
} from "../types.ts";
import { listDeref, listIntoIter } from "../util.ts";

export function equalsSymbolAtLocation(symbolAtLocation: SymbolAtLocation, symbolAtLocation2: SymbolAtLocation): boolean {
  switch (symbolAtLocation.kind) {
    case SymbolAtLocationKind.Symbol:
      return symbolAtLocation2.kind === SymbolAtLocationKind.Symbol && symbolAtLocation.value.equals(symbolAtLocation2.value);
    case SymbolAtLocationKind.Instantiated:
      return (
        symbolAtLocation2.kind === SymbolAtLocationKind.Instantiated &&
        symbolAtLocation.first.equals(symbolAtLocation2.first) &&
        symbolAtLocation.second === symbolAtLocation2.second
      );
    case SymbolAtLocationKind.Property:
      return (
        symbolAtLocation2.kind === SymbolAtLocationKind.Property &&
        equalsPropSource(symbolAtLocation.first, symbolAtLocation2.first) &&
        symbolAtLocation.second === symbolAtLocation2.second
      );
    case SymbolAtLocationKind.Index:
      return (
        symbolAtLocation2.kind === SymbolAtLocationKind.Index &&
        symbolAtLocation.first === symbolAtLocation2.first &&
        symbolAtLocation.second[0] === symbolAtLocation2.second[0] &&
        symbolAtLocation.second[1] === symbolAtLocation2.second[1]
      );
    case SymbolAtLocationKind.IndexOfSeveral:
      return symbolAtLocation2.kind === SymbolAtLocationKind.IndexOfSeveral;
    case SymbolAtLocationKind.ThisParameter:
      return (
        symbolAtLocation2.kind === SymbolAtLocationKind.ThisParameter &&
        symbolAtLocation.first === symbolAtLocation2.first &&
        symbolAtLocation.second === symbolAtLocation2.second
      );
    case SymbolAtLocationKind.Anonymous:
      return (
        symbolAtLocation2.kind === SymbolAtLocationKind.Anonymous &&
        symbolAtLocation.first === symbolAtLocation2.first &&
        symbolAtLocation.second === symbolAtLocation2.second
      );
  }
}

/** The result of `getSymbolAtLocation`. */
export const enum SymbolAtLocationKind {
  /** `getMergedSymbol` of a binder symbol. */
  Symbol,
  /** The symbol `instantiateSymbol` created from that member for that type's table. */
  Instantiated,
  /** A property without a binder symbol. All properties of a mapped type share one source. */
  Property,
  /** `IndexInfo.indexSymbol` of that type's index signature. */
  Index,
  /** `findApplicableIndexInfo` creates a new `IndexInfo` every time several apply, so this one never equals another. */
  IndexOfSeveral,
  /** `signature.thisParameter` of that function. */
  ThisParameter,
  /** `__object`, `__type`, `__function`: the symbol that only that node declares. */
  Anonymous,
}
export type SymbolAtLocation =
  | { readonly kind: SymbolAtLocationKind.Symbol; readonly value: Sym }
  | { readonly kind: SymbolAtLocationKind.Instantiated; readonly first: Sym; readonly second: TypeId }
  | { readonly kind: SymbolAtLocationKind.Property; readonly first: PropSource; readonly second: SemaAtom }
  | { readonly kind: SymbolAtLocationKind.Index; readonly first: TypeId; readonly second: [FileId, MemberId] }
  | { readonly kind: SymbolAtLocationKind.IndexOfSeveral }
  | { readonly kind: SymbolAtLocationKind.ThisParameter; readonly first: FileId; readonly second: FnId }
  | { readonly kind: SymbolAtLocationKind.Anonymous; readonly first: FileId; readonly second: Node };

/** The symbol, if the binder or the file merge created it. */
export function symbolAtLocationAsBinderSymbol(self: SymbolAtLocation): Sym | null {
  "use inline";
  if (self.kind === SymbolAtLocationKind.Symbol) return self.value;
  return null;
}

/** `a == b` */
function isSameSymbol(a: SymbolAtLocation | null, b: SymbolAtLocation | null): boolean {
  "use inline";
  return (
    (a === null || b === null ? a === null && b === null : equalsSymbolAtLocation(a, b)) &&
    !(a !== null && a.kind === SymbolAtLocationKind.IndexOfSeveral)
  );
}

/**
 * True if `checkSourceFile` doesn't visit the declaration of `pat` because it's in the body of a `with` statement. A
 * query for the type of `pat` doesn't visit it either, unlike a function around it.
 */
function isSkippedByWithStatement(self: Checker, file: FileId, pat: PatId): boolean {
  const hir = checkerHir(self, file);
  if (!fileInIsInWith(hir, hir.pats[pat].pos)) return false;
  const node = hir.node<PatId>(pat, patIdToNode);
  const with_ = hir.findAncestor(node, (n: Node): boolean => hir.withKind(n) === Kind.WithStatement);
  const container = hir.getContainingFunctionOrClassStaticBlock(node);
  return nodeIsSome(with_) && (nodeIsNone(container) || hir.start(container) < hir.start(with_));
}

/** `checkVarDeclaredNamesNotShadowed`: 2481. A `var` can't be hoisted past a `let` or a `const` of the same name. */
function checkVarsNotShadowed(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const list = bound.hoistedVars;
  const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
  for (const [pat, writtenIn] of all) {
    const kind = hir.pats[pat].kind;
    if (kind.kind !== PatKindTag.Ident) continue;
    const name = kind.value;
    if (isSkippedByWithStatement(self, file, pat)) continue;
    const own = bound.patSymbol[pat];
    let scope: ScopeId = writtenIn;
    // `namesShareScope`: in the body of a function, a module or a file.
    for (;;) {
      let some: boolean = scopeIdIsSome(scope);
      if (some) {
        const kind = bound.scopes[scope].kind;
        if (kind.kind === ScopeKindTag.Block || kind.kind === ScopeKindTag.With) {
          some = true;
        } else if (kind.kind === ScopeKindTag.Fn) {
          const f = kind.value;
          // A `ClassStaticBlockDeclaration` isn't function-like.
          some = hir.fns[f].kind === FnKind.StaticBlock;
        } else {
          some = false;
        }
      }
      if (!some) break;
      const lookup = bound.lookup(bound.scopes[scope].locals, name);
      const found = lookup !== null && (bound.symbol(lookup).flags & SYM_FLAGS_VARIABLE) !== 0 ? lookup : null;
      if (found !== null) {
        let isLexical = found !== own;
        if (isLexical) {
          const decls = bound.symbol(found).decls;
          let holds: boolean = false;
          for (const decl of decls) {
            let holds2: boolean;
            block: {
              if (decl.kind !== DeclKind.Var) {
                holds2 = false;
                break block;
              }
              let root: PatId = decl.value;
              for (;;) {
                const x = bound.patParent[root];
                if (x.kind === PatParentKind.Prop || x.kind === PatParentKind.Elem) {
                  root = x.first;
                } else {
                  if (x.kind === PatParentKind.Var) {
                    const d = x.value;
                    // A `catch` binding doesn't count.
                    const stmt = bound.varStmt[d];
                    holds2 = hir.varDecls[d].kind !== VarKind.Var && stmtIdIsSome(stmt) && hir.stmts[stmt].kind.kind === StmtKindTag.Var;
                    break block;
                  }
                  holds2 = false;
                  break block;
                }
              }
            }
            if (holds2) {
              holds = true;
              break;
            }
          }
          isLexical = holds;
        }
        if (isLexical) {
          const name2: Arg = { kind: ArgKind.Atom, value: name };
          earlyErrorAt(self, [file, hir.pats[pat].pos, 0], 2481, [name2, name2]);
        }
        break;
      }
      scope = bound.scopes[scope].parent;
    }
  }
}

export function checkMisc(self: Checker, file: FileId): void {
  checkVarsNotShadowed(self, file);
}

/** `checkTestingKnownTruthyCallableOrAwaitableOrEnumMemberType`: 2774 2801 2845 */
export function checkTestingKnownTruthyCallableOrAwaitableOrEnumMemberType(
  self: Checker,
  file: FileId,
  condExpr: ExprId,
  body: Parent,
): void {
  if (reportsNullChecks(self, file)) {
    const body2 =
      body.kind === ParentKind.Expr ? checkerHir(self, file).child(body.value) : checkerHir(self, file).node<Parent>(body, parentToNode);
    checkKnownTruthyTypes(self, file, condExpr, condExpr, body2);
  }
}

/** From `checkBinaryLikeExpression`, for `e`, which is `left && ..`, `left || ..` or `left ?? ..`. */
export function checkTestingKnownTruthyLeftOperand(self: Checker, file: FileId, e: ExprId, isAnd: boolean, left: ExprId): void {
  if (!reportsNullChecks(self, file)) return;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // Walks up out of the chain it's part of. FOR SPEED, as in `parentOfWholeExpression`: a
  // long walk notes where it ends for every `LONG`th node it passes. Without this, the n
  // operands of a chain take n * n steps.
  let parent = bound.parentOfExpr(e);
  let steps: u32 = 0;
  const passed = pinned(new Vec<u32>(64));
  for (;;) {
    if (parent.kind !== ParentKind.Expr) break;
    const p = parent.value;
    const kind = hir.exprs[p].kind;
    if (!(kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish))) break;
    steps = (steps + 1) >>> 0;
    if (steps >= CHECK_TESTING_KNOWN_TRUTHY_LEFT_OPERAND_LONG) {
      const known = self.flowMemo.parentsOfLogicalChains;
      const above = known.lookUp([file, p]);
      if (above !== undefined) {
        parent = above;
        break;
      }
      if (steps % CHECK_TESTING_KNOWN_TRUTHY_LEFT_OPERAND_LONG === 0) passed.push(p);
    }
    parent = bound.parentOfExpr(p);
  }
  for (const below of passed.all()) self.flowMemo.parentsOfLogicalChains.insert([file, below], parent);
  let body: Node | null;
  if (parent.kind === ParentKind.Stmt && stmtIdIsSome(parent.value)) {
    const s = parent.value;
    const kind = hir.stmts[s].kind;
    if (kind.kind === StmtKindTag.If) {
      const yes = kind.yes;
      body = hir.node<StmtId>(yes, stmtIdToNode);
    } else {
      body = null;
    }
  } else {
    body = null;
  }
  if (isAnd || body !== null) {
    const body2 = body ?? NODE_NONE;
    // Each `||` and `??` of a chain in the condition of an `if` comes here with what stands to its left.
    if (!isAnd && self.files.codeGraph.isCompileBuild) {
      checkKnownTruthyTypesOfChain(self, file, left, body2);
      return;
    }
    checkKnownTruthyTypes(self, file, left, left, body2);
  }
}

const CHECK_TESTING_KNOWN_TRUTHY_LEFT_OPERAND_LONG: u32 = 32;

/**
 * FOR SPEED, in a build, where nobody holds the list of mistakes against tsgo's: `checkKnownTruthyTypes` for the left operand of an operator of a chain
 * whose every operator comes here. What stands deeper than `LONG` operators was the left operand of one of them and was tested there. Without this, the n
 * operands of a chain take n * n tests.
 */
function checkKnownTruthyTypesOfChain(self: Checker, file: FileId, whole: ExprId, body: Node): void {
  const hir = checkerHir(self, file);
  let test: ExprId = whole;
  let passed: u32 = 0;
  checkKnownTruthyType(self, file, test, whole, body);
  for (;;) {
    const kind = hir.exprs[test].kind;
    if (!(kind.kind === ExprKindTag.Binary && (kind.op === BinOp.Or || kind.op === BinOp.Nullish))) break;
    const left = kind.left;
    if (passed >= CHECK_KNOWN_TRUTHY_TYPES_OF_CHAIN_LONG) break;
    test = left;
    passed = (passed + 1) >>> 0;
    checkKnownTruthyType(self, file, test, whole, body);
  }
}

const CHECK_KNOWN_TRUTHY_TYPES_OF_CHAIN_LONG: u32 = 32;

/**
 * `checkTestingKnownTruthyTypes`. `whole` is the condition the check was first called with, whose type is
 * `condType`.
 */
function checkKnownTruthyTypes(self: Checker, file: FileId, test: ExprId, whole: ExprId, body: Node): void {
  const hir = checkerHir(self, file);
  let test2: ExprId = test;
  checkKnownTruthyType(self, file, test2, whole, body);
  for (;;) {
    const kind = hir.exprs[test2].kind;
    if (!(kind.kind === ExprKindTag.Binary && (kind.op === BinOp.Or || kind.op === BinOp.Nullish))) break;
    test2 = kind.left;
    checkKnownTruthyType(self, file, test2, whole, body);
  }
}

/** `checkTestingKnownTruthyType` */
function checkKnownTruthyType(self: Checker, file: FileId, test: ExprId, whole: ExprId, body: Node): void {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[test].kind;
  const location =
    kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) ? kind.right : test;
  if (isModuleExportsInsideParentheses(hir, location)) return;
  const kind2 = hir.exprs[location].kind;
  if (kind2.kind === ExprKindTag.Binary && (kind2.op === BinOp.And || kind2.op === BinOp.Or || kind2.op === BinOp.Nullish)) {
    checkKnownTruthyTypes(self, file, location, whole, body);
    return;
  }
  // Only a right operand is tested by its own type: `c.checkExpression(location)`, in `CheckModeNormal` whatever
  // mode `test` is checked under, so a comparison in it is reported with the types that a loop has collected so
  // far. Anything else uses the type of the whole condition.
  let ty: TypeId;
  if (location === test) {
    ty = typeOfExpr(self, file, whole);
  } else if (isRechecking(self)) {
    ty = checkExpressionEx(self, file, location, 0);
  } else {
    const outside = self.typeOnlyNode;
    self.typeOnlyNode = null as [u32, u32] | null;
    const ty2 = typeOfExpr(self, file, location);
    self.typeOnlyNode = outside;
    ty = ty2;
  }
  const start = startInsideParentheses(self, file, location);
  // An enum member has a constant value.
  const tyData = data(self, ty);
  const exprKind = fileInCheckedKind(hir, location);
  if (tyData.it.kind === TypeDataKind.EnumLit && exprKind.kind === ExprKindTag.Dot) {
    const value = tyData.it.value;
    if (isResolvedToAnEnum(self, file, exprKind.obj)) {
      // `evaluator.IsTruthy`
      let isTruthy: boolean;
      if (value.kind === EnumValueKind.String) {
        const text = value.value;
        isTruthy = atoms(self).bytes(text).length !== 0;
      } else {
        const bits = value.value;
        const number = floatOf(bits);
        isTruthy = number !== 0 && rawEquals(number, number);
      }
      const end = endInsideParentheses(self, file, location);
      errorAt(self, [file, start, end], 2845, [{ kind: ArgKind.Text, value: isTruthy ? "true" : "false" }]);
      return;
    }
  }
  // `isPropertyExpressionCast`
  const locationCheckedKind = fileInCheckedKind(hir, location);
  let holds: boolean = false;
  if (locationCheckedKind.kind === ExprKindTag.Dot) {
    const obj = locationCheckedKind.obj;
    const kind = hir.exprs[obj].kind;
    if (kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.AsConst) holds = true;
  }
  if (holds || !self.canBeTruthy(ty)) return;
  // `getAwaitedTypeOfPromise(t) != nil`
  const promised = thenableValue(self, ty);
  const isPromise = (promised !== null ? awaitedOrNone(self, promised) : null) !== null;
  if (listDeref<SigId>(signatures(self, ty, false)).length === 0 && !isPromise) return;
  const condExpr = hir.node<ExprId>(test, exprIdToNode);
  const locationNode = hir.node<ExprId>(location, exprIdToNode);
  const withKind = hir.withKind(locationNode);
  const testedNode =
    withKind === Kind.Identifier ? locationNode : withKind === Kind.PropertyAccessExpression ? hir.withName(locationNode) : NODE_NONE;
  const testedSymbol = getSymbolAtLocation(self, file, testedNode);
  if (testedSymbol === null && !isPromise) return;
  const chain = hir.parent(condExpr);
  const target: [Node, Node] | null = [condExpr, testedNode];
  const isUsed =
    testedSymbol !== null &&
    (isSymbolUsedInBinaryExpressionChain(self, file, chain, testedSymbol) ||
      (nodeIsSome(body) && isSymbolUsedBelow(self, file, body, testedSymbol, target)));
  if (!isUsed) {
    const at = endInsideParentheses(self, file, location);
    if (isPromise) {
      // `getTypeNameForErrorDisplay`: two types that print identically are both printed with qualified names.
      const name = typeNamesForErrorDisplay(self, ty, ty)[0];
      // `errorAndMaybeSuggestAwait`
      errorAt(self, [file, start, at], 2801, [{ kind: ArgKind.Bytes, value: name.bytes() }]).addRelatedInfo(
        Reported.bare([file, start, at], 2773),
      );
      return;
    }
    errorAt(self, [file, start, at], 2774, []);
  }
}

/**
 * `getResolvedSymbolOrNil(e).Flags&SymbolFlagsEnum`: true if the name `e`, or the name after its dot, resolved to
 * an enum. An imported name resolves to the import alias, not to the enum.
 */
function isResolvedToAnEnum(self: Checker, file: FileId, e: ExprId): boolean {
  if (isParenthesized(checkerHir(self, file), e)) return false;
  const kind = fileInCheckedKind(checkerHir(self, file), e);
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    // `declareModuleMember`: where an exported declaration is in scope, its name resolves to a local
    // symbol, which has `SymbolFlagsExportValue` and no other flag. `exprSymbol` has its `ExportSymbol`. A
    // name found among the exports of an enclosing namespace, declared in another block of it, resolves to
    // that symbol itself.
    const bound = checkerBound(self, file);
    const recorded = bound.symbolOfExpr(e);
    if (symbolIdIsSome(recorded)) {
      let scope: ScopeId = enclosingScopeOfExpr(self, file, e);
      while (scopeIdIsSome(scope)) {
        if (bound.exportSymbolOfLocal(scope, name) === recorded) return false;
        scope = bound.scopes[scope].parent;
      }
    }
    const sym = symbolOfIdentifier(self, file, e, name);
    return sym !== null && (self.files.flags(sym) & SYM_FLAGS_ENUM) !== 0;
  }
  if (kind.kind === ExprKindTag.Dot) {
    const { obj, name } = kind;
    const of = typeOfExpr(self, file, obj);
    const of2 = apparentType(self, of);
    const ref = propRef(self, of2, name);
    if (ref === null) return false;
    const prop = ref[0];
    const source = prop.source;
    return source.kind === PropSourceKind.Symbol && (self.files.flags(source.value) & SYM_FLAGS_ENUM) !== 0;
  }
  return false;
}

/** `isSymbolUsedInBinaryExpressionChain` */
function isSymbolUsedInBinaryExpressionChain(self: Checker, file: FileId, node: Node, testedSymbol: SymbolAtLocation | null): boolean {
  const hir = checkerHir(self, file);
  for (;;) {
    const data = hir.data(node);
    if (data.kind !== NodeDataKind.Expr) break;
    const e = data.value;
    const kind = hir.exprs[e].kind;
    if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.And)) break;
    if (isSymbolUsedBelow(self, file, hir.child(kind.right), testedSymbol, null)) return true;
    node = hir.parent(node);
  }
  return false;
}

/**
 * `node.ForEachChild(visit)`. Without `target` it's the `visit` of `isSymbolUsedInBinaryExpressionChain`. With
 * `target`, which is `expr` and `testedNode`, it's the `visit` of `isSymbolUsedInConditionBody`.
 */
function isSymbolUsedBelow(
  self: Checker,
  file: FileId,
  node: Node,
  testedSymbol: SymbolAtLocation | null,
  target: [Node, Node] | null,
): boolean {
  const hir = checkerHir(self, file);
  return (
    !isStackLow(self) &&
    hir.forEachChild(node, child => {
      if (hir.withKind(child) !== Kind.Identifier) return isSymbolUsedBelow(self, file, child, testedSymbol, target);
      const childSymbol = getSymbolAtLocation(self, file, child);
      return isSameSymbol(childSymbol, testedSymbol) && (target === null || isCalledOnSameTarget(self, file, target[0], target[1], child));
    })
  );
}

/** The rest of the `visit` of `isSymbolUsedInConditionBody`, for a `childNode` that has the tested symbol. */
function isCalledOnSameTarget(self: Checker, file: FileId, expr: Node, testedNode: Node, childNode: Node): boolean {
  const hir = checkerHir(self, file);
  let testedExpression: Node = hir.parent(testedNode);
  if (
    hir.withKind(expr) === Kind.Identifier ||
    (hir.withKind(testedNode) === Kind.Identifier && hir.withKind(testedExpression) === Kind.BinaryExpression)
  )
    return true;
  let childExpression: Node = hir.parent(childNode);
  while (nodeIsSome(testedExpression) && nodeIsSome(childExpression)) {
    const withKind = hir.withKind(testedExpression);
    const withKind2 = hir.withKind(childExpression);
    if (
      (withKind === Kind.Identifier && withKind2 === Kind.Identifier) ||
      (withKind === Kind.ThisKeyword && withKind2 === Kind.ThisKeyword)
    )
      return haveSameSymbol(self, file, testedExpression, childExpression);
    if (withKind === Kind.PropertyAccessExpression && withKind2 === Kind.PropertyAccessExpression) {
      const tested = hir.withName(testedExpression);
      const child = hir.withName(childExpression);
      if (!haveSameSymbol(self, file, tested, child)) return false;
    } else if (!(withKind === Kind.CallExpression && withKind2 === Kind.CallExpression)) {
      return false;
    }
    testedExpression = hir.expression(testedExpression);
    childExpression = hir.expression(childExpression);
  }
  return false;
}

/** `getSymbolAtLocation(a) == getSymbolAtLocation(b)` */
function haveSameSymbol(self: Checker, file: FileId, a: Node, b: Node): boolean {
  const a2 = getSymbolAtLocation(self, file, a);
  return isSameSymbol(a2, getSymbolAtLocation(self, file, b));
}

/**
 * `getSymbolAtLocation` for an identifier or a `this`. Returns `null` for the name of a member, an object literal
 * property, a label or a declared type, and for the right side of a qualified name in a type reference, because no
 * tested expression has their symbols.
 */
function getSymbolAtLocation(self: Checker, file: FileId, node: Node): SymbolAtLocation | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const files = self.files;
  if (nodeIsNone(node) || fileInIsInWith(hir, hir.start(node))) return null;
  const parent = hir.parent(node);
  if (hir.isDeclarationName(node)) {
    // `getSymbolOfDeclaration(parent)`
    const data = hir.data(node);
    const withKind = hir.withKind(parent);
    let declared: SymbolId;
    if (data.kind === NodeDataKind.Pat) {
      const name = data.value;
      declared = bound.patSymbol[name];
    } else if (withKind === Kind.FunctionDeclaration || withKind === Kind.FunctionExpression) {
      declared = bound.fnSymbol[hir.functionOf(parent)];
    } else if (withKind === Kind.ClassDeclaration || withKind === Kind.ClassExpression) {
      declared = bound.classSymbol[hir.classOf(parent)];
    } else {
      declared = SYMBOL_ID_NONE;
    }
    const symbolId = symbolIdSome(declared);
    if (symbolId === null) return null;
    return { kind: SymbolAtLocationKind.Symbol, value: files.sym(file, symbolId) };
  }
  const data = hir.data(node);
  switch (data.kind) {
    case NodeDataKind.Expr: {
      const e = data.value;
      const kind = hir.exprs[e].kind;
      if (kind.kind === ExprKindTag.Ident) {
        const name = kind.value;
        // `getSymbolOfNameOrPropertyAccessExpression`
        if (hir.isJsxTagName(node)) {
          const propName = jsxIntrinsicTagName(self, file, e);
          if (propName !== null) return getIntrinsicTagSymbol(self, file, parent, propName);
        }
        const identifier = resolveIdentifier(self, file, e, name, true);
        const symbol = identifier instanceof ThrownU32 ? undefined : identifier;
        if (symbol === undefined) return null;
        if (symbol === null) return null;
        return { kind: SymbolAtLocationKind.Symbol, value: files.canonical(symbol) };
      }
      if (kind.kind === ExprKindTag.This) {
        const container = hir.getThisContainer(node, false, false);
        if (kindIsFunctionLike(hir.withKind(container))) {
          const function_ = fnIdSome(hir.functionOf(container));
          if (function_ !== null) {
            const signature = sigOfFn(self, file, function_);
            if (sigThisParameter(self, signature) !== null) {
              return { kind: SymbolAtLocationKind.ThisParameter, first: file, second: function_ };
            }
          }
        }
        const ty = typeOfExpr(self, file, e);
        return symbolOfType(self, ty);
      }
      return null;
    }
    case NodeDataKind.Part:
      if (data.first === Part.Name) {
        const named = data.second;
        const data2 = hir.data(named);
        if (data2.kind === NodeDataKind.Expr) {
          const e = data2.value;
          const kind = hir.exprs[e].kind;
          if (kind.kind === ExprKindTag.NewTarget) {
            const name = kind.value;
            if (isText(atoms(self).bytes(name), "target")) {
              // `checkNewTargetMetaProperty(parent).symbol`. The `meta` of `import.meta` has its own symbol, and
              // no other meta property has one.
              const ty = typeOfExpr(self, file, e);
              return symbolOfType(self, ty);
            }
          }
          // `IsRightSideOfQualifiedNameOrPropertyAccess`: `links.resolvedSymbol` of the access.
          return symbolAtName(self, file, e);
        }
        if (data2.kind === NodeDataKind.Type) {
          const predicate = data2.value;
          // `name.Parent.Kind == KindTypePredicate`
          const kind = hir.types[predicate].kind;
          if (kind.kind !== TypeNodeKindTag.Predicate) return null;
          const param = kind.param;
          const meaning = SYM_FLAGS_FUNCTION_SCOPED_VARIABLE;
          const scope = bound.typeScope[predicate];
          const filesSymbol = files.resolveName(file, scope, param, meaning);
          if (filesSymbol === null) return null;
          const symbol2 = files.resolveAliasAs(filesSymbol, meaning);
          if (symbol2 === null) return null;
          return { kind: SymbolAtLocationKind.Symbol, value: files.canonical(symbol2) };
        }
        return null;
      }
      if (data.first === Part.PropertyName) {
        const element = data.second;
        // `{ name: local }`: the property of the pattern's type.
        const data2 = hir.data(element);
        if (data2.kind !== NodeDataKind.PatProp) return null;
        const p = data2.value;
        const key = hir.patProps[p].key;
        const x = bound.patParent[hir.patProps[p].value];
        if (!(key.kind === PropKeyKind.Name && x.kind === PatParentKind.Prop)) return null;
        const name = key.value;
        const pattern = x.first;
        const ty = typeOfPat(self, file, pattern);
        return symbolOfProperty(self, ty, name);
      }
      break;
    case NodeDataKind.Name: {
      const name = data.value;
      if (hir.withName(parent) !== node) {
        // `isTypeReferenceIdentifier`
        let reference: Node = parent;
        while (hir.withKind(reference) === Kind.QualifiedName) reference = hir.parent(reference);
        const data = hir.data(reference);
        if (data.kind !== NodeDataKind.Type) return null;
        const ty = data.value;
        if (hir.withKind(reference) !== Kind.TypeReference) return null;
        const meaning = reference === parent ? SYM_FLAGS_TYPE : SYM_FLAGS_NAMESPACE;
        const scope = bound.typeScope[ty];
        const filesSymbol = files.resolveName(file, scope, hir.names[name].text, meaning);
        if (filesSymbol === null) return null;
        return { kind: SymbolAtLocationKind.Symbol, value: files.canonical(filesSymbol) };
      }
      break;
    }
  }
  return null;
}

/** `t.symbol` */
export function symbolOfType(self: Checker, ty: TypeId): SymbolAtLocation | null {
  const files = self.files;
  const tyData = data(self, ty);
  switch (tyData.it.kind) {
    case TypeDataKind.ThisParam: {
      const symbol = tyData.it.value;
      return { kind: SymbolAtLocationKind.Symbol, value: symbol };
    }
    case TypeDataKind.Enum:
      return { kind: SymbolAtLocationKind.Symbol, value: tyData.it.symbol };
    case TypeDataKind.Ref:
      return { kind: SymbolAtLocationKind.Symbol, value: tyData.it.target };
    case TypeDataKind.EnumLit:
      return { kind: SymbolAtLocationKind.Symbol, value: tyData.it.member };
    case TypeDataKind.TypeParam: {
      const { first: file, second: parameter } = tyData.it;
      const symbol2 = symbolIdSome(checkerBound(self, file).typeParamSymbol[parameter]);
      if (symbol2 === null) return null;
      return { kind: SymbolAtLocationKind.Symbol, value: files.sym(file, symbol2) };
    }
    case TypeDataKind.Anon: {
      const origin = tyData.it.origin;
      let file: FileId;
      let e: ExprId;
      let file2: FileId;
      let node: TypeNodeId;
      arm2: {
        switch (origin.kind) {
          case OriginKind.ClassStatic: {
            const symbol = origin.value;
            // `cloneTypeAsModuleType`
            return { kind: SymbolAtLocationKind.Symbol, value: symbol };
          }
          case OriginKind.Function: {
            const symbol = origin.value;
            return { kind: SymbolAtLocationKind.Symbol, value: symbol };
          }
          case OriginKind.EnumObject: {
            const symbol = origin.value;
            return { kind: SymbolAtLocationKind.Symbol, value: symbol };
          }
          case OriginKind.Module: {
            const symbol = origin.value;
            return { kind: SymbolAtLocationKind.Symbol, value: symbol };
          }
          case OriginKind.Namespace:
            return { kind: SymbolAtLocationKind.Symbol, value: moduleClone(self, origin.originatingImport) };
          case OriginKind.ObjectLiteral: {
            const { first: file2, second: e2 } = origin;
            file = file2;
            e = e2;
            break;
          }
          case OriginKind.WidenedLiteral: {
            const { first: file2, second: e2 } = origin;
            file = file2;
            e = e2;
            break;
          }
          case OriginKind.TypeLiteral: {
            const { first: file, second: node2 } = origin;
            file2 = file;
            node = node2;
            break arm2;
          }
          case OriginKind.Mapped: {
            const { first: file, second: node2 } = origin;
            file2 = file;
            node = node2;
            break arm2;
          }
          case OriginKind.GlobalThis:
            return { kind: SymbolAtLocationKind.Symbol, value: files.globalThisSymbol };
        }
        return { kind: SymbolAtLocationKind.Anonymous, first: file, second: checkerHir(self, file).node<ExprId>(e, exprIdToNode) };
      }
      return {
        kind: SymbolAtLocationKind.Anonymous,
        first: file2,
        second: checkerHir(self, file2).node<TypeNodeId>(node, typeNodeIdToNode),
      };
    }
    case TypeDataKind.Fns: {
      const all = tyData.it.decls;
      if (all.length === 0) return null;
      const [file, function_] = all[0];
      // A name in a function expression resolves to `node.Symbol`.
      const symbol = symbolIdSome(checkerBound(self, file).fnSymbol[function_]);
      if (symbol !== null) return { kind: SymbolAtLocationKind.Symbol, value: files.sym(file, symbol) };
      return { kind: SymbolAtLocationKind.Anonymous, first: file, second: checkerHir(self, file).node<FnId>(function_, fnIdToNode) };
    }
    case TypeDataKind.Synth: {
      const shape = tyData.it.value;
      const { symbol, symbolDeclaredAt: x } = shape;
      if (symbol !== null) return { kind: SymbolAtLocationKind.Symbol, value: symbol };
      if (symbol === null && x !== null) {
        const [file, , literal] = x;
        if (exprIdIsSome(literal)) {
          // `getSpreadType`, `getWidenedTypeOfObjectLiteral`
          return { kind: SymbolAtLocationKind.Anonymous, first: file, second: checkerHir(self, file).node<ExprId>(literal, exprIdToNode) };
        }
      }
      return null;
    }
    default:
      return null;
  }
}

/** `getPropertyOfType(ty, name)` */
function symbolOfProperty(self: Checker, ty: TypeId, name: SemaAtom): SymbolAtLocation | null {
  const propertyOfType = getPropertyOfType(self, ty, name);
  if (propertyOfType === null) return null;
  const [prop, mapper] = propertyOfType;
  const source = prop.source;
  if (source.kind === PropSourceKind.Symbol) {
    const symbol = source.value;
    const symbol2 = self.files.canonical(symbol);
    const mapper2 = compose(self, prop.mapper, mapper);
    const instantiation = instantiationOfMember(self, symbol2, mapper2);
    if (instantiation !== null) return { kind: SymbolAtLocationKind.Instantiated, first: symbol2, second: instantiation };
    return { kind: SymbolAtLocationKind.Symbol, value: symbol2 };
  }
  return { kind: SymbolAtLocationKind.Property, first: source, second: name };
}

/**
 * `instantiateSymbolTable`: returns the instantiation of the class, interface or type literal that declares
 * `member` whose table has an instantiated symbol for it. `mapper` is the mapper that a property with that symbol
 * is read with. Returns `null` if the table has `member` itself. The type of `member` is assumed to be resolved at
 * that point.
 */
export function instantiationOfMember(self: Checker, member: Sym, mapper: MapperId): TypeId | null {
  if (mapper === MAPPER_ID_IDENTITY) return null;
  const files = self.files;
  const parent = files.parentOfSymbol(member);
  if (parent === null) return null;
  let declared: TypeId;
  if ((files.flags(parent) & (SYM_FLAGS_CLASS | SYM_FLAGS_INTERFACE)) !== 0) {
    const this_ = intern(self, new Held({ kind: TypeDataKind.ThisParam, value: parent }));
    const declared2 = declaredType(self, parent);
    declared = typeWithThisArgument(self, declared2, this_);
  } else {
    const all = listDeref<[FileId, Decl]>(files.declsOf(parent));
    const fileId = all.length > 0 ? all[0] : null;
    if (fileId !== null && fileId[1].kind === DeclKind.TypeLiteral) {
      const file = fileId[0];
      const node = getValueOfDecl(fileId[1]);
      declared = typeFromNode(self, file, node);
    } else {
      return null;
    }
  }
  const instantiation = instantiate(self, declared, mapper);
  // `slices.Equal(typeParameters, typeArguments)`, `mappingThisOnly && isThisless(symbol)`
  if (instantiation === declared || isThislessForThisMapper(self, member)) return null;
  // `instantiateSymbol`: nothing has requested a setter's `links.writeType`.
  const isSetter = (flagsOfProperty(self, member) & SYM_FLAGS_SET_ACCESSOR) !== 0;
  const ty = typeOfSymbol(self, member);
  return isSetter || couldContainTypeVariables(self, ty) ? instantiation : null;
}

/**
 * `getIntrinsicTagSymbol` of `node`, whose tag has the name `propName`. `null` is `unknownSymbol`. `checkJsx`
 * reports the error.
 */
function getIntrinsicTagSymbol(self: Checker, file: FileId, node: Node, propName: SemaAtom): SymbolAtLocation | null {
  const intrinsicElementsType = jsxType(self, file, node, IntrinsicElements);
  if (intrinsicElementsType === null) return null;
  const intrinsicProp = symbolOfProperty(self, intrinsicElementsType, propName);
  if (intrinsicProp !== null) return intrinsicProp;
  const indexSymbol = getApplicableIndexSymbol(self, intrinsicElementsType, propName);
  if (indexSymbol !== null) return indexSymbol;
  // `getTypeOfPropertyOrIndexSignatureOfType`
  const members = membersForIndexInfos(self, intrinsicElementsType);
  if (members === null) return null;
  if (applicableIndexInfoForName(self, members, propName) === null) return null;
  return symbolOfType(self, intrinsicElementsType);
}

/**
 * `links.resolvedSymbol` of the property access or the qualified name `e`, as
 * `getSymbolOfNameOrPropertyAccessExpression` leaves it.
 */
function symbolAtName(self: Checker, file: FileId, e: ExprId): SymbolAtLocation | null {
  const kind = fileInCheckedKind(checkerHir(self, file), e);
  if (kind.kind !== ExprKindTag.Dot) return null;
  const { obj, name } = kind;
  const receiver = typeOfExpr(self, file, obj);
  const ty = self.nonNullable(receiver);
  const property = symbolOfProperty(self, ty, name);
  if (property !== null) return property;
  return getApplicableIndexSymbol(self, receiver, name);
}

/** `getApplicableIndexSymbol(ty, getStringLiteralType(name))`. There's only one if an index signature is declared. */
function getApplicableIndexSymbol(self: Checker, ty: TypeId, name: SemaAtom): SymbolAtLocation | null {
  const ty2 = reduced(self, ty);
  const ty3 = apparentType(self, ty2);
  const members = structuredMembers(self, ty3);
  if (members === null) return null;
  const info = applicableIndexInfoForName(self, members, name);
  if (info === null) return null;
  const declaration = info.declaration;
  if (declaration !== null) return { kind: SymbolAtLocationKind.Index, first: ty3, second: declaration };
  const keyType = stringLiteral(self, name, false);
  const isDeclared = members.indexInfos().some(x => x.declaration !== null && isApplicableIndexType(self, keyType, x.key));
  return isDeclared ? { kind: SymbolAtLocationKind.IndexOfSeveral } : null;
}

/** `isValidSpreadType` */
export function isValidSpreadType(self: Checker, ty: TypeId): boolean {
  const ty2 = mapType(self, ty, (c, m) => baseConstraintOrType(c, m));
  // `removeDefinitelyFalsyTypes`: a definitely falsy value doesn't spread any properties.
  const ty3 = self.removeDefinitelyFalsy(ty2);
  const data2 = data(self, ty3);
  if (data2.it.kind === TypeDataKind.Union || data2.it.kind === TypeDataKind.Intersection) {
    const parts = data2.it.value;
    // `TypeFlagsInstantiableNonPrimitive` doesn't include `keyof T`.
    return parts.every(x => isValidSpreadType(self, x));
  }
  if (data2.it.kind === TypeDataKind.Keyof) return false;
  return isAny(self, ty3) || ty3 === TYPE_ID_OBJECT || isObjectType(self, ty3) || isDeferred(self, ty3);
}

/**
 * `checkObjectLiteral`, `createJsxAttributesTypeFromAttributesProperty`: 2698 for the spread `p` in `owner`. For
 * an assignment target, `typeOfObjectLiteral` reports it.
 */
export function checkSpread(self: Checker, file: FileId, owner: ExprId, p: PropId): void {
  const hir = checkerHir(self, file);
  const prop = hir.props[p];
  if (exprIdIsNone(prop.value) || isDefiniteAssignmentTarget(self, file, owner)) return;
  const ty = typeOfExpr(self, file, prop.value);
  const ty2 = reduced(self, ty);
  if (isValidSpreadType(self, ty2)) return;
  errorAt(self, spanOfSpread(self, file, owner, p), 2698, []);
}

/** JSX reports on the spread expression, an object literal on the whole `SpreadAssignment`. */
function spanOfSpread(self: Checker, file: FileId, owner: ExprId, p: PropId): [FileId, u32, u32] {
  const hir = checkerHir(self, file);
  if (hir.exprs[owner].kind.kind === ExprKindTag.Jsx) return spanOfParenthesizedExpr(self, file, hir.props[p].value);
  const [start, end]: [u32, u32] = getErrorRangeForNode(self, file, hir.node<PropId>(p, propIdToNode));
  return [file, start, end];
}

/**
 * 2698 for the spread `p` in `owner`, whose type isn't valid in `CheckModeInferential`. The argument is checked
 * again without that mode, so what its frames report is dropped. The call only infers once, so the error is
 * attached to the call.
 */
export function reportSpreadInInference(self: Checker, file: FileId, owner: ExprId, p: PropId): void {
  const diagnostic = pinned(newDiagnostic(self, spanOfSpread(self, file, owner, p), 2698, []));
  const all = self.stack.all();
  let found: Query | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const q = all[i];
    if (q.kind === QueryKind.Call) {
      found = q;
      break;
    }
  }
  const call = found;
  addDiagnosticOf(self, call, diagnostic);
}

/** `allTypesAssignableToKind(ty, TypeFlagsPrimitive)` */
export function isAllAssignableToPrimitives(self: Checker, ty: TypeId): boolean {
  const tyData = data(self, ty);
  if (tyData.it.kind === TypeDataKind.Union) {
    const parts = tyData.it.value;
    return parts.every(x => isAllAssignableToPrimitives(self, x));
  }
  return isPrimitive(self, ty) || KINDS.some(x => isAssignable(self, ty, x));
}

const KINDS: Lasting<TypeId[]> = [
  TYPE_ID_NUMBER,
  TYPE_ID_BIGINT,
  TYPE_ID_STRING,
  TYPE_ID_BOOLEAN,
  TYPE_ID_VOID,
  TYPE_ID_NULL,
  TYPE_ID_UNDEFINED,
  TYPE_ID_SYMBOL,
];

/** The end of `checkEnumDeclaration`: 2473, 2432. */
export function checkFirstMembersOfEnumDeclarations(self: Checker, file: FileId, e: EnumId): void {
  const list = checkerBound(self, file).enumSymbol;
  const symbol = (list !== null ? list.all() : [])[e];
  if (symbolIdIsNone(symbol)) return;
  const files = self.files;
  const enumSymbol = files.sym(file, symbol);
  const declarations = files.declsOf(enumSymbol);
  const iterator = pinned(listIntoIter<[FileId, Decl]>(declarations));
  const enums = pinned(new Vec<[u32, u32]>(64));
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const [f, d] = next;
    const fileId: [FileId, EnumId] | null = d.kind === DeclKind.Enum ? [f, d.value] : null;
    if (fileId === null) continue;
    enums.push(fileId);
  }
  if (enums.length < 2) return;
  // "Only perform this check once per symbol": at the first declaration that `checkSourceElement` reaches and for
  // which `getSymbolOfDeclaration` returns the symbol. An exported declaration's local symbol lists that
  // declaration too.
  const list2 = checkerHir(self, file).enums;
  const namePos = (list2 !== null ? list2.all() : [])[e].namePos;
  const found = enums.all().some(([f, other]) => {
    const list = checkerBound(self, f).enumSymbol;
    const holds =
      files.sym(f, (list !== null ? list.all() : [])[other]).equals(enumSymbol) &&
      isCheckedNoLaterThan(self, f, file) &&
      (f !== file || holdsFor(checkerHir(self, f).enums, list => (list !== null ? list.all() : [])[other].namePos < namePos));
    return holds;
  });
  if (found) return;
  const list3 = checkerHir(self, file).enums;
  const enumIsConst = ((list3 !== null ? list3.all() : [])[e].flags & FLAGS_CONST) >>> 0 === FLAGS_CONST;
  const all = enums.all();
  for (const [f, e] of all) {
    const list = checkerHir(self, f).enums;
    if ((((list !== null ? list.all() : [])[e].flags & FLAGS_CONST) >>> 0 === FLAGS_CONST) !== enumIsConst)
      error<Node>(self, f, checkerHir(self, f).withName(checkerHir(self, f).node<EnumId>(e, enumIdToNode)), 2473, [], nodeToNode);
  }
  let seenEnumMissingInitialInitializer: boolean = false;
  const enumsAll = enums.all();
  for (const [f, e] of enumsAll) {
    const list = checkerHir(self, f).enums;
    const enum_ = (list !== null ? list.all() : [])[e];
    const enums = checkerHir(self, f).enums;
    const enum2 = (enums !== null ? enums.all() : [])[e];
    const fromStart = enum2.members.start;
    const end = (enum2.members.start + enum2.members.len) >>> 0;
    if (fromStart < end) {
      const first = enumMemberIdFrom(fromStart);
      const list = checkerHir(self, f).enumMembers;
      if (exprIdIsNone((list !== null ? list.all() : [])[first].init)) {
        if (seenEnumMissingInitialInitializer)
          error<Node>(
            self,
            f,
            checkerHir(self, f).withName(checkerHir(self, f).node<EnumMemberId>(first, enumMemberIdToNode)),
            2432,
            [],
            nodeToNode,
          );
        seenEnumMissingInitialInitializer = true;
      }
    }
  }
}
