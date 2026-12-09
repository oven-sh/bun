"use on demand";
"use among threads";
import { orderOf } from "../../../rust/core.ts";
import { allFrom } from "../../../rust/lists.ts";
import { Vec, partitionPoint, pinned, sortPart } from "../../../rust/vec.ts";
import { subarray } from "dough";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { KNOWN_function, KNOWN_object, type SemaAtom, __proto__, exports } from "../atom.ts";
import { DeclKind, FnOwnerKind, OfSymbolId, ParentKind, type SymbolId } from "../bind/index.ts";
import { BindingInitializerKind, BindingTag, type CodeUnit, CodeUnitKind, CommonJsVariable, equalsCodeUnit } from "../bind/runtime.ts";
import { Effects, conditionsInsert, parentExpr } from "./folder.ts";
import { findLoaderName } from "./folder-commonjs.ts";
import { isAssignmentTarget, isDeleteOperand, isExportedVariable } from "./folder-names.ts";
import type { Folder } from "./known-to-bun-run.ts";
import {
  BinOp,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FnBodyKind,
  type FnId,
  OfExprId,
  PatKindTag,
  type PropId,
  PropKeyKind,
  PropKind,
  type StmtId,
  StmtKindTag,
  UnOp,
  exprIdFrom,
  exprIdIsSome,
  exprIdSome,
  paramIdFrom,
  propIdFrom,
  varDeclIdFrom,
} from "../hir.ts";
import {
  MemberKeyKind,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../hir/expr-flags.ts";
import { fileInRuntimePropertyKey } from "../hir/runtime-syntax.ts";

export class OwnObjects implements Value {
  constructor(
    public namesByVariable: Pinned<Vec<[SymbolId, ExprId]>> | null,
    readonly literals: Inline<Pinned<HashMap<SymbolId, OwnLiteral | null, typeof OfSymbolId>>>,
    readonly typesOfReads: Inline<Pinned<HashMap<ExprId, SemaAtom, typeof OfExprId>>>,
  ) {}

  static default(): OwnObjects {
    "use inline";
    return new OwnObjects(null, HashMap.default2(OfSymbolId), HashMap.default2(OfExprId));
  }
}

class OwnLiteral implements Value {
  constructor(
    readonly literal: ExprId,
    readonly stores: Pinned<Vec<[SemaAtom, ExprId]>>,
  ) {}

  clone(): OwnLiteral {
    return new OwnLiteral(this.literal, this.stores.clone());
  }
}

const enum NodeKind {
  Expression,
  Statement,
}
type Node = { readonly kind: NodeKind.Expression; readonly value: ExprId } | { readonly kind: NodeKind.Statement; readonly value: StmtId };

class CallInPlace implements Value {
  constructor(
    readonly call: ExprId,
    readonly callee: ExprId,
  ) {}
}

const enum Repeats {
  Never,
  Maybe,
}

function isTestedForTypeOrTruthiness(self: Pinned<Folder>, e: ExprId): boolean {
  for (;;) {
    const parentOfExpr = self.bound.parentOfExpr(e);
    if (parentOfExpr.kind === ParentKind.Expr && exprIdIsSome(parentOfExpr.value)) {
      const parent = parentOfExpr.value;
      const kind = self.hir.exprs[parent].kind;
      switch (kind.kind) {
        case ExprKindTag.Unary: {
          const op = kind.op;
          if (op === UnOp.Typeof || op === UnOp.Not) return true;
          return false;
        }
        case ExprKindTag.Binary: {
          const op = kind.op;
          if (op === BinOp.And || op === BinOp.Or) return true;
          return false;
        }
        case ExprKindTag.Cond:
          return true;
        case ExprKindTag.As:
          if (kind.expr === e) {
            e = parent;
            continue;
          }
          break;
        case ExprKindTag.Satisfies:
          if (kind.expr === e) {
            e = parent;
            continue;
          }
          break;
        case ExprKindTag.AsConst: {
          const expr = kind.value;
          if (expr === e) {
            e = parent;
            continue;
          }
          break;
        }
        case ExprKindTag.NonNull: {
          const expr = kind.value;
          if (expr === e) {
            e = parent;
            continue;
          }
          break;
        }
        case ExprKindTag.Instantiation:
          if (kind.expr === e) {
            e = parent;
            continue;
          }
          break;
      }
      return false;
    } else {
      if (parentOfExpr.kind === ParentKind.Stmt) {
        const user = parentOfExpr.value;
        if (self.hir.stmts[user].kind.kind === StmtKindTag.If) return true;
        return false;
      }
      return false;
    }
  }
}

function outermostAssertion(self: Pinned<Folder>, e: ExprId): ExprId {
  return self.bound.outermostTypeAssertion(self.hir, e);
}

export function noteReadOfOwnObject(self: Pinned<Folder>, e: ExprId): void {
  if (!isTestedForTypeOrTruthiness(self, e)) return;
  const typeName = findTypeOfOwnObject(self, e);
  if (typeName === null) return;
  self.ownObjects.typesOfReads.insert(e, typeName);
  conditionsInsert(self.conditions, e, true);
  self.effects.room[e] = Effects.MemberRead;
  self.markFoldedByBuildAlone(e);
}

export function typeOfOwnObject(self: Pinned<Folder>, operand: ExprId): SemaAtom | null {
  const operand2 = fileInSkipTypeAssertions(self.hir, operand);
  return self.ownObjects.typesOfReads.get(operand2);
}

function findTypeOfOwnObject(self: Pinned<Folder>, e: ExprId): SemaAtom | null {
  const hir = self.hir;
  if (hir.exprs[e].kind.kind === ExprKindTag.Ident) {
    const staticBinding = self.bound.staticBinding(e);
    if (!(staticBinding !== null && staticBinding.kind === BindingTag.Symbol)) return null;
    const variable = staticBinding.value;
    const literal = findLiteralOf(self, variable);
    if (literal === null) return null;
    const unit = findDeclarationUnit(self, variable);
    if (unit === null) return null;
    const isBehind = hir.exprs[e].pos > hir.exprs[literal].end && climb(self, e, unit, Repeats.Maybe) !== null;
    return isBehind ? KNOWN_object : null;
  }
  if ((hir.exprs[e].kind as ExprKind).kind !== ExprKindTag.Dot) return null;
  const key = fileInMemberKey(hir, e);
  if (key === null) return null;
  if (key[1].kind !== MemberKeyKind.Name) return null;
  const object = key[0];
  const name = getValueOfMemberKey(key[1]);
  if (isAssignmentTarget(self, e) || isDeleteOperand(self, e)) return null;
  const object2 = fileInSkipTypeAssertions(hir, object);
  const staticBinding = self.bound.staticBinding(object2);
  if (staticBinding === null) return null;
  if (hir.exprs[object2].kind.kind !== ExprKindTag.Ident) return null;
  switch (staticBinding.kind) {
    case BindingTag.Symbol: {
      const variable = staticBinding.value;
      return findTypeOfOwnField(self, e, variable, name);
    }
    case BindingTag.CommonJs:
      if (staticBinding.value === CommonJsVariable.Module) {
        const isFresh = name === exports && findLoaderName(self, object2) === CommonJsVariable.Module && isFirstInFile(self, e);
        return isFresh ? KNOWN_object : null;
      }
      return null;
    case BindingTag.Arguments:
    case BindingTag.Free:
      return null;
  }
}

function findLiteralOf(self: Pinned<Folder>, variable: SymbolId): ExprId | null {
  if (!self.bound.isStableBinding(variable)) return null;
  const bindingInitializer = self.bound.bindingInitializer(self.hir, variable);
  if (bindingInitializer.kind !== BindingInitializerKind.Expression) return null;
  const value = bindingInitializer.value;
  const literal = fileInSkipTypeAssertions(self.hir, value);
  return self.hir.exprs[literal].kind.kind === ExprKindTag.Object ? literal : null;
}

function findDeclarationUnit(self: Pinned<Folder>, variable: SymbolId): CodeUnit | null {
  const { hir, bound } = self;
  let declarations = bound.symbol(variable).decls;
  const left = declarations;
  if (left.length > 0) declarations = subarray(left, 1);
  const decl = left.length > 0 ? left[0] : null;
  const left2 = declarations;
  if (left2.length > 0) declarations = subarray(left2, 1);
  if (!(decl !== null && decl.kind === DeclKind.Var && left2.length === 0)) return null;
  const pattern = decl.value;
  if (hir.pats[pattern].kind.kind !== PatKindTag.Ident) return null;
  const literal = findLiteralOf(self, variable);
  if (literal === null) return null;
  const parentOfExpr = bound.parentOfExpr(outermostAssertion(self, literal));
  if (parentOfExpr.kind !== ParentKind.VarInit) return null;
  const declaration = parentOfExpr.value;
  if (hir.varDecls[declaration].pat !== pattern) return null;
  const parentOfStmt = bound.parentOfStmt(bound.varStmt[declaration]);
  if (parentOfStmt.kind === ParentKind.File) return { kind: CodeUnitKind.File };
  if (parentOfStmt.kind === ParentKind.FnBody) {
    const function_ = parentOfStmt.value;
    return { kind: CodeUnitKind.Function, value: function_ };
  }
  return null;
}

function findTypeOfOwnField(self: Pinned<Folder>, read: ExprId, variable: SymbolId, name: SemaAtom): SemaAtom | null {
  const hir = self.hir;
  const literal = findLiteralOf(self, variable);
  if (literal === null) return null;
  const kind = hir.exprs[literal].kind;
  if (kind.kind !== ExprKindTag.Object) return null;
  const properties = kind.value;
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  let found: u32 | null = null;
  for (let i = from; i < end; i++) {
    const it = propIdFrom(i);
    const propertyKey = fileInRuntimePropertyKey(hir, it);
    if (propertyKey.kind === PropKeyKind.Name && propertyKey.value === name) {
      found = it;
      break;
    }
  }
  if (found === null) return null;
  const value = fileInSkipTypeAssertions(hir, hir.props[found].value);
  const kind2 = hir.exprs[value].kind;
  let typeName: SemaAtom;
  if (kind2.kind === ExprKindTag.Object || kind2.kind === ExprKindTag.Array || kind2.kind === ExprKindTag.Regex) typeName = KNOWN_object;
  else if (kind2.kind === ExprKindTag.Fn) typeName = KNOWN_function;
  else return null;
  const own = findOwnLiteral(self, variable);
  if (own === null) return null;
  const unit = findDeclarationUnit(self, variable);
  if (unit === null) return null;
  if (hir.exprs[read].pos <= hir.exprs[own.literal].end) return null;
  const calls = climb(self, read, unit, Repeats.Never);
  if (calls === null) return null;
  let left = own.stores.all();
  let holds: boolean = true;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (item[0] !== name) continue;
    if (!isEvaluatedBehind(self, item[1], read, calls.all(), unit)) {
      holds = false;
      break;
    }
  }
  return holds ? typeName : null;
}

