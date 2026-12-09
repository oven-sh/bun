"use on demand";
"use among threads";
import { pinned, vecOf } from "../../../../rust/vec.ts";
import type { Removable } from "../removable.ts";
import { ImportBindingKind } from "../../modules/bindings.ts";
import { moduleGraphImportBinding, moduleGraphMemberBinding } from "../../modules/graph.ts";
import { MemberKind as ModulesPlanMemberKind, type ModuleGraph } from "../../modules/plan.ts";
import "../../../model/rustc-hash.ts";
import {
  ClassOwnerKind,
  type Decl,
  DeclKind,
  FnOwnerKind,
  type Parent,
  ParentKind,
  PatParentKind,
  type SymbolId,
  classOwnerToParent,
  equalsParent,
} from "../../../sema/bind/index.ts";
import { BindingKind, BindingStability, BindingTag, InitialState } from "../../../sema/bind/runtime.ts";
import { type TreeNode, TreeNodeTag, pushChildren } from "../../../sema/fold/children.ts";
import {
  type ClassId,
  type ExprId,
  ExprKindTag,
  FLAGS_STATIC,
  type MemberId,
  MemberKind as HirMemberKind,
  type PatId,
  type PatPropId,
  type PropId,
  type StmtId,
  StmtKindTag,
  enumIdSome,
  stmtIdSome,
} from "../../../sema/hir.ts";
import { isMovedToFileStart } from "../../../sema/hir/runtime-syntax.ts";
import type { FileId, Sym } from "../../../sema/program.ts";

function removablePatternOwner(self: Pinned<Removable>, pattern: PatId): Parent {
  for (;;) {
    const item = self.bound.patParent[pattern];
    switch (item.kind) {
      case PatParentKind.Prop:
        pattern = item.first;
        break;
      case PatParentKind.Elem:
        pattern = item.first;
        break;
      case PatParentKind.Var: {
        const declarator = item.value;
        return { kind: ParentKind.VarInit, value: declarator };
      }
      case PatParentKind.Param: {
        const parameter = item.value;
        return { kind: ParentKind.ParamDefault, value: parameter };
      }
      case PatParentKind.None:
        return { kind: ParentKind.None };
    }
  }
}

function removableParentAboveExpressions(self: Pinned<Removable>, expression: ExprId): Parent {
  const kept = self.parentsAboveLongChains;
  let node: ExprId = expression;
  let steps: usize = 0;
  let above: Parent;
  for (;;) {
    const keptAbove = kept.lookUp(node);
    if (keptAbove !== undefined) {
      above = keptAbove;
      break;
    }
    const above2 = self.bound.parentOfExpr(node);
    if (above2.kind === ParentKind.Expr) {
      node = above2.value;
      steps += 1;
    } else {
      above = above2;
      break;
    }
  }
  if (steps >= LONG) {
    let node: ExprId = expression;
    for (let i = 0; i < steps; i++) {
      kept.insert(node, above);
      const parentOfExpr = self.bound.parentOfExpr(node);
      if (parentOfExpr.kind !== ParentKind.Expr) break;
      node = parentOfExpr.value;
    }
  }
  return above;
}

const LONG: usize = 32;

function removableInlineParent(self: Pinned<Removable>, node: Parent): Parent {
  const { hir, bound } = self;
  const classParent = (class_: ClassId): Parent => classOwnerToParent(bound.classOwner[class_]);
  const memberParent = (member: MemberId): Parent => {
    const memberClass = bound.memberClass(member);
    return memberClass !== null ? classParent(memberClass) : { kind: ParentKind.None };
  };
  let property: PropId;
  let property2: PatPropId;
  arm2: {
    switch (node.kind) {
      case ParentKind.Expr: {
        const expression = node.value;
        return removableParentAboveExpressions(self, expression);
      }
      case ParentKind.Stmt: {
        const statement = node.value;
        return bound.parentOfStmt(statement);
      }
      case ParentKind.VarInit: {
        const declarator = node.value;
        return { kind: ParentKind.Stmt, value: bound.varStmt[declarator] };
      }
      case ParentKind.Prop:
        property = node.value;
        break;
      case ParentKind.PropKey:
        property = node.value;
        break;
      case ParentKind.MethodKey:
        property = node.value;
        break;
      case ParentKind.PatPropDefault:
        property2 = node.value;
        break arm2;
      case ParentKind.PatKey:
        property2 = node.value;
        break arm2;
      case ParentKind.PatElemDefault: {
        const element = node.value;
        return removablePatternOwner(self, hir.patElems[element].pat);
      }
      case ParentKind.Case: {
        const case_ = node.value;
        return { kind: ParentKind.Stmt, value: bound.caseStmt[case_] };
      }
      case ParentKind.EnumInit: {
        const member = node.value;
        const list = bound.enumMemberOwner;
        const declaration = enumIdSome((list !== null ? list.all() : [])[member]);
        if (declaration !== null) {
          const list = hir.enums;
          return { kind: ParentKind.Stmt, value: (list !== null ? list.all() : [])[declaration].stmt };
        }
        return { kind: ParentKind.None };
      }
      case ParentKind.Module: {
        const namespace = node.value;
        const list = hir.modules;
        return { kind: ParentKind.Stmt, value: (list !== null ? list.all() : [])[namespace].stmt };
      }
      case ParentKind.ClassExtends: {
        const class_ = node.value;
        return classParent(class_);
      }
      case ParentKind.ClassDecorator: {
        const class_ = node.value;
        return classParent(class_);
      }
      case ParentKind.MemberKey: {
        const member = node.value;
        return memberParent(member);
      }
      case ParentKind.MemberDecorator: {
        const member = node.value;
        return memberParent(member);
      }
      case ParentKind.MemberInit: {
        const member = node.value;
        if ((hir.members[member].flags & FLAGS_STATIC) !== 0) return memberParent(member);
        return { kind: ParentKind.None };
      }
      case ParentKind.FnBody: {
        const function_ = node.value;
        const owner = bound.fns[function_].owner;
        if (owner.kind === FnOwnerKind.Member) {
          const member = owner.value;
          if (hir.members[member].kind === HirMemberKind.StaticBlock) return memberParent(member);
        }
        return { kind: ParentKind.None };
      }
      case ParentKind.ParamDefault:
      case ParentKind.ParamDecorator:
      case ParentKind.File:
      case ParentKind.None:
        return { kind: ParentKind.None };
    }
    return { kind: ParentKind.Expr, value: bound.propOwner[property] };
  }
  return removablePatternOwner(self, hir.patProps[property2].value);
}

