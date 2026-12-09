"use on demand";
"use among threads";
import { unreachable } from "../../../rust/core.ts";
import { Vec, pinned, reversePart, vecOf } from "../../../rust/vec.ts";
import { bitOf, u64 } from "dough";
import type { StackCheck } from "../../bun-core/util.ts";
import { partsHashOne } from "../../common/answers.ts";
import { type Class, EnumMember, ExportSpec, FnBodyKind, type Func, ImportSpec, Member, Modifier, Param, Prop, TypeParam } from "./decl.ts";
import { type Call, Expr, ExprKindTag } from "./expr.ts";
import { type List, body as astBody } from "./index.ts";
import {
  nodeEq as nodeNodeEq,
  nodeFromAstStmtStmt,
  nodeFromDeclClass,
  nodeFromDeclEnumMember,
  nodeFromDeclExportSpec,
  nodeFromDeclFunc,
  nodeFromDeclImportSpec,
  nodeFromDeclMember,
  nodeFromDeclParam,
  nodeFromDeclProp,
  nodeFromDeclTypeParam,
  nodeFromExprExpr,
  nodeFromPatPat,
  nodeFromPatPatElem,
  nodeFromPatPatProp,
  nodeFromStmtCase,
  nodeFromStmtVarDecl,
  nodeFromTyTupleElem,
  nodeFromTyTypeNode,
  nodeHash as nodeNodeHash,
} from "./node.ts";
import { type Pat, PatElem, PatKindTag, PatProp } from "./pat.ts";
import { Case, Stmt, StmtKindTag, VarDecl } from "./stmt.ts";
import { type ImportAttributes, TupleElem, TypeKindTag, TypeNode } from "./ty.ts";
import type { File } from "../runner.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import type { FxHasher } from "../../model/rustc-hash.ts";

export function getValueOfNode(node: Node): VarDecl {
  switch (node.kind) {
    case NodeKind.VarDecl:
      return node.value;
    default:
      unreachable();
  }
}

export function getValueOfNode_2(node: Node): Stmt {
  switch (node.kind) {
    case NodeKind.Stmt:
      return node.value;
    default:
      unreachable();
  }
}

export function getValueOfNode_5(node: Node): Expr {
  switch (node.kind) {
    case NodeKind.Expr:
      return node.value;
    default:
      unreachable();
  }
}

export function optionAstNodeNodeEq(self: Node | null, other: Node | null): boolean {
  "use inline";
  return self === null || other === null ? self === null && other === null : nodeNodeEq(self, other);
}

export function optionAstNodeNodeHash(self: Node | null, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeIsize(bitOf(self !== null));
  if (self !== null) nodeNodeHash(self, other);
}

/**
 * Calls `visit` with each child, in source order.
 *
 * A `Func` is the only child of the expression or statement that owns it, and so is a
 * `Class`. Holes in arrays and array patterns and the empty `{}` of JSX are skipped.
 * [Wrapper](super::Stmt::is_wrapper) statements are replaced by the expression they wrap. In
 * `with { key: "value" }` only the values are nodes.
 */
export function nodeForEachChild(self: Node, visit: (a: Node) => void): void {
  nodeChildrenInto(self, null, visit);
}

/** Any node of a file. */
export const enum NodeKind {
  /** The root. */
  File,
  Expr,
  Stmt,
  Type,
  Pat,
  PatProp,
  PatElem,
  Func,
  Param,
  TypeParam,
  Class,
  Member,
  Prop,
  VarDecl,
  Case,
  EnumMember,
  ImportSpec,
  ExportSpec,
  TupleElem,
}
export type Node =
  | { readonly kind: NodeKind.File; readonly value: File }
  | { readonly kind: NodeKind.Expr; readonly value: Expr }
  | { readonly kind: NodeKind.Stmt; readonly value: Stmt }
  | { readonly kind: NodeKind.Type; readonly value: TypeNode }
  | { readonly kind: NodeKind.Pat; readonly value: Pat }
  | { readonly kind: NodeKind.PatProp; readonly value: PatProp }
  | { readonly kind: NodeKind.PatElem; readonly value: PatElem }
  | { readonly kind: NodeKind.Func; readonly value: Func }
  | { readonly kind: NodeKind.Param; readonly value: Param }
  | { readonly kind: NodeKind.TypeParam; readonly value: TypeParam }
  | { readonly kind: NodeKind.Class; readonly value: Class }
  | { readonly kind: NodeKind.Member; readonly value: Member }
  | { readonly kind: NodeKind.Prop; readonly value: Prop }
  | { readonly kind: NodeKind.VarDecl; readonly value: VarDecl }
  | { readonly kind: NodeKind.Case; readonly value: Case }
  | { readonly kind: NodeKind.EnumMember; readonly value: EnumMember }
  | { readonly kind: NodeKind.ImportSpec; readonly value: ImportSpec }
  | { readonly kind: NodeKind.ExportSpec; readonly value: ExportSpec }
  | { readonly kind: NodeKind.TupleElem; readonly value: TupleElem };

