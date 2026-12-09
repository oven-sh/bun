"use on demand";
"use among threads";
import { Vec } from "../../../rust/vec.ts";
import { scopeIdFrom } from "../bind/index.ts";
import {
  type CallId,
  type ClassId,
  type ExprId,
  ExprKindTag,
  FnBodyKind,
  type FnId,
  type IdList,
  type ModifierId,
  ModifierKindTag,
  type PatId,
  PatKindTag,
  type PropId,
  type PropKey,
  PropKeyKind,
  type Span,
  type StmtId,
  StmtKindTag,
  exprIdIsSome,
  fileInBranches,
  fileInParamModifiers,
  fileInTemplateOf,
  fnIdSome,
  patIdIsSome,
  stmtIdIsSome,
  varDeclIdIsSome,
} from "../hir.ts";
import type { FileInInArena } from "../node.ts";

export function equalsTreeNode(treeNode: TreeNode, treeNode2: TreeNode): boolean {
  switch (treeNode.kind) {
    case TreeNodeTag.Expr:
      return treeNode2.kind === TreeNodeTag.Expr && treeNode.value === treeNode2.value;
    case TreeNodeTag.Stmt:
      return treeNode2.kind === TreeNodeTag.Stmt && treeNode.value === treeNode2.value;
    case TreeNodeTag.Function:
      return treeNode2.kind === TreeNodeTag.Function && treeNode.value === treeNode2.value;
    case TreeNodeTag.Class:
      return treeNode2.kind === TreeNodeTag.Class && treeNode.value === treeNode2.value;
    case TreeNodeTag.Pattern:
      return treeNode2.kind === TreeNodeTag.Pattern && treeNode.value === treeNode2.value;
  }
}

export const enum TreeNodeTag {
  Expr,
  Stmt,
  Function,
  Class,
  Pattern,
}
export type TreeNode =
  | { readonly kind: TreeNodeTag.Expr; readonly value: ExprId }
  | { readonly kind: TreeNodeTag.Stmt; readonly value: StmtId }
  | { readonly kind: TreeNodeTag.Function; readonly value: FnId }
  | { readonly kind: TreeNodeTag.Class; readonly value: ClassId }
  | { readonly kind: TreeNodeTag.Pattern; readonly value: PatId };

export function pushChildren(hir: Pinned<FileInInArena>, node: TreeNode, stack: Pinned<Vec<TreeNode>>): void {
  switch (node.kind) {
    case TreeNodeTag.Expr:
      pushExprChildren(hir, node.value, stack);
      return;
    case TreeNodeTag.Stmt: {
      const stmt = node.value;
      pushStmtChildren(hir, stmt, stack);
      return;
    }
    case TreeNodeTag.Function: {
      const function_ = node.value;
      pushFunctionChildren(hir, function_, stack);
      return;
    }
    case TreeNodeTag.Class: {
      const class_ = node.value;
      pushClassChildren(hir, class_, stack);
      return;
    }
    case TreeNodeTag.Pattern: {
      const pattern = node.value;
      pushPatternChildren(hir, pattern, stack);
      return;
    }
  }
}

function pushExprs(exprs: [ExprId], stack: Pinned<Vec<TreeNode>>): void {
  "use inline";
  for (const e of [exprs[0]] as const) if (exprIdIsSome(e)) stack.push({ kind: TreeNodeTag.Expr, value: e });
}

function pushExprs_ExprIds2(exprs: [ExprId, ExprId], stack: Pinned<Vec<TreeNode>>): void {
  "use inline";
  for (const e of [exprs[0], exprs[1]] as const) if (exprIdIsSome(e)) stack.push({ kind: TreeNodeTag.Expr, value: e });
}

function pushExprs_ExprIds3(exprs: [ExprId, ExprId, ExprId], stack: Pinned<Vec<TreeNode>>): void {
  "use inline";
  for (const e of [exprs[0], exprs[1], exprs[2]] as const) if (exprIdIsSome(e)) stack.push({ kind: TreeNodeTag.Expr, value: e });
}

