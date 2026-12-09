"use on demand";
"use among threads";
import { BindingStability, BindingTag } from "../../../bind/runtime.ts";
import { DiagnosticClass } from "../diagnostic-class.ts";
import type { Checker } from "../../flow.ts";
import { checkerBound, checkerHir } from "../../index.ts";
import { DIRECTIVE_IN_FUNCTION, type ExprId, type Flags, StmtKindTag, hasBodyNode } from "../../../hir.ts";
import { fileInIsStrictNamespace } from "../../../hir/runtime-syntax.ts";
import { Kind, type Node, NodeDataKind, nodeIsSome } from "../../../node.ts";
import type { FileId } from "../../../program.ts";

export function isStrictModeCode(self: Checker, file: FileId, node: Node): boolean {
  const hir = checkerHir(self, file);
  const class_ = hir.getContainingClassExcludingClassDecorators(node);
  if (hir.isStrict || nodeIsSome(class_)) return true;
  const function_ = hir.functionOf(hir.getContainingFunction(node));
  const isInStrictFunction = function_ < hir.fns.length && hir.fns[function_].isStrict;
  const isStrictNamespace = (ancestor: Node): boolean => {
    const data = hir.data(ancestor);
    if (data.kind === NodeDataKind.Stmt) {
      const statement = data.value;
      const kind = hir.stmts[statement].kind;
      if (kind.kind === StmtKindTag.Module && fileInIsStrictNamespace(hir, kind.value)) return true;
      return false;
    }
    return false;
  };
  return isInStrictFunction || nodeIsSome(hir.findAncestor(node, isStrictNamespace));
}

export function isErasedSyntax(self: Checker, file: FileId, node: Node): boolean {
  const hir = checkerHir(self, file);
  const isErased = (ancestor: Node): boolean => {
    const data = hir.data(ancestor);
    if (data.kind === NodeDataKind.Type || data.kind === NodeDataKind.TypeParam) return true;
    const withKind = hir.withKind(ancestor);
    if (withKind === Kind.InterfaceDeclaration || withKind === Kind.TypeAliasDeclaration) return true;
    const at = hir.functionOf(ancestor);
    return at < hir.fns.length && !hasBodyNode(hir.fns[at]);
  };
  return hir.isAmbient(node) || nodeIsSome(hir.findAncestor(node, isErased));
}

export function earlyErrorClass(self: Checker, file: FileId, node: Node): DiagnosticClass {
  "use inline";
  if (isErasedSyntax(self, file, node)) return DiagnosticClass.TypeScriptGrammar;
  return DiagnosticClass.EarlyError;
}

export function operatorAsNameErrorClass(self: Checker, file: FileId, name: Node, modifier: Flags): DiagnosticClass {
  const hir = checkerHir(self, file);
  const function_ = hir.parent(name);
  const isOwnName =
    hir.withKind(function_) === Kind.FunctionExpression &&
    hir.withName(function_) === name &&
    (hir.flags(function_) & modifier) >>> 0 !== modifier;
  if (isOwnName) return DiagnosticClass.TypeScriptGrammar;
  return earlyErrorClass(self, file, name);
}

export function functionDirectiveErrorClass(self: Checker, file: FileId): DiagnosticClass {
  if ((checkerHir(self, file).rareSyntax & DIRECTIVE_IN_FUNCTION) !== 0) return DiagnosticClass.EarlyError;
  return DiagnosticClass.TypeScriptGrammar;
}

export function strictModeErrorClass(self: Checker, file: FileId, node: Node): DiagnosticClass {
  "use inline";
  if (isStrictModeCode(self, file, node)) return earlyErrorClass(self, file, node);
  return DiagnosticClass.TypeScriptGrammar;
}

export function namesMemberOfContainer(self: Checker, file: FileId, name: ExprId): boolean {
  const bound = checkerBound(self, file);
  if (!bound.runtime.isComputed()) return false;
  const binding = bound.binding(name);
  return binding.kind === BindingTag.Symbol && bound.bindingStability(binding.value) === BindingStability.ContainerMember;
}
