"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAncestors } from "../../ast/node.ts";
import { type Stmt, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  DECLARATION_KINDS_IMPORT_BINDING,
  DeclarationTag,
  Reference,
  ScopeKind,
  SemanticSymbol,
  newDeclaration,
  nodeDeclaredSymbols,
  nodeScope,
  referenceList,
  topLevelScope,
  variables,
} from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import { getStaticPropertyName, isConfiguredGlobal, memberObject } from "../../utils/ast-utils.ts";
import { estreeSpan, isAssignmentTarget } from "../../utils/estree-compat.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow assigning to imported bindings. */
export class NoImportAssign implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-import-assign", Kind.Problem).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Import]);
  }

  static new(given: Lasting<Json[]>): NoImportAssign {
    return new NoImportAssign();
  }

  start(given: File): boolean | null | undefined {
    return null;
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoImportAssign, boolean | null>>): void {
    const file = cx.base.file;
    if (cx.state === null) {
      const all = variables(file).list.all();
      let state: boolean = false;
      for (let item = 0; item < all.length; item++) {
        if ((all[item].kinds & DECLARATION_KINDS_IMPORT_BINDING) === 0) continue;
        const it = SemanticSymbol.at(file, item >>> 0);
        if (it.hasWrites() || it.declarationCount() > 1) {
          state = true;
          break;
        }
      }
      cx.state = state;
    }
    const looksAtAll = cx.state;
    if (looksAtAll) {
      for (const variable of nodeDeclaredSymbols({ kind: NodeKind.Stmt, value: stmt }).all()) noImportAssignCheck(variable, cx);
      return;
    }
    // Only a namespace's members are left to check.
    const stmtImport = stmt.asImport();
    const namespace = stmtImport !== null ? stmtImport.namespace() : null;
    if (namespace === null) return;
    const parent = stmt.parent();
    const scope = parent.kind === NodeKind.File ? topLevelScope(parent.value) : nodeScope({ kind: NodeKind.Stmt, value: stmt });
    const variable = scope.getName(namespace.name);
    if (variable !== null) noImportAssignCheck(variable, cx);
  }
}

const READONLY: Message = Message.new("readonly", "'{{name}}' is read-only.");
const READONLY_MEMBER: Message = Message.new("readonlyMember", "The members of '{{name}}' are read-only.");

/** ESLint's `isOperandOfMutationUnaryOperator`. */
function isOperandOfMutationUnaryOperator(e: Expr): boolean {
  const parent = e.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (
      kind.kind === ExprKindTag.Unary &&
      (kind.op === UnOp.PreInc ||
        kind.op === UnOp.PreDec ||
        kind.op === UnOp.PostInc ||
        kind.op === UnOp.PostDec ||
        kind.op === UnOp.Delete)
    )
      return true;
  }
  return false;
}

/** ESLint's `isArgumentOfWellKnownMutationFunction`. */
function isArgumentOfWellKnownMutationFunction(id: Expr): boolean {
  const idParent = id.parent();
  if (idParent.kind !== NodeKind.Expr) return false;
  const parent = idParent.value;
  const kind = parent.kind();
  if (kind.kind !== ExprKindTag.Call) return false;
  const call = kind.value;
  const args = call.args().first(Expr);
  if (!(args !== null && args.eq2(id))) return false;
  const callee = call.callee();
  const objectNode = memberObject(callee);
  if (objectNode === null) return false;
  const object = objectNode.asIdent();
  if (object === null) return false;
  const property = getStaticPropertyName(callee);
  if (property === null) return false;
  const bytes = object.bytes();
  if (isText(bytes, "Object")) {
    const x = cowDeref_U8s(property);
    if (
      isText(x, "assign") ||
      isText(x, "defineProperty") ||
      isText(x, "defineProperties") ||
      isText(x, "freeze") ||
      isText(x, "setPrototypeOf")
    ) {
    } else {
      return false;
    }
  } else if (isText(bytes, "Reflect")) {
    const x = cowDeref_U8s(property);
    if (!(isText(x, "defineProperty") || isText(x, "deleteProperty") || isText(x, "set") || isText(x, "setPrototypeOf"))) return false;
  } else {
    return false;
  }
  const variable = nodeScope({ kind: NodeKind.Expr, value: objectNode }).resolveName(object);
  return variable !== null ? variable.scope().kind() === ScopeKind.Global : isConfiguredGlobal(id.file, object.bytes());
}