/**
 * Calls `visit` with the children that can contain `offset`, in source order. For a long list, that's only the
 * last element that starts at or before `offset`, so this is O(log n) in the number of children.
 */
export function nodeForEachChildNear(self: Node, offset: u32, visit: (a: Node) => void): void {
  nodeChildrenInto(self, offset, visit);
}

/** The children, in source order. */
export function nodeChildren(self: Node): Vec<Node> {
  const children = pinned(new Vec<Node>());
  nodeChildrenInto(self, null, child => {
    children.push(child);
  });
  return children.moved();
}

function nodeChildrenInto(self: Node, near: u32 | null, visit: (a: Node) => void): void {
  "use inline";
  if (self.kind === NodeKind.Expr && self.value.isNameOrLiteral()) return;
  nodeChildrenOfNonLeafInto(self, near, visit);
}

function nodeChildrenOfNonLeafInto(self: Node, near: u32 | null, visit: (a: Node) => void): void {
  switch (self.kind) {
    case NodeKind.File: {
      const file = self.value;
      const iterator = pinned(astBody(file).near(near, Stmt));
      for (let it: Stmt | null = iterator.next(Stmt); it !== null; it = iterator.next(Stmt)) visit(nodeFromAstStmtStmt(it));
      return;
    }
    case NodeKind.Expr: {
      const e = self.value;
      const kind = e.kind();
      let call: Call;
      let operand: Expr;
      let expr: Expr;
      let ty: TypeNode;
      arm3: {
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
            case ExprKindTag.ImportMeta:
            case ExprKindTag.NewTarget:
              return;
            case ExprKindTag.Template: {
              const template = kind.value;
              const iterator = pinned(template.getExprs().near(near, Expr));
              for (let it: Expr | null = iterator.next(Expr); it !== null; it = iterator.next(Expr)) visit(nodeFromExprExpr(it));
              return;
            }
            case ExprKindTag.TaggedTemplate: {
              const call = kind.value;
              visit(nodeFromExprExpr(call.callee()));
              const iterator = pinned(call.typeArgs().near(near, TypeNode));
              for (let it: TypeNode | null = iterator.next(TypeNode); it !== null; it = iterator.next(TypeNode)) {
                visit(nodeFromTyTypeNode(it));
              }
              const it = call.template();
              if (it !== null) visit(nodeFromExprExpr(it));
              return;
            }
            case ExprKindTag.Array: {
              const elements = kind.value;
              const iterator = pinned(elements.near(near, Expr));
              for (let it: Expr | null = iterator.next(Expr); it !== null; it = iterator.next(Expr)) {
                if (it.isMissing()) continue;
                visit(nodeFromExprExpr(it));
              }
              return;
            }
            case ExprKindTag.Object: {
              const props = kind.value;
              const iterator = pinned(props.near(near, Prop));
              for (let it: Prop | null = iterator.next(Prop); it !== null; it = iterator.next(Prop)) visit(nodeFromDeclProp(it));
              return;
            }
            case ExprKindTag.Fn: {
              const func = kind.value;
              visit(nodeFromDeclFunc(func));
              return;
            }
            case ExprKindTag.Class: {
              const class_ = kind.value;
              visit(nodeFromDeclClass(class_));
              return;
            }
            case ExprKindTag.Dot:
              visit(nodeFromExprExpr(kind.obj));
              return;
            case ExprKindTag.Index: {
              const { obj, index } = kind;
              visit(nodeFromExprExpr(obj));
              visit(nodeFromExprExpr(index));
              return;
            }
            case ExprKindTag.Call:
              call = kind.value;
              break;
            case ExprKindTag.New:
              call = kind.value;
              break;
            case ExprKindTag.Unary:
              operand = kind.operand;
              break arm2;
            case ExprKindTag.Spread:
              operand = kind.value;
              break arm2;
            case ExprKindTag.Await:
              operand = kind.value;
              break arm2;
            case ExprKindTag.AsConst:
              operand = kind.value;
              break arm2;
            case ExprKindTag.NonNull:
              operand = kind.value;
              break arm2;
            case ExprKindTag.Binary: {
              const { left, right } = kind;
              visit(nodeFromExprExpr(left));
              visit(nodeFromExprExpr(right));
              return;
            }
            case ExprKindTag.Assign: {
              const { target, value } = kind;
              visit(nodeFromExprExpr(target));
              visit(nodeFromExprExpr(value));
              return;
            }
            case ExprKindTag.Cond: {
              const { test, yes, no } = kind;
              visit(nodeFromExprExpr(test));
              visit(nodeFromExprExpr(yes));
              visit(nodeFromExprExpr(no));
              return;
            }
            case ExprKindTag.Yield: {
              const value = kind.value;
              if (value !== null) {
                visit(nodeFromExprExpr(value));
                return;
              }
              return;
            }
            case ExprKindTag.As: {
              const { expr: expr2, ty: ty2 } = kind;
              if (e.isAngleBracketAssertion()) {
                visit(nodeFromTyTypeNode(ty2));
                visit(nodeFromExprExpr(expr2));
                return;
              }
              const { expr: expr3, ty: ty3 } = kind;
              expr = expr3;
              ty = ty3;
              break arm3;
            }
            case ExprKindTag.Satisfies: {
              const { expr: expr2, ty: ty2 } = kind;
              expr = expr2;
              ty = ty2;
              break arm3;
            }
            case ExprKindTag.Instantiation: {
              const { expr, typeArgs } = kind;
              visit(nodeFromExprExpr(expr));
              const iterator = pinned(typeArgs.near(near, TypeNode));
              for (let it: TypeNode | null = iterator.next(TypeNode); it !== null; it = iterator.next(TypeNode)) {
                visit(nodeFromTyTypeNode(it));
              }
              return;
            }
            case ExprKindTag.Jsx: {
              const jsx = kind.value;
              const it = jsx.tag();
              if (it !== null) visit(nodeFromExprExpr(it));
              const iterator = pinned(jsx.typeArgs().near(near, TypeNode));
              for (let it: TypeNode | null = iterator.next(TypeNode); it !== null; it = iterator.next(TypeNode)) {
                visit(nodeFromTyTypeNode(it));
              }
              const jsxIterator = pinned(jsx.attrs().near(near, Prop));
              for (let it: Prop | null = jsxIterator.next(Prop); it !== null; it = jsxIterator.next(Prop)) visit(nodeFromDeclProp(it));
              const iterator2 = pinned(jsx.children().near(near, Expr));
              for (let it: Expr | null = iterator2.next(Expr); it !== null; it = iterator2.next(Expr)) {
                if (it.isMissing()) continue;
                visit(nodeFromExprExpr(it));
              }
              const closeTag = jsx.closeTag();
              if (closeTag !== null) visit(nodeFromExprExpr(closeTag));
              return;
            }
            case ExprKindTag.ImportCall: {
              const iterator = pinned(kind.args.near(near, Expr));
              for (let it: Expr | null = iterator.next(Expr); it !== null; it = iterator.next(Expr)) {
                if (it.isMissing()) continue;
                visit(nodeFromExprExpr(it));
              }
              return;
            }
          }
          visit(nodeFromExprExpr(call.callee()));
          const iterator = pinned(call.typeArgs().near(near, TypeNode));
          for (let it: TypeNode | null = iterator.next(TypeNode); it !== null; it = iterator.next(TypeNode)) visit(nodeFromTyTypeNode(it));
          const callIterator = pinned(call.args().near(near, Expr));
          for (let it: Expr | null = callIterator.next(Expr); it !== null; it = callIterator.next(Expr)) visit(nodeFromExprExpr(it));
          return;
        }
        visit(nodeFromExprExpr(operand));
        return;
      }
      visit(nodeFromExprExpr(expr));
      visit(nodeFromTyTypeNode(ty));
      return;
      break;
    }
    case NodeKind.Stmt: {
      const s = self.value;
      const kind = s.kind();
      let e: Expr;
      let left: Stmt;
      let expr: Expr;
      let body: Stmt;
      arm2: {
        switch (kind.kind) {
          case StmtKindTag.Empty:
          case StmtKindTag.Debugger:
          case StmtKindTag.Break:
          case StmtKindTag.Continue:
          case StmtKindTag.ImportEquals:
          case StmtKindTag.ExportAsNamespace:
            return;
          case StmtKindTag.ExportStar: {
            const importAttributes = s.importAttributes();
            const all: Lasting<ImportAttributes[]> = importAttributes !== null ? [importAttributes] : [];
            for (const part of all) {
              for (const it of part.entries().each(Prop)) {
                const it2 = it.value();
                if (it2 === null) continue;
                visit(nodeFromExprExpr(it2));
              }
            }
            return;
          }
          case StmtKindTag.Expr:
            e = kind.value;
            break;
          case StmtKindTag.Throw:
            e = kind.value;
            break;
          case StmtKindTag.ExportDefault:
            e = kind.value;
            break;
          case StmtKindTag.ExportAssign:
            e = kind.value;
            break;
          case StmtKindTag.Return: {
            const e = kind.value;
            if (e !== null) {
              visit(nodeFromExprExpr(e));
              return;
            }
            return;
          }
          case StmtKindTag.Var: {
            const declarations = kind.value;
            const iterator = pinned(declarations.near(near, VarDecl));
            for (let it: VarDecl | null = iterator.next(VarDecl); it !== null; it = iterator.next(VarDecl)) visit(nodeFromStmtVarDecl(it));
            return;
          }
          case StmtKindTag.Fn: {
            const func = kind.value;
            visit(nodeFromDeclFunc(func));
            return;
          }
          case StmtKindTag.Class: {
            const class_ = kind.value;
            visit(nodeFromDeclClass(class_));
            return;
          }
          case StmtKindTag.Interface: {
            const interface_ = kind.value;
            const iterator = pinned(interface_.typeParams().near(near, TypeParam));
            for (let it: TypeParam | null = iterator.next(TypeParam); it !== null; it = iterator.next(TypeParam)) {
              visit(nodeFromDeclTypeParam(it));
            }
            const iterator2 = pinned(interface_.extends().near(near, TypeNode));
            for (let it: TypeNode | null = iterator2.next(TypeNode); it !== null; it = iterator2.next(TypeNode)) {
              visit(nodeFromTyTypeNode(it));
            }
            const iterator3 = pinned(interface_.members().near(near, Member));
            for (let it: Member | null = iterator3.next(Member); it !== null; it = iterator3.next(Member)) visit(nodeFromDeclMember(it));
            return;
          }
          case StmtKindTag.TypeAlias: {
            const alias = kind.value;
            const iterator = pinned(alias.typeParams().near(near, TypeParam));
            for (let it: TypeParam | null = iterator.next(TypeParam); it !== null; it = iterator.next(TypeParam)) {
              visit(nodeFromDeclTypeParam(it));
            }
            visit(nodeFromTyTypeNode(alias.ty()));
            return;
          }
          case StmtKindTag.Enum: {
            const iterator = pinned(kind.value.members().near(near, EnumMember));
            for (let it: EnumMember | null = iterator.next(EnumMember); it !== null; it = iterator.next(EnumMember)) {
              visit(nodeFromDeclEnumMember(it));
            }
            return;
          }
          case StmtKindTag.Module: {
            const module = kind.value;
            const iterator = pinned(module.innermost().body().near(near, Stmt));
            for (let it: Stmt | null = iterator.next(Stmt); it !== null; it = iterator.next(Stmt)) visit(nodeFromAstStmtStmt(it));
            return;
          }
          case StmtKindTag.If: {
            const { test, yes } = kind;
            const no = kind.no;
            visit(nodeFromExprExpr(test));
            visit(nodeFromAstStmtStmt(yes));
            if (no !== null) visit(nodeFromAstStmtStmt(no));
            return;
          }
          case StmtKindTag.For: {
            const init = kind.init;
            const test = kind.test;
            const update = kind.update;
            const body2 = kind.body;
            const it: Node | null = init !== null ? head(init) : null;
            if (it !== null) visit(it);
            if (test !== null) visit(nodeFromExprExpr(test));
            if (update !== null) visit(nodeFromExprExpr(update));
            visit(nodeFromAstStmtStmt(body2));
            return;
          }
          case StmtKindTag.ForIn: {
            const { left: left2, expr: expr2, body: body2 } = kind;
            left = left2;
            expr = expr2;
            body = body2;
            break arm2;
          }
          case StmtKindTag.ForOf: {
            const { left: left2, expr: expr2, body: body2 } = kind;
            left = left2;
            expr = expr2;
            body = body2;
            break arm2;
          }
          case StmtKindTag.While: {
            const { test, body: body2 } = kind;
            visit(nodeFromExprExpr(test));
            visit(nodeFromAstStmtStmt(body2));
            return;
          }
          case StmtKindTag.DoWhile: {
            const { body: body2, test } = kind;
            visit(nodeFromAstStmtStmt(body2));
            visit(nodeFromExprExpr(test));
            return;
          }
          case StmtKindTag.Block: {
            const statements = kind.value;
            const iterator = pinned(statements.near(near, Stmt));
            for (let it: Stmt | null = iterator.next(Stmt); it !== null; it = iterator.next(Stmt)) visit(nodeFromAstStmtStmt(it));
            return;
          }
          case StmtKindTag.With: {
            const { object, body: body2 } = kind;
            visit(nodeFromExprExpr(object));
            visit(nodeFromAstStmtStmt(body2));
            return;
          }
          case StmtKindTag.Switch: {
            const { expr, cases } = kind;
            visit(nodeFromExprExpr(expr));
            const iterator = pinned(cases.near(near, Case));
            for (let it: Case | null = iterator.next(Case); it !== null; it = iterator.next(Case)) visit(nodeFromStmtCase(it));
            return;
          }
          case StmtKindTag.Try: {
            const block = kind.block;
            const param = kind.param;
            const handler = kind.handler;
            const finalizer = kind.finalizer;
            visit(nodeFromAstStmtStmt(block));
            if (param !== null) visit(nodeFromStmtVarDecl(param));
            if (handler !== null) visit(nodeFromAstStmtStmt(handler));
            if (finalizer !== null) visit(nodeFromAstStmtStmt(finalizer));
            return;
          }
          case StmtKindTag.Labeled:
            visit(nodeFromAstStmtStmt(kind.body));
            return;
          case StmtKindTag.Import: {
            const import_ = kind.value;
            const iterator = pinned(import_.named().near(near, ImportSpec));
            for (let it: ImportSpec | null = iterator.next(ImportSpec); it !== null; it = iterator.next(ImportSpec)) {
              visit(nodeFromDeclImportSpec(it));
            }
            const attributes = import_.attributes();
            const all: Lasting<ImportAttributes[]> = attributes !== null ? [attributes] : [];
            for (const part of all) {
              for (const it of part.entries().each(Prop)) {
                const it2 = it.value();
                if (it2 === null) continue;
                visit(nodeFromExprExpr(it2));
              }
            }
            return;
          }
          case StmtKindTag.ExportNamed: {
            const export_ = kind.value;
            const iterator = pinned(export_.items().near(near, ExportSpec));
            for (let it: ExportSpec | null = iterator.next(ExportSpec); it !== null; it = iterator.next(ExportSpec)) {
              visit(nodeFromDeclExportSpec(it));
            }
            const attributes = export_.attributes();
            const all: Lasting<ImportAttributes[]> = attributes !== null ? [attributes] : [];
            for (const part of all) {
              for (const it of part.entries().each(Prop)) {
                const it2 = it.value();
                if (it2 === null) continue;
                visit(nodeFromExprExpr(it2));
              }
            }
            return;
          }
        }
        visit(nodeFromExprExpr(e));
        return;
      }
      visit(head(left));
      visit(nodeFromExprExpr(expr));
      visit(nodeFromAstStmtStmt(body));
      return;
      break;
    }
    case NodeKind.Func: {
      const func = self.value;
      const iterator = pinned(func.typeParams().near(near, TypeParam));
      for (let it: TypeParam | null = iterator.next(TypeParam); it !== null; it = iterator.next(TypeParam)) {
        visit(nodeFromDeclTypeParam(it));
      }
      const it = func.thisParam();
      if (it !== null) visit(nodeFromDeclParam(it));
      const funcIterator = pinned(func.params().near(near, Param));
      for (let it: Param | null = funcIterator.next(Param); it !== null; it = funcIterator.next(Param)) visit(nodeFromDeclParam(it));
      const returnType = func.returnType();
      if (returnType !== null) visit(nodeFromTyTypeNode(returnType));
      const funcBody = func.body();
      switch (funcBody.kind) {
        case FnBodyKind.None:
          return;
        case FnBodyKind.Block: {
          const statements = funcBody.value;
          const iterator = pinned(statements.near(near, Stmt));
          for (let it: Stmt | null = iterator.next(Stmt); it !== null; it = iterator.next(Stmt)) visit(nodeFromAstStmtStmt(it));
          return;
        }
        case FnBodyKind.Expr:
          visit(nodeFromExprExpr(funcBody.value));
          return;
      }
      unreachable();
    }
    case NodeKind.Param: {
      const param = self.value;
      for (const modifier of param.modifiers().each(Modifier)) {
        const it = modifier.decorator();
        if (it === null) continue;
        visit(nodeFromExprExpr(it));
      }
      visit(nodeFromPatPat(param.pat()));
      const it = param.ty();
      if (it !== null) visit(nodeFromTyTypeNode(it));
      const paramIt = param.default();
      if (paramIt !== null) visit(nodeFromExprExpr(paramIt));
      return;
    }
    case NodeKind.TypeParam: {
      const param = self.value;
      const it = param.constraint();
      if (it !== null) visit(nodeFromTyTypeNode(it));
      const paramIt = param.default();
      if (paramIt !== null) visit(nodeFromTyTypeNode(paramIt));
      return;
    }
    case NodeKind.Pat: {
      const pat = self.value;
      const kind = pat.kind();
      switch (kind.kind) {
        case PatKindTag.Missing:
        case PatKindTag.Ident:
          return;
        case PatKindTag.Object: {
          const props = kind.value;
          const iterator = pinned(props.near(near, PatProp));
          for (let it: PatProp | null = iterator.next(PatProp); it !== null; it = iterator.next(PatProp)) visit(nodeFromPatPatProp(it));
          return;
        }
        case PatKindTag.Array: {
          const elements = kind.value;
          const iterator = pinned(elements.near(near, PatElem));
          for (let it: PatElem | null = iterator.next(PatElem); it !== null; it = iterator.next(PatElem)) {
            if (it.pat() === null) continue;
            visit(nodeFromPatPatElem(it));
          }
          return;
        }
      }
      unreachable();
    }
    case NodeKind.PatProp: {
      const prop = self.value;
      const it = prop.computedKey();
      if (it !== null) visit(nodeFromExprExpr(it));
      visit(nodeFromPatPat(prop.value()));
      const propIt = prop.default();
      if (propIt !== null) visit(nodeFromExprExpr(propIt));
      return;
    }
    case NodeKind.PatElem: {
      const element = self.value;
      const it = element.pat();
      if (it !== null) visit(nodeFromPatPat(it));
      const elementIt = element.default();
      if (elementIt !== null) visit(nodeFromExprExpr(elementIt));
      return;
    }
    case NodeKind.Class: {
      const class_ = self.value;
      for (const modifier of class_.modifiers().each(Modifier)) {
        const it = modifier.decorator();
        if (it === null) continue;
        visit(nodeFromExprExpr(it));
      }
      const iterator = pinned(class_.typeParams().near(near, TypeParam));
      for (let it: TypeParam | null = iterator.next(TypeParam); it !== null; it = iterator.next(TypeParam)) {
        visit(nodeFromDeclTypeParam(it));
      }
      const it = class_.extends();
      if (it !== null) visit(nodeFromExprExpr(it));
      const iterator2 = pinned(class_.extendsArgs().near(near, TypeNode));
      for (let it: TypeNode | null = iterator2.next(TypeNode); it !== null; it = iterator2.next(TypeNode)) visit(nodeFromTyTypeNode(it));
      const iterator3 = pinned(class_.implements().near(near, TypeNode));
      for (let it: TypeNode | null = iterator3.next(TypeNode); it !== null; it = iterator3.next(TypeNode)) visit(nodeFromTyTypeNode(it));
      const iterator4 = pinned(class_.members().near(near, Member));
      for (let it: Member | null = iterator4.next(Member); it !== null; it = iterator4.next(Member)) visit(nodeFromDeclMember(it));
      return;
    }
    case NodeKind.Member: {
      const member = self.value;
      for (const modifier of member.modifiers().each(Modifier)) {
        const it = modifier.decorator();
        if (it === null) continue;
        visit(nodeFromExprExpr(it));
      }
      const it = member.computedKey();
      if (it !== null) visit(nodeFromExprExpr(it));
      const func = member.func();
      if (func !== null) visit(nodeFromDeclFunc(func));
      const ty = member.ty();
      if (ty !== null) visit(nodeFromTyTypeNode(ty));
      const init = member.init();
      if (init !== null) visit(nodeFromExprExpr(init));
      return;
    }
    case NodeKind.Prop: {
      const prop = self.value;
      const it = prop.computedKey();
      if (it !== null) visit(nodeFromExprExpr(it));
      const propIt = prop.value();
      if (propIt !== null) visit(nodeFromExprExpr(propIt));
      return;
    }
    case NodeKind.VarDecl: {
      const declaration = self.value;
      visit(nodeFromPatPat(declaration.pat()));
      const it = declaration.ty();
      if (it !== null) visit(nodeFromTyTypeNode(it));
      const init = declaration.init();
      if (init !== null) visit(nodeFromExprExpr(init));
      return;
    }
    case NodeKind.Case: {
      const case_ = self.value;
      const it = case_.test();
      if (it !== null) visit(nodeFromExprExpr(it));
      const iterator = pinned(case_.body().near(near, Stmt));
      for (let it: Stmt | null = iterator.next(Stmt); it !== null; it = iterator.next(Stmt)) visit(nodeFromAstStmtStmt(it));
      return;
    }
    case NodeKind.EnumMember: {
      const member = self.value;
      const it = member.computedKey();
      if (it !== null) visit(nodeFromExprExpr(it));
      const init = member.init();
      if (init !== null) visit(nodeFromExprExpr(init));
      return;
    }
    case NodeKind.ImportSpec:
    case NodeKind.ExportSpec:
      return;
    case NodeKind.TupleElem: {
      const element = self.value;
      visit(nodeFromTyTypeNode(element.ty()));
      return;
    }
    case NodeKind.Type: {
      const ty = self.value;
      const kind = ty.kind();
      let expr: Expr;
      let args: List<TypeNode>;
      let types: List<TypeNode>;
      let operand: TypeNode;
      arm3: {
        arm2: {
          switch (kind.kind) {
            case TypeKindTag.Error:
            case TypeKindTag.Keyword:
            case TypeKindTag.StringLit:
            case TypeKindTag.NumberLit:
            case TypeKindTag.BigIntLit:
            case TypeKindTag.BoolLit:
            case TypeKindTag.UniqueSymbol:
              return;
            case TypeKindTag.Heritage: {
              const { expr: expr2, args: args2 } = kind;
              expr = expr2;
              args = args2;
              break;
            }
            case TypeKindTag.Typeof: {
              const { expr: expr2, args: args2 } = kind;
              expr = expr2;
              args = args2;
              break;
            }
            case TypeKindTag.Ref: {
              const iterator = pinned(kind.args.near(near, TypeNode));
              for (let it: TypeNode | null = iterator.next(TypeNode); it !== null; it = iterator.next(TypeNode)) {
                visit(nodeFromTyTypeNode(it));
              }
              return;
            }
            case TypeKindTag.Import: {
              const args = kind.args;
              const importAttributes = ty.importAttributes();
              const all: Lasting<ImportAttributes[]> = importAttributes !== null ? [importAttributes] : [];
              for (const part of all) {
                for (const it of part.entries().each(Prop)) {
                  const it2 = it.value();
                  if (it2 === null) continue;
                  visit(nodeFromExprExpr(it2));
                }
              }
              const iterator = pinned(args.near(near, TypeNode));
              for (let it: TypeNode | null = iterator.next(TypeNode); it !== null; it = iterator.next(TypeNode)) {
                visit(nodeFromTyTypeNode(it));
              }
              return;
            }
            case TypeKindTag.Template:
              types = kind.value;
              break arm2;
            case TypeKindTag.Union:
              types = kind.value;
              break arm2;
            case TypeKindTag.Intersection:
              types = kind.value;
              break arm2;
            case TypeKindTag.Array:
              operand = kind.value;
              break arm3;
            case TypeKindTag.Keyof:
              operand = kind.value;
              break arm3;
            case TypeKindTag.Readonly:
              operand = kind.value;
              break arm3;
            case TypeKindTag.Unique:
              operand = kind.value;
              break arm3;
            case TypeKindTag.Tuple: {
              const elements = kind.value;
              const iterator = pinned(elements.near(near, TupleElem));
              for (let it: TupleElem | null = iterator.next(TupleElem); it !== null; it = iterator.next(TupleElem)) {
                visit(nodeFromTyTupleElem(it));
              }
              return;
            }
            case TypeKindTag.Fn: {
              const func = kind.value;
              visit(nodeFromDeclFunc(func));
              return;
            }
            case TypeKindTag.Object: {
              const members = kind.value;
              const iterator = pinned(members.near(near, Member));
              for (let it: Member | null = iterator.next(Member); it !== null; it = iterator.next(Member)) visit(nodeFromDeclMember(it));
              return;
            }
            case TypeKindTag.Cond: {
              const { check_, extends_, yes, no } = kind;
              visit(nodeFromTyTypeNode(check_));
              visit(nodeFromTyTypeNode(extends_));
              visit(nodeFromTyTypeNode(yes));
              visit(nodeFromTyTypeNode(no));
              return;
            }
            case TypeKindTag.Infer: {
              const param = kind.value;
              visit(nodeFromDeclTypeParam(param));
              return;
            }
            case TypeKindTag.Mapped: {
              const mapped = kind.value;
              visit(nodeFromDeclTypeParam(mapped.param()));
              const it = mapped.nameType();
              if (it !== null) visit(nodeFromTyTypeNode(it));
              const ty = mapped.ty();
              if (ty !== null) visit(nodeFromTyTypeNode(ty));
              return;
            }
            case TypeKindTag.IndexedAccess: {
              const { obj, index } = kind;
              visit(nodeFromTyTypeNode(obj));
              visit(nodeFromTyTypeNode(index));
              return;
            }
            case TypeKindTag.Predicate: {
              const ty = kind.ty;
              if (ty !== null) {
                visit(nodeFromTyTypeNode(ty));
                return;
              }
              return;
            }
          }
          visit(nodeFromExprExpr(expr));
          const iterator = pinned(args.near(near, TypeNode));
          for (let it: TypeNode | null = iterator.next(TypeNode); it !== null; it = iterator.next(TypeNode)) visit(nodeFromTyTypeNode(it));
          return;
        }
        const iterator = pinned(types.near(near, TypeNode));
        for (let it: TypeNode | null = iterator.next(TypeNode); it !== null; it = iterator.next(TypeNode)) visit(nodeFromTyTypeNode(it));
        return;
      }
      visit(nodeFromTyTypeNode(operand));
      return;
      break;
    }
  }
  unreachable();
}