function isEvaluatedBehind(self: Pinned<Folder>, later: ExprId, read: ExprId, calls: Lasting<CallInPlace[]>, unit: CodeUnit): boolean {
  const hir = self.hir;
  const position = hir.exprs[later].pos;
  let holds = position >= hir.exprs[read].end;
  if (holds) {
    const found = calls.every(item => {
      const e = item.call;
      return (
        !(position >= hir.exprs[e].pos && position < hir.exprs[e].end) ||
        (position >= hir.exprs[item.callee].pos && position < hir.exprs[item.callee].end)
      );
    });
    holds = found;
  }
  return holds && climb(self, later, unit, Repeats.Maybe) !== null;
}

function namesOf(self: Pinned<Folder>, variable: SymbolId): Lasting<[SymbolId, ExprId][]> {
  if (self.ownObjects.namesByVariable === null) {
    const end = self.hir.exprs.length;
    const names = pinned(new Vec<[u32, u32]>());
    for (let item = 0; item < end; item++) {
      if (self.hir.exprs[item].kind.kind !== ExprKindTag.Ident) continue;
      const binding = self.bound.binding(item);
      const symbolId: [SymbolId, ExprId] | null = binding.kind === BindingTag.Symbol ? [binding.value, item] : null;
      if (symbolId === null) continue;
      names.push(symbolId);
    }
    sortPart(names.room, 0, names.length, (x, y) => {
      const x2 = x[0];
      const x3 = y[0];
      const x4 = x[1];
      const x5 = y[1];
      return orderOf(x2, x3) || orderOf(x4, x5);
    });
    self.ownObjects.namesByVariable = names;
  }
  const names = self.ownObjects.namesByVariable;
  const start = partitionPoint(names.room, 0, names.length, it => it[0] < variable);
  const count = partitionPoint(names.room, start, names.length, it => it[0] === variable);
  return subarray(names.room, start, start + count);
}

