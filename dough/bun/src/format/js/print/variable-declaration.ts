"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { group, hardLineBreak, inIndent, softLineBreakOrSpace, space } from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { AstNodesKind } from "../ast-nodes.ts";
import { FormatSeparatedIter2, formatSeparatedIterNext_AstListIterStmtVarDeclStmtVarDecl } from "../builders.ts";
import { stmtForInit, stmtForLeft } from "../fields.ts";
import { OptionalSemicolon } from "./semicolon.ts";
import { AssignmentLikeKind, assignmentLikeFmt } from "../utils/assignment-like.ts";
import { FormatSuppressedNode } from "../utils/suppressed.ts";
import { HtmlRoot, TrailingSeparator, flavorIsOxfmt } from "../../options.ts";
import { Modifier } from "../../../lint/ast/decl.ts";
import type { Iter, List } from "../../../lint/ast/index.ts";
import { type Stmt, StmtTag, VarDecl } from "../../../lint/ast/stmt.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";
import { FLAGS_AMBIENT, VarKind } from "../../../sema/hir.ts";

/** The keyword and the space after it. */
function varKindText(kind: VarKind): string {
  "use inline";
  switch (kind) {
    case VarKind.Var:
      return "var ";
    case VarKind.Let:
      return "let ";
    case VarKind.Const:
      return "const ";
    case VarKind.Using:
      return "using ";
    default:
      return "await using ";
  }
}

/** `for (;;) var a = 1, b = 2;`: oxfmt doesn't put each variable on its own line. */
function forLoopBodyIsPrintedLikeItsHead(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** `const a = 1, b = 2;` */
export function writeVariableDeclaration(statement: Stmt, declarations: List<VarDecl>, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  // The keyword is stored on each declarator.
  const varDecl = declarations.first(VarDecl);
  if (varDecl === null) {
    new FormatSuppressedNode(statement.span()).fmt(f);
    return;
  }
  const kind = varDecl.varKind();
  // `semicolon` is false in the head of a loop.
  let semicolon: boolean;
  const parent = statement.parent();
  let isInForLoop: boolean;
  if (parent.kind === NodeKind.File && f.options().inHtml.root === HtmlRoot.SvelteStatement) {
    semicolon = false;
    isInForLoop = false;
  } else if (!statement.modifiers().isEmpty(Modifier) && statement.isExported()) {
    semicolon = statement.isDefaultExport();
    isInForLoop = false;
  } else if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    const tag = parent2.tag();
    if (tag === StmtTag.For) {
      semicolon = stmtForInit(parent2)?.eq(statement) !== true;
      isInForLoop = true;
    } else if (tag === StmtTag.ForIn || tag === StmtTag.ForOf) {
      semicolon = stmtForLeft(parent2)?.eq(statement) !== true;
      isInForLoop = true;
    } else {
      semicolon = true;
      isInForLoop = false;
    }
  } else {
    semicolon = true;
    isInForLoop = false;
  }
  const isParentForLoop = isInForLoop && (!semicolon || forLoopBodyIsPrintedLikeItsHead(f));
  if (statement.modifiers().some(Modifier, modifier => modifier.flag() === FLAGS_AMBIENT)) write(f, "declare", space());
  const content = varKindText(kind);
  const content2 = new FormatVariableDeclarators(declarations, isParentForLoop);
  const content3 = semicolon ? new OptionalSemicolon() : null;
  // Everything that can break in `const a = b;` is in the declarator's group, which fits if and only if a group
  // around this fits.
  if (f.isQuiet() && declarations.getLen(VarDecl) === 1) {
    const varDecl = declarations.first(VarDecl);
    if (varDecl !== null && varDecl.init() !== null) {
      write(f, content, content2, content3);
      return;
    }
  }
  group<[string, FormatVariableDeclarators, OptionalSemicolon | null]>([content, content2, content3]).fmt(f);
}

class FormatVariableDeclarators implements Value {
  constructor(
    readonly declarations: List<VarDecl>,
    readonly isParentForLoop: boolean,
  ) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const length = this.declarations.getLen(VarDecl);
    if (length === 1 && f.isQuiet()) {
      write(f, this.declarations.first(VarDecl));
      return;
    }
    const found = this.declarations.some(VarDecl, declaration => declaration.init() !== null);
    const formatSeparator = !this.isParentForLoop && found ? hardLineBreak() : softLineBreakOrSpace();
    const declarators = pinned(
      FormatSeparatedIter2.new<Pinned<Iter<VarDecl>>, VarDecl>(this.declarations.iter(), ",").withTrailingSeparator(
        TrailingSeparator.Disallowed,
      ),
    );
    const firstDeclarator = declarators.iteratorNext(VarDecl);
    if (firstDeclarator === null) return;
    if (length === 1) {
      const varDecl = this.declarations.first(VarDecl);
      let holds: boolean;
      if (varDecl !== null) {
        // Only oxfmt has dangling comments here: the ones that stay after the `=`. They don't count.
        const comments = f.comments().ofNode({ kind: AstNodesKind.VariableDeclarator, value: varDecl });
        holds = !comments.leading.isEmpty() || !comments.trailing.isEmpty();
      } else {
        holds = false;
      }
      if (!holds) {
        firstDeclarator.fmt(f);
        return;
      }
    }
    inIndent(f, f2 => {
      firstDeclarator.fmt(f2);
      if (length > 1) formatSeparator.fmt(f2);
      const room2 = pinned(f2.joinWith(formatSeparator));
      room2.entries(declarators, formatSeparatedIterNext_AstListIterStmtVarDeclStmtVarDecl);
    });
  }
}

/** `a = 1` */
export function writeVariableDeclarator(declarator: VarDecl, f: Pinned<IrFormatterFormatter>): void {
  assignmentLikeFmt({ kind: AssignmentLikeKind.VariableDeclarator, value: declarator }, f);
}
