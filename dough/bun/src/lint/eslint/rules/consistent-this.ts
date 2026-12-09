"use on demand";
"use among threads";
import { type Bytes, isSame, kept } from "../../../../rust/bytes.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { isModuleProgram } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import type { VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  ScopeKind,
  type SemanticSymbol,
  declarationNode as lintSemanticDeclarationNode,
  newDeclaration,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import { estreeSpan, isAssignmentTarget } from "../../utils/estree-compat.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { type BinOp, ExprTag } from "../../../sema/hir.ts";
import { type Json, jsonAsStr } from "../../../sema/json.ts";

/** Enforce consistent naming when capturing the current execution context. */
export class ConsistentThis implements Value {
  constructor(readonly aliases: Pinned<Vec<Bytes>>) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("consistent-this", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign]).varDecls().symbols();
  }

  isAlias(name: Name): boolean {
    "use inline";
    const name2 = name.bytes();
    return this.aliases.all().some(x => isSame(x, name2));
  }

  /** Returns the message for `name = value`, if it should be reported. */
  checkAssignment(name: Name, value: Expr, isCompound: boolean): Message | null {
    const isThis = value.tag() === ExprTag.This;
    if (this.isAlias(name)) return !isThis || isCompound ? ALIAS_NOT_ASSIGNED_TO_THIS : null;
    return isThis ? UNEXPECTED_ALIAS : null;
  }

  static new(options: Lasting<Json[]>): ConsistentThis {
    const aliases = pinned(new Vec<Bytes>());
    for (const option of options) {
      const str = jsonAsStr(option);
      if (str === null) continue;
      aliases.push(kept(str));
    }
    return new ConsistentThis(aliases.length === 0 ? vecOf([letters("that")]) : aliases);
  }

  onExpr(e: Expr, cx: Pinned<Cx<ConsistentThis>>): void {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Assign) {
      const op = kind.op !== 255 ? (kind.op as BinOp) : null;
      const { target, value } = kind;
      const name = target.asIdent();
      if (name !== null) {
        const message = this.checkAssignment(name, value, op !== null);
        if (message !== null && !(op === null && isAssignmentTarget(e))) cx.report(e, message).data("name", name).drop();
      }
    }
  }

  onVarDecl(declaration: VarDecl, cx: Pinned<Cx<ConsistentThis>>): void {
    const init = declaration.init();
    if (init !== null) {
      const name = declaration.pat().asIdent();
      if (name !== null) {
        const message = this.checkAssignment(name, init, false);
        if (message !== null) cx.report(declaration, message).data("name", name).drop();
      }
    }
  }

  /** ESLint's `checkWasAssigned`. */
  onSymbol(symbol: SemanticSymbol, cx: Pinned<Cx<ConsistentThis>>): void {
    if (!this.isAlias(symbol.getName())) return;
    const scope = symbol.scope();
    switch (scope.kind()) {
      case ScopeKind.Global:
        break;
      case ScopeKind.Module:
        if (!isModuleProgram(cx.base.file)) return;
        break;
      case ScopeKind.Function: {
        const scopeNode = scope.node();
        if (!(scopeNode.kind === NodeKind.Func && !scopeNode.value.isArrow() && scopeNode.value.hasBody())) return;
        break;
      }
      default:
        return;
    }
    const file = symbol.file;
    const variable = symbol.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const found = all.some(item => {
      const declaration = newDeclaration(file, item);
      const declarationNode = lintSemanticDeclarationNode(declaration);
      return declarationNode !== null && declarationNode.kind === NodeKind.VarDecl && declarationNode.value.init() !== null;
    });
    let holds: boolean = found;
    if (!holds) {
      const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
      const list = referenceList(symbol.file).all.all();
      holds = ofVariable.some(x => {
        const it = new Reference(symbol.file, list[x]);
        return it.scope().eq2(scope) && isAssignmentOfThis(it);
      });
    }
    if (holds) return;
    const symbolFile = symbol.file;
    const symbolVariable = symbol.variable();
    const decls: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
    for (const decl of decls) {
      const span = spanOfDefinition(newDeclaration(symbolFile, decl));
      if (span === null) continue;
      cx.report(span, ALIAS_NOT_ASSIGNED_TO_THIS).data("name", symbol.getName()).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const ALIAS_NOT_ASSIGNED_TO_THIS: Message = Message.new("aliasNotAssignedToThis", "Designated alias '{{name}}' is not assigned to 'this'.");
const UNEXPECTED_ALIAS: Message = Message.new("unexpectedAlias", "Unexpected alias '{{name}}' for 'this'.");

/** The range of ESLint's `def.node`. */
function spanOfDefinition(declaration: Declaration): Span | null {
  if (declaration.kind === DeclarationTag.ImportDefault) {
    const import_ = declaration.value;
    const ident = import_.default();
    if (ident === null) return null;
    return ident.span();
  }
  if (declaration.kind === DeclarationTag.ImportNamespace) return declaration.value.namespaceSpan();
  const declarationNode = lintSemanticDeclarationNode(declaration);
  return declarationNode !== null ? estreeSpan(declarationNode) : null;
}

/** True for `alias = this`, including when the alias is part of a destructuring pattern. */
function isAssignmentOfThis(reference: Reference): boolean {
  const write = reference.writeExpr();
  if (write === null) return false;
  if (write.tag() !== ExprTag.This) return false;
  const parent = write.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === ExprKindTag.Assign && kind.op === 255 && !isAssignmentTarget(parent2)) return true;
  }
  return false;
}