function removableRunsInlineIn(self: Pinned<Removable>, read: ExprId, container: Parent): boolean {
  "use inline";
  let node = removableParentAboveExpressions(self, read);
  while (node.kind !== ParentKind.None && !equalsParent(node, container)) node = removableInlineParent(self, node);
  return node.kind !== ParentKind.None;
}

function removableRunsInStaticInitializer(self: Pinned<Removable>, read: ExprId, class_: ClassId): boolean {
  const bound = self.bound;
  let node = removableParentAboveExpressions(self, read);
  while (node.kind !== ParentKind.None) {
    const parent = removableInlineParent(self, node);
    const parent2 = node as Parent;
    let nodeClass: ClassId | null;
    switch (parent2.kind) {
      case ParentKind.ClassExtends:
        nodeClass = parent2.value;
        break;
      case ParentKind.ClassDecorator:
        nodeClass = parent2.value;
        break;
      case ParentKind.MemberKey: {
        const member = parent2.value;
        nodeClass = bound.memberClass(member);
        break;
      }
      case ParentKind.MemberDecorator: {
        const member = parent2.value;
        nodeClass = bound.memberClass(member);
        break;
      }
      case ParentKind.MemberInit: {
        const member = parent2.value;
        nodeClass = bound.memberClass(member);
        break;
      }
      case ParentKind.FnBody: {
        const function_ = parent2.value;
        nodeClass = bound.functionClass(function_);
        break;
      }
      default:
        nodeClass = null;
    }
    if (nodeClass === class_) {
      if (parent.kind === ParentKind.None) return false;
      const parent2 = node as Parent;
      return parent2.kind === ParentKind.MemberInit || parent2.kind === ParentKind.FnBody;
    }
    node = parent;
  }
  return false;
}

export function removableDeclarationStatement(self: Pinned<Removable>, declaration: Decl): [StmtId, u32] | null {
  const { hir, bound } = self;
  let statement: StmtId;
  matched: {
    let name: PatId;
    switch (declaration.kind) {
      case DeclKind.Var:
        name = declaration.value;
        break;
      case DeclKind.Require:
        name = declaration.value;
        break;
      case DeclKind.Class: {
        const class_ = declaration.value;
        const item = bound.classOwner[class_];
        if (item.kind === ClassOwnerKind.Stmt) statement = item.value;
        else return null;
        break matched;
      }
      case DeclKind.Enum: {
        const declaration2 = declaration.value;
        const list = hir.enums;
        statement = (list !== null ? list.all() : [])[declaration2].stmt;
        break matched;
      }
      case DeclKind.Module: {
        const namespace = declaration.value;
        const list = hir.modules;
        statement = (list !== null ? list.all() : [])[namespace].stmt;
        break matched;
      }
      case DeclKind.ImportEquals: {
        const alias = declaration.value;
        const list = hir.importEquals;
        statement = (list !== null ? list.all() : [])[alias].stmt;
        break matched;
      }
      case DeclKind.ExportExpr:
        statement = declaration.value;
        break matched;
      default:
        return null;
    }
    const owner = removablePatternOwner(self, name);
    if (owner.kind !== ParentKind.VarInit) return null;
    const declarator = owner.value;
    return [bound.varStmt[declarator], hir.varDecls[declarator].loc.end];
  }
  const stmtId = stmtIdSome(statement);
  if (stmtId === null) return null;
  return [statement, hir.stmts[stmtId].loc.end];
}