function pushStmts(stmts: [StmtId], stack: Pinned<Vec<TreeNode>>): void {
  "use inline";
  for (const stmt of [stmts[0]] as const) if (stmtIdIsSome(stmt)) stack.push({ kind: TreeNodeTag.Stmt, value: stmt });
}

function pushStmts_StmtIds2(stmts: [StmtId, StmtId], stack: Pinned<Vec<TreeNode>>): void {
  "use inline";
  for (const stmt of [stmts[0], stmts[1]] as const) if (stmtIdIsSome(stmt)) stack.push({ kind: TreeNodeTag.Stmt, value: stmt });
}

function pushPattern(pattern: PatId, stack: Pinned<Vec<TreeNode>>): void {
  "use inline";
  if (patIdIsSome(pattern)) stack.push({ kind: TreeNodeTag.Pattern, value: pattern });
}

function pushComputedKey(key: PropKey, stack: Pinned<Vec<TreeNode>>): void {
  "use inline";
  if (key.kind === PropKeyKind.Computed) pushExprs([key.value], stack);
}

function pushProps(hir: Pinned<FileInInArena>, props: Span<PropId>, stack: Pinned<Vec<TreeNode>>): void {
  const from = props.start;
  const end = (props.start + props.len) >>> 0;
  for (let i = from; i < end; i++) {
    const prop = scopeIdFrom(i);
    pushComputedKey(hir.props[prop].key, stack);
    pushExprs([hir.props[prop].value], stack);
  }
}

function pushDecorators(hir: Pinned<FileInInArena>, modifiers: Span<ModifierId>, stack: Pinned<Vec<TreeNode>>): void {
  const from = modifiers.start;
  const end = (modifiers.start + modifiers.len) >>> 0;
  for (let i = from; i < end; i++) {
    const modifier = scopeIdFrom(i);
    const kind = hir.modifiers[modifier].kind;
    if (kind.kind === ModifierKindTag.Decorator) pushExprs([kind.value], stack);
  }
}

