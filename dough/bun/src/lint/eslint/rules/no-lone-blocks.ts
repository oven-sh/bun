"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import type { List } from "../../ast/index.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { commentsIn } from "../../tokens/index.ts";
import { FnKind, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unnecessary nested blocks. */
export class NoLoneBlocks implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-lone-blocks", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Block]);
  }

  static new(given: Lasting<Json[]>): NoLoneBlocks {
    return new NoLoneBlocks();
  }

  onStmt(block: Stmt, cx: Pinned<Cx<NoLoneBlocks>>): void {
    // A `with` statement has the same tag.
    const body = block.asBlock();
    if (body === null) return;
    // Fast path: most blocks are the body of an `if`, a loop or a `try` statement.
    const parent = block.parent();
    if (parent.kind === NodeKind.Stmt) {
      const parent2 = parent.value;
      if (parent2.tag() !== StmtTag.Block && !(cx.base.file.language.isOxlint && body.isEmpty(Stmt))) return;
    }
    noLoneBlocksCheck(block, body, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const REDUNDANT_BLOCK: Message = Message.new("redundantBlock", "Block is redundant.");
const REDUNDANT_NESTED_BLOCK: Message = Message.new("redundantNestedBlock", "Nested block is redundant.");

/** `list.len() == 1`, without counting a long list once per element. */
function hasOne(list: List<Stmt>): boolean {
  "use inline";
  const rest = pinned(list.iter());
  return rest.next(Stmt) !== null && rest.next(Stmt) === null;
}

/** True if a statement directly in `body` declares something in the block's scope. */
function hasBlockLevelBinding(body: List<Stmt>): boolean {
  // An exported declaration, which is an error here, is in an `ExportNamedDeclaration`.
  const found = body.some(Stmt, statement => {
    if (statement.isExported()) return false;
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Var) {
      const decls = kind.value;
      const varDecl = decls.first(VarDecl);
      return varDecl !== null && varDecl.varKind() !== VarKind.Var;
    }
    if (kind.kind === StmtKindTag.Class) return true;
    return false;
  });
  if (found) return true;
  const bodyFound = body.some(Stmt, statement => {
    if (statement.isExported()) return false;
    const kind = statement.kind();
    return kind.kind === StmtKindTag.Fn && kind.value.hasBody() && nodeScope({ kind: NodeKind.Stmt, value: statement }).isStrict();
  });
  return bodyFound;
}

/**
 * oxlint 1.87's rule. It reports every empty block that isn't part of a `try` statement or a loop body, and a block in
 * a function body only if both have exactly one statement.
 */
function checkAsOxlint(block: Stmt, body: List<Stmt>, cx: Pinned<Cx<NoLoneBlocks>>): void {
  const parent = block.parent();
  let siblings: List<Stmt> | null;
  if (parent.kind === NodeKind.Stmt) {
    siblings = parent.value.asBlock();
  } else {
    if (parent.kind === NodeKind.Func && parent.value.kind() === FnKind.StaticBlock) siblings = parent.value.bodyStatements();
    else siblings = null;
  }
  const message = siblings !== null ? REDUNDANT_NESTED_BLOCK : REDUNDANT_BLOCK;
  if (body.isEmpty(Stmt)) {
    const isNeeded = parent.kind === NodeKind.Stmt && (parent.value.tag() === StmtTag.Try || parent.value.isLoop());
    if (!isNeeded && commentsIn(cx.base.file, block).next() === null) cx.report(block, message).drop();
    return;
  }
  const isLone = parent.kind === NodeKind.File ? true : parent.kind === NodeKind.Case ? !hasOne(parent.value.body()) : siblings !== null;
  let holds = isLone;
  if (holds) {
    const found = body.some(Stmt, it => {
      const kind = it.kind();
      const holds =
        kind.kind === StmtKindTag.Var
          ? !it.isExported() && isSomeAnd(kind.value.first(VarDecl), varDecl => varDecl.varKind() !== VarKind.Var)
          : kind.kind === StmtKindTag.Class || kind.kind === StmtKindTag.Fn
            ? !it.isExported()
            : false;
      return holds;
    });
    holds = !found;
  }
  let holds2 = holds;
  if (!holds2) {
    if (siblings !== null) {
      holds2 = hasOne(siblings);
    } else if (parent.kind === NodeKind.Func && siblings === null) {
      const func = parent.value;
      const statements = func.bodyStatements();
      if (statements !== null) {
        const start = block.span().start;
        holds2 = hasOne(body) && statements.after(start, Stmt) === null;
        if (holds2) {
          const before = statements.before(start);
          holds2 = before === null || before.directive() !== null;
        }
      } else {
        holds2 = false;
      }
    } else {
      holds2 = false;
    }
  }
  if (holds2) cx.report(block, message).drop();
}

/** `block` has the statements `body`. */
function noLoneBlocksCheck(block: Stmt, body: List<Stmt>, cx: Pinned<Cx<NoLoneBlocks>>): void {
  "use noinline";
  if (cx.base.file.language.isOxlint) {
    checkAsOxlint(block, body, cx);
    return;
  }
  // Whether it's in a block, which includes a function body, and whether it's the only statement there.
  let isNested: boolean;
  const parent = block.parent();
  let isOnlyChild: boolean;
  switch (parent.kind) {
    case NodeKind.Stmt: {
      const parent2 = parent.value;
      const siblings = parent2.asBlock();
      if (siblings !== null) {
        isNested = true;
        isOnlyChild = hasOne(siblings);
      } else {
        return;
      }
      break;
    }
    case NodeKind.Func: {
      const func = parent.value;
      const list = func.bodyStatements();
      isNested = true;
      isOnlyChild = list !== null && hasOne(list);
      break;
    }
    case NodeKind.File:
      isNested = false;
      isOnlyChild = false;
      break;
    case NodeKind.Case: {
      const case_ = parent.value;
      if (!hasOne(case_.body())) {
        isNested = false;
        isOnlyChild = false;
        break;
      }
      return;
    }
    default:
      return;
  }
  if (!isOnlyChild && cx.base.file.language.ecmaVersion >= 2015 && hasBlockLevelBinding(body)) return;
  cx.report(block, isNested ? REDUNDANT_NESTED_BLOCK : REDUNDANT_BLOCK).drop();
}
