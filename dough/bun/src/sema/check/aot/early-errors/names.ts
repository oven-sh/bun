"use on demand";
"use among threads";
import { pinned } from "../../../../../rust/vec.ts";
import { KNOWN_arguments, KNOWN_await, KNOWN_eval, KNOWN_yield } from "../../../atom.ts";
import type { BoundInInArena } from "../../../bind/index.ts";
import { checkerIsInCompileBuild, isCompiledAsCommonjs } from "../compiled-file.ts";
import { DiagnosticClass } from "../diagnostic-class.ts";
import { earlyErrorOnNode } from "./sink.ts";
import { isStrictModeCode, operatorAsNameErrorClass } from "./syntax-class.ts";
import { declarationNameAt } from "../../errors-access.ts";
import { strictModeMessage } from "../../errors-grammar.ts";
import type { Checker } from "../../flow.ts";
import { checkerBound, checkerHir } from "../../index.ts";
import { ArgKind } from "../../sink.ts";
import { ExprKindTag, FLAGS_ASYNC, FLAGS_GENERATOR, StmtKindTag, fileInIsInKnownEvaluation } from "../../../hir.ts";
import {
  type FileInInArena,
  Kind,
  type Node,
  NodeDataKind,
  Part,
  ThrownSemaNodeNode,
  fileInYieldContext,
  kindIsFunctionLike,
  nodeIsSome,
  nodeToNode,
} from "../../../node.ts";
import type { FileId } from "../../../program.ts";

export function checkReservedNameEarlyErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const isRuntimeModule = checkerIsInCompileBuild(self, file) && !isCompiledAsCommonjs(self, file);
  for (const node of hir.keywordIdentifiers()) {
    if (hir.isIdentifierName(node) || hir.isAmbient(node)) continue;
    const withText = hir.withText(node);
    let code: u32;
    if (withText === KNOWN_await && isRuntimeModule && !fileInIsInKnownEvaluation(hir, hir.start(node))) {
      code = 1262;
    } else if (withText === KNOWN_await && isParameterOfAsyncArrowFunction(hir, node)) {
      code = 1359;
    } else if (withText === KNOWN_await && isInArrowParametersIn(hir, node, isAwaitContext)) {
      code = 1359;
    } else if (withText === KNOWN_yield && fileInYieldContext(hir, node)) {
      if (operatorAsNameErrorClass(self, file, node, FLAGS_GENERATOR) === DiagnosticClass.EarlyError) code = 1359;
      else continue;
    } else if (withText === KNOWN_yield && isInArrowParametersIn(hir, node, fileInYieldContext)) {
      code = 1359;
    } else {
      continue;
    }
    const name = pinned(declarationNameAt(self, file, hir.start(node)));
    earlyErrorOnNode<Node>(self, file, node, code, [{ kind: ArgKind.Bytes, value: name.bytes() }], nodeToNode);
  }
}

export function checkEvalOrArgumentsEarlyErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  for (const name of hir.keywordIdentifiers()) {
    const withText = hir.withText(name);
    if (
      (withText === KNOWN_eval || withText === KNOWN_arguments) &&
      (isClassOrImportName(hir, name) || isIndirectStoreTarget(hir, bound, name)) &&
      isStrictModeCode(self, file, name)
    ) {
      const code = strictModeMessage(self, file, hir.parent(name), [1210, 1215, 1100]);
      earlyErrorOnNode<Node>(self, file, name, code, [{ kind: ArgKind.Atom, value: hir.withText(name) }], nodeToNode);
    }
  }
}

function isParameterOfAsyncArrowFunction(hir: Pinned<FileInInArena>, name: Node): boolean {
  const parameter = hir.parent(name);
  const function_ = hir.parent(parameter);
  return (
    hir.withKind(function_) === Kind.ArrowFunction &&
    (hir.flags(function_) & FLAGS_ASYNC) !== 0 &&
    hir.isParameterWithoutParentheses(function_, parameter)
  );
}

function isAwaitContext(hir: Pinned<FileInInArena>, node: Node): boolean {
  const awaitContext = hir.awaitContext(node);
  const y = true as boolean | ThrownSemaNodeNode;
  return awaitContext instanceof ThrownSemaNodeNode
    ? y instanceof ThrownSemaNodeNode && awaitContext.error === y.error
    : !(y instanceof ThrownSemaNodeNode) && awaitContext === y;
}

function isInArrowParametersIn(hir: Pinned<FileInInArena>, node: Node, isContext: (a: Pinned<FileInInArena>, b: Node) => boolean): boolean {
  const above = hir.parent(node);
  let below: Node = node;
  let next: Node = above;
  while (nodeIsSome(next) && !kindIsFunctionLike(hir.withKind(next))) {
    if (hir.isEvaluatedText(below)) return false;
    const nextParent = hir.parent(next);
    below = next;
    next = nextParent;
  }
  return (
    hir.withKind(next) === Kind.ArrowFunction &&
    hir.data(below).kind === NodeDataKind.Param &&
    (isContext(hir, next) || isInArrowParametersIn(hir, next, isContext))
  );
}

function isClassOrImportName(hir: Pinned<FileInInArena>, name: Node): boolean {
  const declaration = hir.parent(name);
  if (hir.withName(declaration) !== name) return false;
  const data = hir.data(declaration);
  switch (data.kind) {
    case NodeDataKind.Expr: {
      const e = data.value;
      if (hir.exprs[e].kind.kind === ExprKindTag.Class) return true;
      return false;
    }
    case NodeDataKind.Stmt: {
      const s = data.value;
      const kind = hir.stmts[s].kind;
      switch (kind.kind) {
        case StmtKindTag.Class:
          return true;
        case StmtKindTag.Enum:
          return !hir.isAmbient(declaration);
        case StmtKindTag.Module: {
          const m = kind.value;
          const list = hir.modules;
          return !(list !== null ? list.all() : [])[m].isErased && !hir.isAmbient(declaration);
        }
        default:
          return false;
      }
      break;
    }
    case NodeDataKind.ImportSpec: {
      const spec = data.value;
      return !hir.importSpecs[spec].typeOnly && !hir.imports[hir.importSpecs[spec].import_].typeOnly;
    }
    case NodeDataKind.Part:
      if (data.first === Part.ImportClause || data.first === Part.NamedBindings) {
        const import_ = data.second;
        const data2 = hir.data(import_);
        if (data2.kind === NodeDataKind.Stmt) {
          const s = data2.value;
          const kind = hir.stmts[s].kind;
          if (kind.kind === StmtKindTag.Import && !hir.imports[kind.value].typeOnly) return true;
        }
        return false;
      }
      return false;
    default:
      return false;
  }
}

function isIndirectStoreTarget(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, name: Node): boolean {
  const data = hir.data(name);
  if (data.kind !== NodeDataKind.Expr) return false;
  const target = data.value;
  const withKind = hir.withKind(hir.parent(name));
  const isOperand =
    withKind === Kind.BinaryExpression || withKind === Kind.PostfixUnaryExpression || withKind === Kind.PrefixUnaryExpression;
  return bound.isStoreTarget(target) && !isOperand;
}