function pushExprChildren(hir: Pinned<FileInInArena>, e: ExprId, stack: Pinned<Vec<TreeNode>>): void {
  const kind = hir.exprs[e].kind;
  let list: IdList<ExprId>;
  let call: CallId;
  arm2: {
    switch (kind.kind) {
      case ExprKindTag.Missing:
      case ExprKindTag.Ident:
      case ExprKindTag.PrivateIdentifier:
      case ExprKindTag.This:
      case ExprKindTag.Super:
      case ExprKindTag.Null:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Number:
      case ExprKindTag.String:
      case ExprKindTag.BigInt:
      case ExprKindTag.Regex:
      case ExprKindTag.JsxText:
      case ExprKindTag.ImportMeta:
      case ExprKindTag.NewTarget:
        return;
      case ExprKindTag.Template:
        list = kind.exprs;
        break;
      case ExprKindTag.ImportCall:
        list = kind.args;
        break;
      case ExprKindTag.Array:
        list = kind.value;
        break;
      case ExprKindTag.TaggedTemplate: {
        const call = kind.value;
        pushExprs_ExprIds2([hir.calls[call].callee, fileInTemplateOf(hir, call)], stack);
        const range = hir.calls[call].args.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const e = scopeIdFrom(all[i]);
          if (exprIdIsSome(e)) stack.push({ kind: TreeNodeTag.Expr, value: e });
        }
        return;
      }
      case ExprKindTag.Call:
        call = kind.value;
        break arm2;
      case ExprKindTag.New:
        call = kind.value;
        break arm2;
      case ExprKindTag.Object: {
        const props = kind.value;
        pushProps(hir, props, stack);
        return;
      }
      case ExprKindTag.Fn: {
        const function_ = kind.value;
        stack.push({ kind: TreeNodeTag.Function, value: function_ });
        return;
      }
      case ExprKindTag.Class: {
        const class_ = kind.value;
        stack.push({ kind: TreeNodeTag.Class, value: class_ });
        return;
      }
      case ExprKindTag.Index:
        pushExprs_ExprIds2([kind.obj, kind.index], stack);
        return;
      case ExprKindTag.Binary:
        pushExprs_ExprIds2([kind.left, kind.right], stack);
        return;
      case ExprKindTag.Assign:
        pushExprs_ExprIds2([kind.target, kind.value], stack);
        return;
      case ExprKindTag.Cond: {
        const test = kind.test;
        const branches2 = fileInBranches(hir, kind.branches);
        pushExprs_ExprIds3([test, branches2.yes, branches2.no], stack);
        return;
      }
      case ExprKindTag.Dot: {
        const expr = kind.obj;
        pushExprs([expr], stack);
        return;
      }
      case ExprKindTag.Unary: {
        const expr = kind.operand;
        pushExprs([expr], stack);
        return;
      }
      case ExprKindTag.Yield: {
        const expr = kind.value;
        pushExprs([expr], stack);
        return;
      }
      case ExprKindTag.Spread: {
        const expr = kind.value;
        pushExprs([expr], stack);
        return;
      }
      case ExprKindTag.Await: {
        const expr = kind.value;
        pushExprs([expr], stack);
        return;
      }
      case ExprKindTag.As:
        pushExprs([kind.expr], stack);
        return;
      case ExprKindTag.Satisfies:
        pushExprs([kind.expr], stack);
        return;
      case ExprKindTag.AsConst: {
        const expr = kind.value;
        pushExprs([expr], stack);
        return;
      }
      case ExprKindTag.NonNull: {
        const expr = kind.value;
        pushExprs([expr], stack);
        return;
      }
      case ExprKindTag.Instantiation:
        pushExprs([kind.expr], stack);
        return;
      case ExprKindTag.Jsx: {
        const jsx = kind.value;
        const list = hir.jsx;
        const jsx2 = (list !== null ? list.all() : [])[jsx];
        pushExprs([jsx2.tag], stack);
        pushProps(hir, jsx2.attrs, stack);
        const range = jsx2.children.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const e = scopeIdFrom(all[i]);
          if (exprIdIsSome(e)) stack.push({ kind: TreeNodeTag.Expr, value: e });
        }
        pushExprs([jsx2.closeTag], stack);
        return;
      }
    }
    const range = list.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const e = scopeIdFrom(all[i]);
      if (exprIdIsSome(e)) stack.push({ kind: TreeNodeTag.Expr, value: e });
    }
    return;
  }
  pushExprs([hir.calls[call].callee], stack);
  const range = hir.calls[call].args.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const e = scopeIdFrom(all[i]);
    if (exprIdIsSome(e)) stack.push({ kind: TreeNodeTag.Expr, value: e });
  }
}