function findOwnLiteral(self: Pinned<Folder>, variable: SymbolId): OwnLiteral | null {
  const known = self.ownObjects.literals.lookUp(variable);
  if (known !== undefined) {
    return known !== null ? known.clone() : null;
  }
  const found = inspectLiteralUses(self, variable);
  self.ownObjects.literals.insert_2(variable, found !== null ? found.clone() : null);
  return found;
}

function inspectLiteralUses(self: Pinned<Folder>, variable: SymbolId): OwnLiteral | null {
  const { hir, bound } = self;
  const literal = findLiteralOf(self, variable);
  if (literal === null) return null;
  const kind = hir.exprs[literal].kind;
  if (kind.kind !== ExprKindTag.Object) return null;
  const properties = kind.value;
  if (
    isExportedVariable(self, variable) ||
    bound.isVisibleToEval(variable) ||
    bound.runtime.isNamedImplicitly(variable) ||
    bound.runtime.evalScopes().length !== 0
  )
    return null;
  const names = pinned(new Vec<u32>(64));
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  for (let i = from; i < end; i++) {
    const property = propIdFrom(i);
    const propertyKey = fileInRuntimePropertyKey(hir, property);
    if (propertyKey.kind !== PropKeyKind.Name) return null;
    const name = propertyKey.value;
    const kind = hir.props[property].kind;
    const isPlain2 = (kind === PropKind.Init || kind === PropKind.Shorthand) && name !== __proto__ && !names.all().includes(name);
    if (!isPlain2) return null;
    names.push(name);
  }
  const stores = pinned(new Vec<[u32, u32]>(64));
  const all = namesOf(self, variable);
  for (const [, mention] of all) {
    const mention2 = outermostAssertion(self, mention);
    const user = parentExpr(self, mention2);
    if (user === null) return null;
    const kind = hir.exprs[user].kind;
    if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Typeof) continue;
    if (kind.kind !== ExprKindTag.Dot) return null;
    const key = fileInMemberKey(hir, user);
    if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return null;
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    if (object !== mention2 || !names.all().includes(name) || isCalledOrDeleted(self, user)) return null;
    if (isAssignmentTarget(self, user)) stores.push([name, user]);
  }
  return new OwnLiteral(literal, stores);
}