/** ESLint's `isMemberWrite`. */
function isMemberWrite(id: Expr): boolean {
  const parent = id.parent();
  const x =
    parent.kind === NodeKind.Expr &&
    memberObject(parent.value)?.eq2(id) === true &&
    (isAssignmentTarget(parent.value) || isOperandOfMutationUnaryOperator(parent.value));
  return x || isArgumentOfWellKnownMutationFunction(id);
}

/** ESLint's `getWriteNode`. */
function getWriteNode(reference: Reference): Span {
  const iterator = pinned(nodeAncestors(reference.node()));
  for (let node = iterator.next(); node !== null; node = iterator.next()) {
    if (node.kind === NodeKind.Expr) {
      const e = node.value;
      const tag = e.tag();
      if (tag === ExprTag.Unary || tag === ExprTag.Call) return e.span();
      if (tag === ExprTag.Assign && !isAssignmentTarget(e)) {
        // A default value in a pattern doesn't count.
        return e.span();
      }
    } else if (node.kind === NodeKind.Stmt) {
      const s = node.value;
      const tag = s.tag();
      if (tag === StmtTag.ForIn || tag === StmtTag.ForOf) return s.span();
    }
  }
  // `import type { A } from "a"; const A: A = 0`: the annotation is part of the `Identifier`.
  const id = reference.node();
  if (id.kind === NodeKind.Pat) return estreeSpan(id);
  return reference.span();
}

/** oxlint reports at the name, or at the member that's written to. */
function oxlintReportSpan(reference: Reference): Span {
  const expr = reference.expr();
  const id = expr !== null && !reference.isWrite() ? expr : null;
  const node = id !== null ? id.parent() : null;
  if (node !== null && node.kind === NodeKind.Expr) {
    const parent = node.value;
    const expr = memberObject(parent);
    if (expr === null || id === null ? expr === null && id === null : expr.eq2(id)) return parent.span();
  }
  return reference.span();
}

/** `variable` is a symbol that an import declares. */
function noImportAssignCheck(variable: SemanticSymbol, cx: Pinned<Cx<NoImportAssign, boolean | null>>): void {
  const file = variable.file;
  const variable2 = variable.variable();
  const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
  const shouldCheckMembers = all.some(x => {
    const it = newDeclaration(file, x);
    return it.kind === DeclarationTag.ImportNamespace;
  });
  if (!shouldCheckMembers && !variable.hasWrites()) return;
  // `[a = 0] = b` writes to `a` twice.
  let previous: u32 | null = null;
  const isOxlint = cx.base.file.language.isOxlint;
  const ofVariable = referenceList(variable.file).ofVariable(variable.index);
  const list = referenceList(variable.file).all.all();
  for (const item of ofVariable) {
    const reference = new Reference(variable.file, list[item]);
    const start = reference.ident().start;
    const old = previous;
    previous = start;
    if (old === start) continue;
    // `import type { A } from "a"; const A = 0`: for oxlint a declaration isn't an assignment.
    if (isOxlint && reference.isInit()) continue;
    let message: Message;
    if (reference.isWrite()) {
      message = READONLY;
    } else {
      if (shouldCheckMembers && isSomeAnd(reference.expr(), expr => isMemberWrite(expr))) message = READONLY_MEMBER;
      else continue;
    }
    const reportSpan = isOxlint ? oxlintReportSpan(reference) : getWriteNode(reference);
    cx.report(reportSpan, message).data("name", reference.getName()).drop();
  }
}