function pushStmtChildren(hir: Pinned<FileInInArena>, stmt: StmtId, stack: Pinned<Vec<TreeNode>>): void {
  const kind = hir.stmts[stmt].kind;
  let left: StmtId;
  let expr: ExprId;
  let body: StmtId;
  let expr2: ExprId;
  let body2: StmtId;
  arm2: {
    switch (kind.kind) {
      case StmtKindTag.Empty:
      case StmtKindTag.Debugger:
      case StmtKindTag.Break:
      case StmtKindTag.Continue:
      case StmtKindTag.Interface:
      case StmtKindTag.TypeAlias:
      case StmtKindTag.Import:
      case StmtKindTag.ExportNamed:
      case StmtKindTag.ExportStar:
      case StmtKindTag.ExportAsNamespace:
        return;
      case StmtKindTag.Expr:
        pushExprs([kind.value], stack);
        return;
      case StmtKindTag.Return:
        pushExprs([kind.value], stack);
        return;
      case StmtKindTag.Throw:
        pushExprs([kind.value], stack);
        return;
      case StmtKindTag.ExportDefault:
        pushExprs([kind.value], stack);
        return;
      case StmtKindTag.ExportAssign:
        pushExprs([kind.value], stack);
        return;
      case StmtKindTag.Directive:
        pushExprs([kind.expr], stack);
        return;
      case StmtKindTag.Var: {
        const declarations = kind.value;
        const from = declarations.start;
        const end = (declarations.start + declarations.len) >>> 0;
        for (let i = from; i < end; i++) {
          const declaration = scopeIdFrom(i);
          pushPattern(hir.varDecls[declaration].pat, stack);
          pushExprs([hir.varDecls[declaration].init], stack);
        }
        return;
      }
      case StmtKindTag.Fn: {
        const function_ = kind.value;
        stack.push({ kind: TreeNodeTag.Function, value: function_ });
        return;
      }
      case StmtKindTag.Class: {
        const class_ = kind.value;
        stack.push({ kind: TreeNodeTag.Class, value: class_ });
        return;
      }
      case StmtKindTag.Enum: {
        const enumeration = kind.value;
        const list = hir.enums;
        const self = (list !== null ? list.all() : [])[enumeration].members;
        const from = self.start;
        const end = (self.start + self.len) >>> 0;
        for (let i = from; i < end; i++) {
          const member = scopeIdFrom(i);
          const list = hir.enumMembers;
          const x = (list !== null ? list.all() : [])[member].computedName;
          const enumMembers = hir.enumMembers;
          pushExprs_ExprIds2([x, (enumMembers !== null ? enumMembers.all() : [])[member].init], stack);
        }
        return;
      }
      case StmtKindTag.Module: {
        const module = kind.value;
        const list = hir.modules;
        const pair = (list !== null ? list.all() : [])[module].body.range();
        const all = hir.ids;
        const [from, to] = pair;
        for (let i = from; i < to; i++) {
          const stmt = scopeIdFrom(all[i]);
          if (stmtIdIsSome(stmt)) stack.push({ kind: TreeNodeTag.Stmt, value: stmt });
        }
        return;
      }
      case StmtKindTag.If: {
        const { test, yes, no } = kind;
        pushExprs([test], stack);
        pushStmts_StmtIds2([yes, no], stack);
        return;
      }
      case StmtKindTag.For: {
        const { init, test, update, body } = kind;
        pushStmts([init], stack);
        pushExprs_ExprIds2([test, update], stack);
        pushStmts([body], stack);
        return;
      }
      case StmtKindTag.ForIn: {
        const { left: left2, expr: expr2, body: body2 } = kind;
        left = left2;
        expr = expr2;
        body = body2;
        break;
      }
      case StmtKindTag.ForOf: {
        const { left: left2, expr: expr2, body: body2 } = kind;
        left = left2;
        expr = expr2;
        body = body2;
        break;
      }
      case StmtKindTag.While: {
        const { test: expr, body } = kind;
        expr2 = expr;
        body2 = body;
        break arm2;
      }
      case StmtKindTag.With: {
        const { object: expr, body } = kind;
        expr2 = expr;
        body2 = body;
        break arm2;
      }
      case StmtKindTag.DoWhile: {
        const { body, test } = kind;
        pushStmts([body], stack);
        pushExprs([test], stack);
        return;
      }
      case StmtKindTag.Block: {
        const statements = kind.value;
        const range = statements.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const stmt = scopeIdFrom(all[i]);
          if (stmtIdIsSome(stmt)) stack.push({ kind: TreeNodeTag.Stmt, value: stmt });
        }
        return;
      }
      case StmtKindTag.Switch: {
        const { expr, cases } = kind;
        pushExprs([expr], stack);
        const from = cases.start;
        const end = (cases.start + cases.len) >>> 0;
        for (let i = from; i < end; i++) {
          const case_ = scopeIdFrom(i);
          pushExprs([hir.cases[case_].test], stack);
          const range = hir.cases[case_].body.range();
          const all = hir.ids;
          const [rangeFrom, to] = range;
          for (let i2 = rangeFrom; i2 < to; i2++) {
            const stmt = scopeIdFrom(all[i2]);
            if (stmtIdIsSome(stmt)) stack.push({ kind: TreeNodeTag.Stmt, value: stmt });
          }
        }
        return;
      }
      case StmtKindTag.Try: {
        const { block, param, handler, finalizer } = kind;
        pushStmts([block], stack);
        if (varDeclIdIsSome(param)) pushPattern(hir.varDecls[param].pat, stack);
        pushStmts_StmtIds2([handler, finalizer], stack);
        return;
      }
      case StmtKindTag.Labeled:
        pushStmts([kind.body], stack);
        return;
      case StmtKindTag.ImportEquals: {
        const import_ = kind.value;
        const list = hir.importEquals;
        pushExprs([(list !== null ? list.all() : [])[import_].expression], stack);
        return;
      }
    }
    pushStmts([left], stack);
    pushExprs([expr], stack);
    pushStmts([body], stack);
    return;
  }
  pushExprs([expr2], stack);
  pushStmts([body2], stack);
}