/** The node in a `for` head: a `Var`, or the expression in a wrapper. */
function head(statement: Stmt): Node {
  "use inline";
  const e = statement.asExpr();
  if (e !== null) return { kind: NodeKind.Expr, value: e };
  return { kind: NodeKind.Stmt, value: statement };
}

/** Visits every node of `file`, in source order. */
export function walk<U extends { enter(node: Node): void; exit(node: Node): void }>(file: File, visitor: U): void {
  walkNode({ kind: NodeKind.File, value: file }, visitor);
}

/**
 * Visits `node` and everything in it, in source order. It doesn't overflow the stack, however deeply the syntax is
 * nested.
 */
export function walkNode2<U extends { enter(node: Node): void }>(node: Node, visitor: U): void {
  recurse2(node, visitor, init());
}

/**
 * Visits `node` and everything in it, in source order. It doesn't overflow the stack, however deeply the syntax is
 * nested.
 */
export function walkNode<U extends { enter(node: Node): void; exit(node: Node): void }>(node: Node, visitor: U): void {
  recurse(node, visitor, init());
}

function recurse2<V extends { enter(node: Node): void }>(node: Node, visitor: V, stack: StackCheck): void {
  if (!isSafeToRecurse(stack)) {
    walkWithoutRecursion2(node, visitor);
    return;
  }
  visitor.enter(node);
  nodeChildrenInto(node, null, child => {
    recurse2(child, visitor, stack);
  });
}