function isCalledOrDeleted(self: Pinned<Folder>, member: ExprId): boolean {
  const user = parentExpr(self, outermostAssertion(self, member));
  if (user === null) return false;
  const kind = self.hir.exprs[user].kind;
  if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.TaggedTemplate) {
    const call = kind.value;
    return fileInSkipTypeAssertions(self.hir, self.hir.calls[call].callee) === member;
  }
  if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Delete) return true;
  return false;
}

function climb(self: Pinned<Folder>, e: ExprId, unit: CodeUnit, repeats: Repeats): Pinned<Vec<CallInPlace>> | null {
  const { hir, bound } = self;
  const calls = pinned(new Vec<CallInPlace>(64));
  let node: Node = { kind: NodeKind.Expression, value: e };
  for (;;) {
    const parent = node.kind === NodeKind.Expression ? bound.parentOfExpr(node.value) : bound.parentOfStmt(node.value);
    let node3: Node;
    matched: {
      let property: PropId;
      arm: {
        switch (parent.kind) {
          case ParentKind.Expr: {
            const user = parent.value;
            if (exprIdIsSome(user)) {
              if (repeats === Repeats.Never && isTargetOfPattern(self, node, user)) return null;
              node3 = { kind: NodeKind.Expression, value: user };
              break matched;
            }
            break;
          }
          case ParentKind.Prop:
            property = parent.value;
            break arm;
          case ParentKind.PropKey:
            property = parent.value;
            break arm;
          case ParentKind.VarInit: {
            const declaration = parent.value;
            node3 = { kind: NodeKind.Statement, value: bound.varStmt[declaration] };
            break matched;
          }
          case ParentKind.Stmt: {
            const user = parent.value;
            const kind = hir.stmts[user].kind;
            let isLoop: boolean;
            switch (kind.kind) {
              case StmtKindTag.For:
              case StmtKindTag.ForIn:
              case StmtKindTag.ForOf:
              case StmtKindTag.While:
              case StmtKindTag.DoWhile:
                isLoop = true;
                break;
              default:
                isLoop = false;
            }
            if (isLoop && repeats === Repeats.Never) return null;
            node3 = { kind: NodeKind.Statement, value: user };
            break matched;
          }
          case ParentKind.FnBody: {
            const function_ = parent.value;
            if (equalsCodeUnit(unit, { kind: CodeUnitKind.Function, value: function_ })) return calls;
            const parentFunction = parent.value;
            const call = findCallInPlace(self, parentFunction);
            if (call === null) return null;
            calls.push(call);
            node3 = { kind: NodeKind.Expression, value: call.call };
            break matched;
          }
          case ParentKind.File:
            if (unit.kind === CodeUnitKind.File) return calls;
            break;
        }
        return null;
      }
      const owner = exprIdSome(bound.propOwner[property]);
      if (owner === null) return null;
      // An element evaluates its key after its other attributes and its children.
      if (repeats === Repeats.Never && hir.exprs[owner].kind.kind === ExprKindTag.Jsx) return null;
      node3 = { kind: NodeKind.Expression, value: owner };
    }
    node = node3 as Node;
  }
}

