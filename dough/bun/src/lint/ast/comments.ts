"use on demand";
"use among threads";
import { type Bytes, cut } from "../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { searchBy } from "../../../rust/vec.ts";
import { ch } from "dough";
import { EnumMember, ExportSpec, ImportSpec, Member, Param, Prop, TypeParam } from "./decl.ts";
import { Expr } from "./expr.ts";
import { slice } from "./index.ts";
import {
  nodeFromAstStmtStmt,
  nodeFromDeclEnumMember,
  nodeFromDeclExportSpec,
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
} from "./node.ts";
import { Pat, PatElem, PatProp } from "./pat.ts";
import { Case, Stmt, VarDecl } from "./stmt.ts";
import { TupleElem, TypeNode } from "./ty.ts";
import type { Node } from "./walk.ts";
import type { File } from "../runner.ts";
import { Span } from "../span.ts";
import { Comment, type NodeOrName as HirNodeOrName, NodeOrNameKind as HirNodeOrNameKind } from "../../sema/hir.ts";
import { type NodeData, NodeDataKind } from "../../sema/node.ts";

export function getValueOfNodeOrName(nodeOrName: NodeOrName): Node {
  switch (nodeOrName.kind) {
    case NodeOrNameKind.Node:
      return nodeOrName.value;
    default:
      unreachable();
  }
}

/** A `//` or `/* * /` comment. */
export class CommentsComment implements Value {
  constructor(
    readonly file: File,
    readonly id: u32,
  ) {}

  raw(): Comment {
    "use inline";
    const at = this.id;
    return at < this.file.hir.comments.length ? this.file.hir.comments[at] : MISSING;
  }

  span(): Span {
    "use inline";
    const raw = this.raw();
    return Span.new(raw.pos, raw.end);
  }

  /** The source text, including the `//` or the `/*` and `* /`. */
  text(): Bytes {
    return slice(this.file, this.span());
  }

  /** The text between `/*` and `* /`, or after `//`, `<!--` or `-->`. */
  content(): Bytes {
    const text = this.text();
    if (
      (text.length >= 4 &&
        text[0] === ch("/") &&
        text[1] === ch("*") &&
        text[text.length - 2] === ch("*") &&
        text[text.length - 1] === ch("/")) ||
      (text.length >= 2 && text[0] === ch("/") && text[1] === ch("/")) ||
      (text.length >= 4 && text[0] === ch("<") && text[1] === ch("!") && text[2] === ch("-") && text[3] === ch("-")) ||
      (text.length >= 3 && text[0] === ch("-") && text[1] === ch("-") && text[2] === ch(">"))
    ) {
      const content =
        text.length >= 4 &&
        text[0] === ch("/") &&
        text[1] === ch("*") &&
        text[text.length - 2] === ch("*") &&
        text[text.length - 1] === ch("/")
          ? cut(text, 2, text.length - 2)
          : text.length >= 2 && text[0] === ch("/") && text[1] === ch("/")
            ? cut(text, 2)
            : text.length >= 4 && text[0] === ch("<") && text[1] === ch("!") && text[2] === ch("-") && text[3] === ch("-")
              ? cut(text, 4)
              : text.length >= 3 && text[0] === ch("-") && text[1] === ch("-") && text[2] === ch(">")
                ? cut(text, 3)
                : unreachable();
      return content;
    }
    return text;
  }

  /** `// comment` */
  isLine(): boolean {
    return !this.raw().isBlock;
  }

  /** `/* comment * /` */
  isBlock(): boolean {
    return this.raw().isBlock;
  }

  /** A block comment that spans more than one line. */
  isMultilineBlock(): boolean {
    return this.raw().isMultiline;
  }

  /** True if there's a line break between the comment and the token or comment before it. */
  hasNewlineBefore(): boolean {
    return this.raw().hasNewlineBefore;
  }

  /** True if there's a line break between the comment and the token or comment after it. */
  hasNewlineAfter(): boolean {
    return this.raw().hasNewlineAfter;
  }

  /** End of the previous token, or 0 if there is none. */
  prevTokenEnd(): u32 {
    return this.raw().prevTokenEnd;
  }

  /** Start of the next token, or the length of the text if there is none. */
  nextTokenStart(): u32 {
    return this.raw().nextTokenStart;
  }

  nodeOrName(raw: HirNodeOrName): NodeOrName | null {
    switch (raw.kind) {
      case HirNodeOrNameKind.None:
        return null;
      case HirNodeOrNameKind.Node: {
        const data = raw.value;
        const node = nodeFromData(this.file, data);
        return node !== null ? { kind: NodeOrNameKind.Node, value: node } : null;
      }
      case HirNodeOrNameKind.Name: {
        const start = raw.value;
        return { kind: NodeOrNameKind.Name, value: start };
      }
    }
  }

