"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { unreachable } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { sortSliceByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { AST_KIND_NAMES, astNodesKind } from "../ast-nodes.ts";
import { Marker, type Options, OwnerKind, Placement, attach } from "./index.ts";
import { AttachContext } from "./surrounding-nodes.ts";
import { CommentsComment, type NodeOrName, NodeOrNameKind } from "../../../lint/ast/comments.ts";
import { nodeSpan } from "../../../lint/ast/node.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";
import type { File } from "../../../lint/runner.ts";

/**
 * Writes one line per comment with its span and its owner, plus one line per node that's ignored by a comment another
 * node owns.
 */
export function list(file: File, castParens: Lasting<u32[]>, options: Options, out: Pinned<Buf>): void {
  const attached = pinned(attach(file, castParens, options));
  const cx = pinned(AttachContext.new(file, castParens, options));
  const lines = pinned(new Vec<[u32, Pinned<Buf>]>());
  const end = file.hir.comments.length;
  const all = attached.attachments.all();
  const count = Math.min(end, all.length);
  for (let i = 0; i < count; i++) {
    const comment = new CommentsComment(file, i);
    const attachment = all[i];
    if (attachment.marker === Marker.InIgnoredNode) continue;
    const owner = attachment.owner;
    let name: string | null;
    switch (owner.kind) {
      case OwnerKind.Node: {
        const node = owner.value;
        const at = astNodesKind(node);
        name = at < AST_KIND_NAMES.length ? AST_KIND_NAMES[at] : null;
        break;
      }
      case OwnerKind.Name:
        name = "Name";
        break;
      case OwnerKind.CastParens:
        name = "ParenthesizedExpression";
        break;
    }
    const name3 = name ?? "";
    const span = cx.spanOf(owner);
    const attachmentPlacement = attachment.placement;
    let placement: string;
    switch (attachmentPlacement) {
      case Placement.Leading:
        placement = "L";
        break;
      case Placement.Trailing:
        placement = "T";
        break;
      default:
        placement = "D";
        break;
    }
    const attachmentMarker = attachment.marker as Marker;
    let marker: string;
    switch (attachmentMarker) {
      case Marker.None:
      case Marker.InIgnoredNode:
      case Marker.ClosingFragment:
        marker = "-";
        break;
      case Marker.CommentBeforeArrow:
        marker = "commentBeforeArrow";
        break;
      case Marker.Implements:
        marker = "implements";
        break;
      case Marker.Extends:
        marker = "extends";
        break;
      default:
        marker = "mixins";
        break;
    }
    const unignore = attachment.isUnignored ? " unignore" : "";
    const line = pinned(new Buf());
    const commentSpan = comment.span();
    const start = commentSpan.start;
    const span2 = comment.span();
    line.addShort(0x2043n, 2);
    line.addDigits(start);
    line.push(32);
    line.addDigits(span2.end);
    line.push(32);
    line.addText(placement);
    line.push(32);
    line.addText(name3);
    line.push(32);
    line.addDigits(span.start);
    line.push(32);
    line.addDigits(span.end);
    line.push(32);
    line.addText(marker);
    line.addText(unignore);
    lines.push([comment.span().start, line]);
  }
  // The nodes that the parser recorded, to debug a wrong owner.
  const fileEnd = file.hir.comments.length;
  for (let i = 0; i < fileEnd; i++) {
    const comment = new CommentsComment(file, i);
    const describe = (node: NodeOrName | null): string => {
      if (node === null) return "-";
      if (node !== null && node.kind === NodeOrNameKind.Name) {
        const start = node.value;
        return `name@${start}`;
      }
      if (!(node !== null && node.kind === NodeOrNameKind.Node)) unreachable();
      const node2 = node.value;
      let kind: string;
      switch (node2.kind) {
        case NodeKind.File:
          kind = "File";
          break;
        case NodeKind.Expr:
          kind = "Expr";
          break;
        case NodeKind.Stmt:
          kind = "Stmt";
          break;
        case NodeKind.Type:
          kind = "Type";
          break;
        case NodeKind.Pat:
          kind = "Pat";
          break;
        case NodeKind.PatProp:
          kind = "PatProp";
          break;
        case NodeKind.PatElem:
          kind = "PatElem";
          break;
        case NodeKind.Func:
          kind = "Func";
          break;
        case NodeKind.Param:
          kind = "Param";
          break;
        case NodeKind.TypeParam:
          kind = "TypeParam";
          break;
        case NodeKind.Class:
          kind = "Class";
          break;
        case NodeKind.Member:
          kind = "Member";
          break;
        case NodeKind.Prop:
          kind = "Prop";
          break;
        case NodeKind.VarDecl:
          kind = "VarDecl";
          break;
        case NodeKind.Case:
          kind = "Case";
          break;
        case NodeKind.EnumMember:
          kind = "EnumMember";
          break;
        case NodeKind.ImportSpec:
          kind = "ImportSpec";
          break;
        case NodeKind.ExportSpec:
          kind = "ExportSpec";
          break;
        case NodeKind.TupleElem:
          kind = "TupleElem";
          break;
      }
      const span = nodeSpan(node2);
      const start = span.start;
      const span2 = nodeSpan(node2);
      return `${kind}@${start}..${span2.end}`;
    };
    const span = comment.span();
    const start = span.start;
    const prevTokenEnd = comment.prevTokenEnd();
    const nextTokenStart = comment.nextTokenStart();
    const enclosingNode = comment.enclosingNode();
    const line = `P ${start} tokens ${prevTokenEnd}..${nextTokenStart} enclosing ${describe(enclosingNode !== null ? { kind: NodeOrNameKind.Node, value: enclosingNode } : null)} preceding ${describe(comment.precedingNode())} following ${describe(comment.followingNode())}`;
    lines.push([comment.span().start, Buf.ofText(line)]);
  }
  for (const owner of attached.ignoredNodes.all()) {
    let name: string | null;
    switch (owner.kind) {
      case OwnerKind.Node: {
        const node = owner.value;
        const at = astNodesKind(node);
        name = at < AST_KIND_NAMES.length ? AST_KIND_NAMES[at] : null;
        break;
      }
      case OwnerKind.Name:
        name = "Name";
        break;
      case OwnerKind.CastParens:
        name = "ParenthesizedExpression";
        break;
    }
    const name3 = name ?? "";
    const span = cx.spanOf(owner);
    const line = pinned(new Buf());
    line.addShort(0x2049n, 2);
    line.addText(name3);
    line.push(32);
    line.addDigits(span.start);
    line.push(32);
    line.addDigits(span.end);
    lines.push([span.start, line]);
  }
  sortSliceByKey<[u32, Pinned<Buf>], u32>(lines.all(), line => line[0], u32Cmp);
  const bufs = lines.all();
  for (const [, line] of bufs) {
    out.add(line.bytes());
    out.push(10);
  }
}