export function removableIsInitializedAt(self: Pinned<Removable>, read: ExprId, symbol: SymbolId): boolean {
  "use inline";
  const initialState = self.bound.initialState(symbol);
  if (initialState === InitialState.Undefined || initialState === InitialState.Initialized) return true;
  return removableHasInitializerRunAt(self, read, symbol);
}

export function removableHasInitializerRunAt(self: Pinned<Removable>, read: ExprId, symbol: SymbolId): boolean {
  const { hir, bound } = self;
  if (bound.bindingStability(symbol) === BindingStability.ContainerMember) return true;
  const kind = bound.bindingKind(symbol);
  if (kind === BindingKind.Import) return removableIsImportInitialized(self, symbol);
  const declaration = bound.initializingDeclaration(symbol);
  if (declaration === null) return false;
  if ((kind as BindingKind) === BindingKind.ClassInnerName && declaration.kind === DeclKind.Class) {
    const class_ = declaration.value;
    return removableRunsInStaticInitializer(self, read, class_);
  }
  const stmtId = removableDeclarationStatement(self, declaration);
  if (stmtId === null) return false;
  const [statement, end] = stmtId;
  const container = bound.parentOfStmt(statement);
  let isLoopVariable: boolean;
  if (container.kind === ParentKind.Stmt) {
    const owner = container.value;
    const kind = hir.stmts[owner].kind;
    if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) isLoopVariable = kind.left === statement;
    else isLoopVariable = false;
  } else {
    isLoopVariable = false;
  }
  const isDeclaredEarlier =
    end <= hir.exprs[read].pos || (self.hoistsClasses && container.kind === ParentKind.File && isMovedToFileStart(hir, statement));
  return isDeclaredEarlier && !isLoopVariable && removableRunsInlineIn(self, read, container);
}

function removableIsExportInitialized(self: Pinned<Removable>, export_: Sym): boolean {
  const mayRunFirst = ([modules, file]: [ModuleGraph, FileId]): boolean => {
    return self.mayRunBefore(modules, file, export_.file);
  };
  const initialState = self.files.bound(export_.file).initialState(export_.id);
  if (initialState === InitialState.Undefined || initialState === InitialState.Initialized) return true;
  const modules = self.modules;
  return !(modules !== null && mayRunFirst(modules));
}

function removableIsImportInitialized(self: Pinned<Removable>, symbol: SymbolId): boolean {
  const modules = self.modules;
  const binding = modules !== null ? moduleGraphImportBinding(modules[0], modules[1], symbol) : null;
  if (binding !== null && binding.kind === ImportBindingKind.Variable) {
    const export_ = binding.value;
    return removableIsExportInitialized(self, export_);
  }
  return true;
}

export function removableIsMemberInitialized(self: Pinned<Removable>, member: ExprId): boolean {
  const modules2 = self.modules;
  if (modules2 === null) return true;
  const [modules, file] = modules2;
  const modulesMember = modules.member(file, member);
  if (modulesMember !== null && modulesMember.kind === ModulesPlanMemberKind.Binding) {
    const export_ = modulesMember.value;
    return removableIsExportInitialized(self, export_);
  }
  const binding = moduleGraphMemberBinding(modules, file, member);
  if (binding !== null && binding.kind === ImportBindingKind.Variable) {
    const export_ = binding.value;
    return removableIsExportInitialized(self, export_);
  }
  return true;
}

export function removableReadsOnlyInitializedNames(self: Pinned<Removable>, expression: ExprId): boolean {
  const hir = self.hir;
  if (hir.exprs[expression].kind.kind === ExprKindTag.Ident) return removableIsNameInitialized(self, expression);
  const stack = pinned(vecOf<TreeNode>([{ kind: TreeNodeTag.Expr, value: expression }]));
  while (stack.length > 0) {
    const node = stack.pop();
    if (node.kind !== TreeNodeTag.Expr) continue;
    const expression = node.value;
    if (self.analysis.decisions.isDeadExpr(expression)) continue;
    const kind = hir.exprs[expression].kind;
    const isInitialized =
      kind.kind === ExprKindTag.Ident
        ? !self.bound.isEvaluatedIdent(expression) || removableIsNameInitialized(self, expression)
        : kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index
          ? removableIsMemberInitialized(self, expression)
          : true;
    if (!isInitialized) return false;
    pushChildren(hir, node, stack);
  }
  return true;
}

export function removableIsNameInitialized(self: Pinned<Removable>, name: ExprId): boolean {
  const binding = self.bound.binding(name);
  if (binding.kind === BindingTag.Symbol) {
    const symbol = binding.value;
    return removableIsInitializedAt(self, name, symbol);
  }
  return true;
}