  /** The smallest node that contains the comment. `null` at the top level of the file. */
  enclosingNode(): Node | null {
    const enclosingNode2 = this.raw().enclosingNode;
    if (enclosingNode2.kind === HirNodeOrNameKind.Node) {
      const data = enclosingNode2.value;
      return nodeFromData(this.file, data);
    }
    return null;
  }

  /** The closest child of the enclosing node that ends before the comment. */
  precedingNode(): NodeOrName | null {
    return this.nodeOrName(this.raw().precedingNode);
  }

  /** The closest child of the enclosing node that starts after the comment. */
  followingNode(): NodeOrName | null {
    return this.nodeOrName(this.raw().followingNode);
  }
}

export const enum NodeOrNameKind {
  Node,
  /** An identifier or a literal key, identified by its start offset. */
  Name,
}
export type NodeOrName =
  { readonly kind: NodeOrNameKind.Node; readonly value: Node } | { readonly kind: NodeOrNameKind.Name; readonly value: u32 };

function nodeFromData(file: File, data: NodeData): Node | null {
  switch (data.kind) {
    case NodeDataKind.Expr:
      return nodeFromExprExpr(Expr.new(file, data.value));
    case NodeDataKind.Stmt:
      return nodeFromAstStmtStmt(Stmt.new(file, data.value));
    case NodeDataKind.Type:
      return nodeFromTyTypeNode(TypeNode.new(file, data.value));
    case NodeDataKind.Pat:
      return nodeFromPatPat(Pat.new(file, data.value));
    case NodeDataKind.PatProp:
      return nodeFromPatPatProp(PatProp.new(file, data.value));
    case NodeDataKind.PatElem:
      return nodeFromPatPatElem(PatElem.new(file, data.value));
    case NodeDataKind.Param:
      return nodeFromDeclParam(Param.new(file, data.value));
    case NodeDataKind.TypeParam:
      return nodeFromDeclTypeParam(TypeParam.new(file, data.value));
    case NodeDataKind.Member:
      return nodeFromDeclMember(Member.new(file, data.value));
    case NodeDataKind.Prop:
      return nodeFromDeclProp(Prop.new(file, data.value));
    case NodeDataKind.VarDecl:
      return nodeFromStmtVarDecl(VarDecl.new(file, data.value));
    case NodeDataKind.Case:
      return nodeFromStmtCase(Case.new(file, data.value));
    case NodeDataKind.EnumMember:
      return nodeFromDeclEnumMember(EnumMember.new(file, data.value));
    case NodeDataKind.ImportSpec:
      return nodeFromDeclImportSpec(ImportSpec.new(file, data.value));
    case NodeDataKind.ExportSpec:
      return nodeFromDeclExportSpec(ExportSpec.new(file, data.value));
    case NodeDataKind.TupleElem:
      return nodeFromTyTupleElem(TupleElem.new(file, data.value));
    default:
      return null;
  }
}

const MISSING: Comment = new Comment(
  /* pos */ 0,
  /* end */ 0,
  /* prevTokenEnd */ 0,
  /* nextTokenStart */ 0,
  /* isBlock */ false,
  /* isMultiline */ false,
  /* hasNewlineBefore */ false,
  /* hasNewlineAfter */ false,
  /* enclosingNode */ { kind: HirNodeOrNameKind.None },
  /* precedingNode */ { kind: HirNodeOrNameKind.None },
  /* followingNode */ { kind: HirNodeOrNameKind.None },
);

/**
 * Trims the trailing `;` off the `span` of a statement or class member, along with any whitespace and comments
 * before it.
 */
export function withoutSemicolon(self: File, span: Span): Span {
  if (span.isEmpty()) return span;
  const at = span.end - 1;
  if (!(at < self.hir.text.length && self.hir.text[at] === ch(";"))) return span;
  const semicolon = (span.end - 1) >>> 0;
  const detached = self.hir.detachedSemicolons;
  const index = searchBy(detached, x => {
    return orderOf(x[0], semicolon);
  });
  if (!(index instanceof ThrownUsize)) return Span.new(span.start, Math.max(detached[index][1], span.start));
  return Span.new(span.start, semicolon);
}

export function comment(self: File, id: u32): CommentsComment {
  return new CommentsComment(self, id);
}

export function commentCount(self: File): usize {
  return self.hir.comments.length;
}