function recurse<V extends { enter(node: Node): void; exit(node: Node): void }>(node: Node, visitor: V, stack: StackCheck): void {
  if (!isSafeToRecurse(stack)) {
    walkWithoutRecursion(node, visitor);
    return;
  }
  visitor.enter(node);
  nodeChildrenInto(node, null, child => {
    recurse(child, visitor, stack);
  });
  visitor.exit(node);
}

function walkWithoutRecursion2<U extends { enter(node: Node): void }>(node: Node, visitor: U): void {
  "use cold";
  const steps = pinned(vecOf<Step>([{ kind: StepKind.Enter, value: node }]));
  while (steps.length > 0) {
    const step = steps.pop();
    if (step.kind === StepKind.Exit) {
      const node = step.value;
    } else {
      const node = step.value;
      visitor.enter(node);
      steps.push({ kind: StepKind.Exit, value: node });
      const first = steps.length;
      nodeChildrenInto(node, null, child => {
        steps.push({ kind: StepKind.Enter, value: child });
      });
      reversePart(steps.room, first, steps.length);
    }
  }
}

function walkWithoutRecursion<U extends { exit(node: Node): void; enter(node: Node): void }>(node: Node, visitor: U): void {
  "use cold";
  const steps = pinned(vecOf<Step>([{ kind: StepKind.Enter, value: node }]));
  while (steps.length > 0) {
    const step = steps.pop();
    if (step.kind === StepKind.Exit) {
      const node = step.value;
      visitor.exit(node);
    } else {
      const node = step.value;
      visitor.enter(node);
      steps.push({ kind: StepKind.Exit, value: node });
      const first = steps.length;
      nodeChildrenInto(node, null, child => {
        steps.push({ kind: StepKind.Enter, value: child });
      });
      reversePart(steps.room, first, steps.length);
    }
  }
}

const enum StepKind {
  Enter,
  Exit,
}
type Step = { readonly kind: StepKind.Enter; readonly value: Node } | { readonly kind: StepKind.Exit; readonly value: Node };

export class OfAstNodeNode {
  static hashOne(self: Node): u64 {
    "use inline";
    return partsHashOne<Node>(self, nodeNodeHash);
  }

  static eq(astNodeNode: Node, other: Node): boolean {
    "use inline";
    return nodeNodeEq(astNodeNode, other);
  }
}