/** An assignment evaluates the keys and the defaults of a pattern after its value. */
function isTargetOfPattern(self: Pinned<Folder>, node: Node, assignment: ExprId): boolean {
  const kind = self.hir.exprs[assignment].kind;
  if (kind.kind !== ExprKindTag.Assign) return false;
  const target = kind.target;
  if (!(node.kind === NodeKind.Expression && node.value === target)) return false;
  const kind2 = self.hir.exprs[target].kind;
  return kind2.kind === ExprKindTag.Array || kind2.kind === ExprKindTag.Object;
}

function findCallInPlace(self: Pinned<Folder>, function_: FnId): CallInPlace | null {
  const { hir, bound } = self;
  const runsLater = (hir.fns[function_].flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0;
  if (runsLater || !bound.isCalledOnlyWhereWritten(hir, function_)) return null;
  const owner = bound.fns[function_].owner;
  if (owner.kind !== FnOwnerKind.Expr) return null;
  const callee = owner.value;
  const call = parentExpr(self, callee);
  if (call === null) return null;
  return new CallInPlace(call, callee);
}

function isFirstInFile(folderFolder: Pinned<Folder>, e: ExprId): boolean {
  const { hir, bound } = folderFolder;
  let node: Node = { kind: NodeKind.Expression, value: e };
  for (;;) {
    let node3: Node;
    if (node.kind === NodeKind.Expression) {
      const child = node.value;
      const parentOfExpr = bound.parentOfExpr(child);
      if (parentOfExpr.kind === ParentKind.Expr && exprIdIsSome(parentOfExpr.value)) {
        const user = parentOfExpr.value;
        const kind = hir.exprs[user].kind;
        switch (kind.kind) {
          case ExprKindTag.Unary:
            break;
          case ExprKindTag.Binary: {
            const left = kind.left;
            if (!(left === child || evaluatesConstantsAlone(folderFolder, left))) return false;
            break;
          }
          case ExprKindTag.Cond: {
            const test = kind.test;
            if (!(test === child || evaluatesConstantsAlone(folderFolder, test))) return false;
            break;
          }
          case ExprKindTag.Call: {
            const call = kind.value;
            if (hir.calls[call].callee !== child) return false;
            const range = hir.calls[call].args.range();
            const all = hir.ids;
            const [from, to] = range;
            if (!allFrom(from, to, i => evaluatesConstantsAlone(folderFolder, exprIdFrom(all[i])))) return false;
            break;
          }
          default:
            if (fileInTypeAssertionOperand(hir, user) !== child) return false;
        }
        node3 = { kind: NodeKind.Expression, value: user };
      } else if (parentOfExpr.kind === ParentKind.Stmt) {
        const user = parentOfExpr.value;
        const kind = hir.stmts[user].kind;
        if (kind.kind === StmtKindTag.Expr || kind.kind === StmtKindTag.If) node3 = { kind: NodeKind.Statement, value: user };
        else return false;
      } else {
        return false;
      }
    } else {
      const child = node.value;
      const parentOfStmt = bound.parentOfStmt(child);
      switch (parentOfStmt.kind) {
        case ParentKind.File: {
          const range = hir.body.range();
          const all = hir.ids;
          const [from, to] = range;
          let statements = subarray(all, from, to);
          const folderFolderHir = folderFolder.hir;
          let found: boolean = true;
          for (;;) {
            const left = statements;
            if (left.length === 0) break;
            statements = subarray(left, 1);
            const it = left[0];
            if (it === child) break;
            const kind = folderFolderHir.stmts[it].kind;
            let holds: boolean;
            if (kind.kind === StmtKindTag.Empty || kind.kind === StmtKindTag.Fn || kind.kind === StmtKindTag.Directive) {
              holds = true;
            } else if (kind.kind === StmtKindTag.Var) {
              const declarations = kind.value;
              const fromStart = declarations.start;
              const end = (declarations.start + declarations.len) >>> 0;
              let holds2: boolean = true;
              for (let i = fromStart; i < end; i++) {
                const it = varDeclIdFrom(i);
                const declaration = folderFolderHir.varDecls[it];
                let holds = folderFolderHir.pats[declaration.pat].kind.kind === PatKindTag.Ident;
                if (holds) {
                  const exprId = exprIdSome(declaration.init);
                  holds = exprId === null || evaluatesConstantsAlone(folderFolder, exprId);
                }
                if (!holds) {
                  holds2 = false;
                  break;
                }
              }
              holds = holds2;
            } else {
              holds = false;
            }
            if (!holds) {
              found = false;
              break;
            }
          }
          return found;
        }
        case ParentKind.FnBody: {
          const function_ = parentOfStmt.value;
          const body = hir.fns[function_].body;
          if (body.kind !== FnBodyKind.Block) return false;
          const statements = body.value;
          const call = findCallInPlace(folderFolder, function_);
          if (call === null) return false;
          const self = hir.fns[function_].params;
          const from = self.start;
          const end = (self.start + self.len) >>> 0;
          let found: boolean = false;
          for (let i = from; i < end; i++) {
            const it = paramIdFrom(i);
            if (exprIdIsSome(hir.params[it].default_) || hir.pats[hir.params[it].pat].kind.kind !== PatKindTag.Ident) {
              found = true;
              break;
            }
          }
          if (found) return false;
          const range = statements.range();
          const all = hir.ids;
          const [rangeFrom, to] = range;
          let vecStatements = subarray(all, rangeFrom, to);
          const folderFolderHir = folderFolder.hir;
          let holds: boolean = true;
          for (;;) {
            const left = vecStatements;
            if (left.length === 0) break;
            vecStatements = subarray(left, 1);
            const it = left[0];
            if (it === child) break;
            const kind = folderFolderHir.stmts[it].kind;
            let holds2: boolean;
            if (kind.kind === StmtKindTag.Empty || kind.kind === StmtKindTag.Fn || kind.kind === StmtKindTag.Directive) {
              holds2 = true;
            } else if (kind.kind === StmtKindTag.Var) {
              const declarations = kind.value;
              const fromStart = declarations.start;
              const end = (declarations.start + declarations.len) >>> 0;
              let holds: boolean = true;
              for (let i = fromStart; i < end; i++) {
                const it = varDeclIdFrom(i);
                const declaration = folderFolderHir.varDecls[it];
                let holds2 = folderFolderHir.pats[declaration.pat].kind.kind === PatKindTag.Ident;
                if (holds2) {
                  const exprId = exprIdSome(declaration.init);
                  holds2 = exprId === null || evaluatesConstantsAlone(folderFolder, exprId);
                }
                if (!holds2) {
                  holds = false;
                  break;
                }
              }
              holds2 = holds;
            } else {
              holds2 = false;
            }
            if (!holds2) {
              holds = false;
              break;
            }
          }
          if (!holds) return false;
          node3 = { kind: NodeKind.Expression, value: call.callee };
          break;
        }
        case ParentKind.Stmt: {
          const user = parentOfStmt.value;
          const kind = hir.stmts[user].kind;
          if (kind.kind === StmtKindTag.If && evaluatesConstantsAlone(folderFolder, kind.test)) {
            node3 = { kind: NodeKind.Statement, value: user };
          } else {
            return false;
          }
          break;
        }
        default:
          return false;
      }
    }
    node = node3;
  }
}

function evaluatesConstantsAlone(self: Pinned<Folder>, e: ExprId): boolean {
  const hir = self.hir;
  const e2 = fileInSkipTypeAssertions(hir, e);
  const kind = hir.exprs[e2].kind;
  switch (kind.kind) {
    case ExprKindTag.Null:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Number:
    case ExprKindTag.String:
    case ExprKindTag.Regex:
    case ExprKindTag.This:
    case ExprKindTag.Fn:
      return true;
    case ExprKindTag.Ident: {
      const staticBinding = self.bound.staticBinding(e2);
      if (staticBinding !== null && (staticBinding.kind === BindingTag.Symbol || staticBinding.kind === BindingTag.CommonJs)) return true;
      return false;
    }
    case ExprKindTag.Unary:
      if (kind.op === UnOp.Typeof || kind.op === UnOp.Not || kind.op === UnOp.Void) return evaluatesConstantsAlone(self, kind.operand);
      break;
    case ExprKindTag.Binary:
      switch (kind.op) {
        case BinOp.EqEqEq:
        case BinOp.NotEqEq:
        case BinOp.EqEq:
        case BinOp.NotEq:
        case BinOp.And:
        case BinOp.Or: {
          const { left, right } = kind;
          return evaluatesTypeTestOrConstant(self, left) && evaluatesTypeTestOrConstant(self, right);
        }
      }
      break;
    case ExprKindTag.Object: {
      const properties = kind.value;
      return properties.len === 0;
    }
    case ExprKindTag.Array:
      return kind.value.isEmpty();
  }
  return false;
}

function evaluatesTypeTestOrConstant(self: Pinned<Folder>, e: ExprId): boolean {
  const e2 = fileInSkipTypeAssertions(self.hir, e);
  const kind = self.hir.exprs[e2].kind;
  let holds: boolean;
  switch (kind.kind) {
    case ExprKindTag.Ident:
    case ExprKindTag.This:
    case ExprKindTag.Fn:
    case ExprKindTag.Regex:
    case ExprKindTag.Object:
    case ExprKindTag.Array:
      holds = true;
      break;
    default:
      holds = false;
  }
  return !holds && evaluatesConstantsAlone(self, e2);
}