function pushFunctionChildren(hir: Pinned<FileInInArena>, function_: FnId, stack: Pinned<Vec<TreeNode>>): void {
  const function2 = hir.fns[function_];
  const from = function2.params.start;
  const end = (function2.params.start + function2.params.len) >>> 0;
  for (let i = from; i < end; i++) {
    const param = scopeIdFrom(i);
    pushDecorators(hir, fileInParamModifiers(hir, param), stack);
    pushPattern(hir.params[param].pat, stack);
    pushExprs([hir.params[param].default_], stack);
  }
  const body = function2.body;
  switch (body.kind) {
    case FnBodyKind.None:
      return;
    case FnBodyKind.Block: {
      const statements = body.value;
      const range = statements.range();
      const all = hir.ids;
      const [rangeFrom, to] = range;
      for (let i = rangeFrom; i < to; i++) {
        const stmt = scopeIdFrom(all[i]);
        if (stmtIdIsSome(stmt)) stack.push({ kind: TreeNodeTag.Stmt, value: stmt });
      }
      return;
    }
    case FnBodyKind.Expr:
      pushExprs([body.value], stack);
      return;
  }
}

function pushClassChildren(hir: Pinned<FileInInArena>, class_: ClassId, stack: Pinned<Vec<TreeNode>>): void {
  const class2 = hir.classes[class_];
  pushDecorators(hir, class2.modifiers, stack);
  pushExprs([class2.extends_], stack);
  const range = class2.otherExtends.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const e = scopeIdFrom(all[i]);
    if (exprIdIsSome(e)) stack.push({ kind: TreeNodeTag.Expr, value: e });
  }
  const fromStart = class2.members.start;
  const end = (class2.members.start + class2.members.len) >>> 0;
  for (let i = fromStart; i < end; i++) {
    const member = scopeIdFrom(i);
    const member2 = hir.members[member];
    pushDecorators(hir, member2.modifiers, stack);
    pushComputedKey(member2.key, stack);
    pushExprs([member2.init], stack);
    const fnId = fnIdSome(member2.func);
    if (fnId !== null) stack.push({ kind: TreeNodeTag.Function, value: fnId });
  }
}

function pushPatternChildren(hir: Pinned<FileInInArena>, pattern: PatId, stack: Pinned<Vec<TreeNode>>): void {
  const kind = hir.pats[pattern].kind;
  switch (kind.kind) {
    case PatKindTag.Missing:
    case PatKindTag.Ident:
      return;
    case PatKindTag.Object: {
      const props = kind.value;
      const from = props.start;
      const end = (props.start + props.len) >>> 0;
      for (let i = from; i < end; i++) {
        const prop = scopeIdFrom(i);
        const prop2 = hir.patProps[prop];
        pushComputedKey(prop2.key, stack);
        pushPattern(prop2.value, stack);
        pushExprs([prop2.default_], stack);
      }
      return;
    }
    case PatKindTag.Array: {
      const elements = kind.value;
      const from = elements.start;
      const end = (elements.start + elements.len) >>> 0;
      for (let i = from; i < end; i++) {
        const element = scopeIdFrom(i);
        pushPattern(hir.patElems[element].pat, stack);
        pushExprs([hir.patElems[element].default_], stack);
      }
      return;
    }
  }
}
