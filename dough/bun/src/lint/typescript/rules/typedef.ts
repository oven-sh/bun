"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { type Func, type Member, Param } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAncestors, nodeParent } from "../../ast/node.ts";
import { type Pat, PatTag } from "../../ast/pat.ts";
import { StmtTag, type VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { identifierKey } from "./parameter-properties.ts";
import { ExprTag, FLAGS_ABSTRACT, FLAGS_ACCESSOR, FnKind, MemberKind, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require type annotations in certain places. */
export class Typedef implements Value {
  constructor(
    readonly arrayDestructuring: boolean,
    readonly arrowParameter: boolean,
    readonly memberVariableDeclaration: boolean,
    readonly objectDestructuring: boolean,
    readonly parameter: boolean,
    readonly propertyDeclaration: boolean,
    readonly variableDeclaration: boolean,
    readonly variableDeclarationIgnoreFunction: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("typedef", Kind.Suggestion).deprecated();
  }

  static get ON(): Pinned<On> {
    return On.new().withPats([PatTag.Array, PatTag.Object]).withExprs([ExprTag.Array, ExprTag.Object]).funcs().getMembers().varDecls();
  }

  static report(cx: Pinned<Cx<Typedef>>, location: Span, name: Name | null): void {
    if (name !== null) cx.report(location, EXPECTED_TYPEDEF_NAMED).data("name", name).drop();
    else cx.report(location, EXPECTED_TYPEDEF).drop();
  }

  isVariableDeclarationIgnoreFunction(node: Expr): boolean {
    "use inline";
    return this.variableDeclarationIgnoreFunction && node.tag() === ExprTag.Fn;
  }

  /** An `ObjectPattern` or an `ArrayPattern` in a declaration. */
  checkBindingPattern(node: Pat, cx: Pinned<Cx<Typedef>>): void {
    if (node.tag() === PatTag.Array) {
      const parent = node.parent();
      if (parent.kind === NodeKind.Param && parent.value.isRest() && parent.value.ty() !== null) return;
    }
    if (
      !hasTypeAnnotation(node) &&
      !isForOfStatementContext({ kind: NodeKind.Pat, value: node }) &&
      !isAncestorHasTypeAnnotation({ kind: NodeKind.Pat, value: node })
    ) {
      Typedef.report(cx, patternSpan(node), null);
    }
  }

  /** An `ObjectPattern` or an `ArrayPattern` in an assignment. */
  checkAssignmentPattern(node: Expr, cx: Pinned<Cx<Typedef>>): void {
    if (!node.isAssignmentTarget()) return;
    // An assignment that's itself part of a pattern is an `AssignmentPattern`.
    if (node.tag() === ExprTag.Array) {
      const parent = node.parent();
      if (parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Assign && !parent.value.isAssignmentTarget()) return;
    }
    if (
      !isForOfStatementContext({ kind: NodeKind.Expr, value: node }) &&
      !isAncestorHasTypeAnnotation({ kind: NodeKind.Expr, value: node })
    ) {
      Typedef.report(cx, node.span(), null);
    }
  }

  checkParameters(node: Func, cx: Pinned<Cx<Typedef>>): void {
    switch (node.kind()) {
      case FnKind.Arrow:
        if (!this.arrowParameter) return;
        break;
      case FnKind.Decl:
      case FnKind.Expr:
      case FnKind.Method:
      case FnKind.Getter:
      case FnKind.Setter:
      case FnKind.Constructor:
        if (!(this.parameter && node.hasBody())) return;
        break;
      default:
        return;
    }
    const thisParam = node.thisParam();
    const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
    const iterator: Pinned<Iter<Param>> = node.params().intoIter();
    for (const param of all) {
      if (param.ty() !== null) continue;
      if (param.isParameterProperty()) {
        Typedef.report(cx, param.span(), null);
        continue;
      }
      const isIdentifier = param.default() === null && !param.isRest();
      const ident = param.pat().asIdent();
      const name = ident !== null && isIdentifier ? ident : null;
      Typedef.report(cx, param.spanWithoutModifiers(), name);
    }
    for (let param: Param | null = iterator.next(Param); param !== null; param = iterator.next(Param)) {
      if (param.ty() !== null) continue;
      if (param.isParameterProperty()) {
        Typedef.report(cx, param.span(), null);
        continue;
      }
      const isIdentifier = param.default() === null && !param.isRest();
      const ident = param.pat().asIdent();
      const name: Name | null = ident !== null && isIdentifier ? ident : null;
      Typedef.report(cx, param.spanWithoutModifiers(), name);
    }
  }

  checkMember(node: Member, cx: Pinned<Cx<Typedef>>): void {
    switch (node.kind()) {
      case MemberKind.IndexSignature:
        if (this.propertyDeclaration) {
          const func = node.func();
          if (func !== null && func.returnType() === null) {
            Typedef.report(cx, node.span(), null);
            return;
          }
          return;
        }
        break;
      case MemberKind.Property:
        if (node.ty() !== null) return;
        if (node.isSignature()) {
          if (this.propertyDeclaration) {
            Typedef.report(cx, node.span(), identifierKey(node));
            return;
          }
          return;
        }
        if ((node.flags() & (FLAGS_ABSTRACT | FLAGS_ACCESSOR)) === 0) {
          // The others are a `TSAbstractPropertyDefinition` and an `AccessorProperty`.
          if (this.memberVariableDeclaration) {
            const init = node.init();
            if (!(init !== null && this.isVariableDeclarationIgnoreFunction(init))) {
              Typedef.report(cx, node.span(), identifierKey(node));
              return;
            }
          }
          return;
        }
        break;
    }
  }

  checkVariableDeclarator(node: VarDecl, cx: Pinned<Cx<Typedef>>): void {
    const id = node.pat();
    if (
      node.ty() !== null ||
      (id.tag() === PatTag.Array && !this.arrayDestructuring) ||
      (id.tag() === PatTag.Object && !this.objectDestructuring)
    )
      return;
    const init = node.init();
    if (init !== null && this.isVariableDeclarationIgnoreFunction(init)) return;
    // A `catch` parameter isn't a `VariableDeclarator`.
    const parent = node.parent();
    if (parent.kind !== NodeKind.Stmt) return;
    const declaration = parent.value;
    let tag = declaration.tag() !== StmtTag.Var;
    if (!tag) {
      const parent = declaration.parent();
      done2: {
        if (parent.kind === NodeKind.Stmt) {
          const parent2 = parent.value;
          const tag2 = parent2.tag();
          if (tag2 === StmtTag.ForOf || tag2 === StmtTag.ForIn) {
            tag = true;
            break done2;
          }
        }
        tag = false;
      }
    }
    if (tag) return;
    Typedef.report(cx, node.span(), id.asIdent());
  }

  static new(options: Lasting<Json[]>): Typedef {
    const options2 = optionsObject(options, 0);
    return new Typedef(
      /* arrayDestructuring */ objectBoolOr(options2, "arrayDestructuring", false),
      /* arrowParameter */ objectBoolOr(options2, "arrowParameter", false),
      /* memberVariableDeclaration */ objectBoolOr(options2, "memberVariableDeclaration", false),
      /* objectDestructuring */ objectBoolOr(options2, "objectDestructuring", false),
      /* parameter */ objectBoolOr(options2, "parameter", false),
      /* propertyDeclaration */ objectBoolOr(options2, "propertyDeclaration", false),
      /* variableDeclaration */ objectBoolOr(options2, "variableDeclaration", false),
      /* variableDeclarationIgnoreFunction */ objectBoolOr(options2, "variableDeclarationIgnoreFunction", false),
    );
  }

  narrow(given: File): On {
    let on: Pinned<On> = On.new();
    if (this.arrayDestructuring) on = on.withPats([PatTag.Array]).withExprs([ExprTag.Array]);
    if (this.objectDestructuring) on = on.withPats([PatTag.Object]).withExprs([ExprTag.Object]);
    if (this.arrowParameter || this.parameter) on = on.funcs();
    if (this.memberVariableDeclaration || this.propertyDeclaration) on = on.getMembers();
    if (this.variableDeclaration) on = on.varDecls();
    return on.copy();
  }

  onExpr(node: Expr, cx: Pinned<Cx<Typedef>>): void {
    this.checkAssignmentPattern(node, cx);
  }

  onPat(node: Pat, cx: Pinned<Cx<Typedef>>): void {
    this.checkBindingPattern(node, cx);
  }

  onFunc(node: Func, cx: Pinned<Cx<Typedef>>): void {
    this.checkParameters(node, cx);
  }

  onMember(node: Member, cx: Pinned<Cx<Typedef>>): void {
    this.checkMember(node, cx);
  }

  onVarDecl(node: VarDecl, cx: Pinned<Cx<Typedef>>): void {
    this.checkVariableDeclarator(node, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const EXPECTED_TYPEDEF: Message = Message.new("expectedTypedef", "Expected a type annotation.");
const EXPECTED_TYPEDEF_NAMED: Message = Message.new("expectedTypedefNamed", "Expected {{name}} to have a type annotation.");

/**
 * The `typeAnnotation` of an `ObjectPattern` or an `ArrayPattern`. That of `...[a]: T` belongs to
 * the `RestElement`.
 */
function hasTypeAnnotation(pattern: Pat): boolean {
  const parent = pattern.parent();
  if (parent.kind === NodeKind.VarDecl) {
    const declarator = parent.value;
    return declarator.ty() !== null;
  }
  if (parent.kind === NodeKind.Param) {
    const param = parent.value;
    return !param.isRest() && param.ty() !== null;
  }
  return false;
}

/** The range of an `ObjectPattern` or an `ArrayPattern` in a declaration. */
function patternSpan(pattern: Pat): Span {
  const parent = pattern.parent();
  if (parent.kind === NodeKind.Param) {
    const param = parent.value;
    if (!param.isRest()) return param.bindingSpan();
  }
  return pattern.span();
}

/** `node` is a pattern, in a declaration or in an assignment. */
function isForOfStatementContext(node: Node): boolean {
  let current = node;
  for (;;) {
    const node = nodeParent(current);
    let node2: Node;
    matched: {
      switch (node.kind) {
        case NodeKind.VarDecl: {
          const declarator = node.value;
          const declaratorParent = declarator.parent();
          if (declaratorParent.kind === NodeKind.Stmt) {
            const declaration = declaratorParent.value;
            if (declaration.tag() === StmtTag.Var) {
              const declarationParent = declaration.parent();
              if (declarationParent.kind === NodeKind.Stmt) {
                const parent = declarationParent.value;
                if (parent.tag() === StmtTag.ForOf) return true;
              }
              return false;
            }
          }
          return false;
        }
        case NodeKind.PatElem: {
          const element = node.value;
          if (element.default() === null && !element.isRest()) {
            // An element with a default is in an `AssignmentPattern`, and a rest element is in a
            // `RestElement`.
            node2 = element.parent();
            break matched;
          }
          break;
        }
        case NodeKind.PatProp: {
          const property = node.value;
          if (property.default() === null && !property.isRest()) {
            node2 = property.parent();
            break matched;
          }
          break;
        }
        case NodeKind.Expr: {
          const parent = node.value;
          if (parent.tag() === ExprTag.Array) {
            node2 = { kind: NodeKind.Expr, value: parent };
            break matched;
          }
          break;
        }
        case NodeKind.Prop: {
          const property = node.value;
          if (property.kind() !== PropKind.Spread) {
            node2 = property.parent();
            break matched;
          }
          break;
        }
        case NodeKind.Stmt: {
          const parent = node.value;
          return parent.tag() === StmtTag.ForOf;
        }
      }
      return false;
    }
    current = node2;
  }
}

function isAncestorHasTypeAnnotation(node: Node): boolean {
  const iterator = pinned(nodeAncestors(node));
  let found: boolean = false;
  for (let ancestor = iterator.next(); ancestor !== null; ancestor = iterator.next()) {
    if (ancestor.kind === NodeKind.Pat && hasTypeAnnotation(ancestor.value)) {
      found = true;
      break;
    }
  }
  return found;
}
