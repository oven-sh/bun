"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { isAscii } from "../../../rust/highway.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { searchBy } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { u32Cmp } from "../../common/answers.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { ATOM_NONE, type SemaAtom } from "../atom.ts";
import {
  Chain,
  type Expr,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FAR_IN_BRACKETS,
  fileInIdAt,
  fileInIdAt2,
  fileInTemplateTexts,
} from "../hir.ts";
import type { FileInGrowable, FileInInArena } from "../node.ts";

export function equalsMemberKey(memberKey: MemberKey, memberKey2: MemberKey): boolean {
  switch (memberKey.kind) {
    case MemberKeyKind.Name:
      return memberKey2.kind === MemberKeyKind.Name && memberKey.value === memberKey2.value;
    case MemberKeyKind.PrivateName:
      return memberKey2.kind === MemberKeyKind.PrivateName && memberKey.value === memberKey2.value;
    case MemberKeyKind.Computed:
      return memberKey2.kind === MemberKeyKind.Computed && memberKey.value === memberKey2.value;
  }
}

export function getValueOfMemberKey(memberKey: MemberKey): u32 {
  switch (memberKey.kind) {
    case MemberKeyKind.Name:
    case MemberKeyKind.PrivateName:
    case MemberKeyKind.Computed:
      return memberKey.value;
  }
}

export type ExprFlags = u8;

export class TemplatePart implements Value {
  constructor(
    readonly cooked: SemaAtom | null,
    readonly raw: SemaAtom,
  ) {}
}

export const enum MemberKeyKind {
  Name,
  PrivateName,
  Computed,
}
export type MemberKey =
  | { readonly kind: MemberKeyKind.Name; readonly value: SemaAtom }
  | { readonly kind: MemberKeyKind.PrivateName; readonly value: SemaAtom }
  | { readonly kind: MemberKeyKind.Computed; readonly value: ExprId };

export function kindFlags(kind: ExprKind): ExprFlags {
  "use inline";
  switch (kind.kind) {
    case ExprKindTag.Dot:
      return chainFlags(kind.chain);
    case ExprKindTag.Index:
      return EXPR_FLAGS_BRACKET_ACCESS | chainFlags(kind.chain);
    case ExprKindTag.PrivateIdentifier:
      return EXPR_FLAGS_PRIVATE_NAME;
    default:
      return 0;
  }
}

function chainFlags(chain: Chain): ExprFlags {
  "use inline";
  if (chain === Chain.Start) return EXPR_FLAGS_OPTIONAL_CHAIN_LINK;
  return 0;
}

export function fileInExprFlags_Growable(self: FileInGrowable, e: ExprId): ExprFlags {
  "use inline";
  return e < self.exprFlags.length ? self.exprFlags.room[e] : 0;
}

export function fileInExprFlags(self: Pinned<FileInInArena>, e: ExprId): ExprFlags {
  return e < self.exprFlags.length ? self.exprFlags[e] : 0;
}

export function fileInTemplateParts_Growable(self: FileInGrowable, template: ExprId): Lasting<TemplatePart[]> {
  const starts = self.templatePartStarts;
  const at = searchBy(starts.all(), x => u32Cmp(x[0], template));
  if (!!(at instanceof ThrownUsize)) return [];
  const first = starts.room[at][1];
  const len = fileInTemplatePartCount(self, template);
  const to = first + len;
  return first <= to && to <= self.templateParts.length ? subarray(self.templateParts.room, first, to) : [];
}

export function fileInTemplateParts(self: Pinned<FileInInArena>, template: ExprId): Lasting<TemplatePart[]> {
  const starts = self.templatePartStarts;
  const all: Lasting<[u32, u32][]> = starts !== null ? starts.all() : [];
  const at = searchBy(all, x => u32Cmp(x[0], template));
  if (!!(at instanceof ThrownUsize)) return [];
  const first: usize = (starts !== null ? starts.all() : [])[at][1];
  const len = fileInTemplatePartCount_InArena(self, template);
  const to = first + len;
  return first <= to && to <= self.templateParts.length ? subarray(self.templateParts, first, to) : [];
}

function fileInTemplatePartCount(self: FileInGrowable, template: ExprId): usize {
  const exprKind = template < self.exprs.length ? self.exprs.room[template].kind : null;
  if (exprKind !== null && exprKind.kind === ExprKindTag.Template) return exprKind.exprs.len + 1;
  return 1;
}

function fileInTemplatePartCount_InArena(self: Pinned<FileInInArena>, template: ExprId): usize {
  "use inline";
  const exprKind = template < self.exprs.length ? self.exprs[template].kind : null;
  if (exprKind !== null && exprKind.kind === ExprKindTag.Template) return exprKind.exprs.len + 1;
  return 1;
}

export function fileInMemberKey(self: Pinned<FileInInArena>, e: ExprId): [ExprId, MemberKey] | null {
  if (e >= self.exprs.length) return null;
  const kind = self.exprs[e].kind;
  switch (kind.kind) {
    case ExprKindTag.Dot: {
      const { obj, name } = kind;
      if ((fileInExprFlags(self, e) & EXPR_FLAGS_PRIVATE_NAME) === EXPR_FLAGS_PRIVATE_NAME) {
        return [obj, { kind: MemberKeyKind.PrivateName, value: name }];
      }
      return [kind.obj, { kind: MemberKeyKind.Name, value: kind.name }];
    }
    case ExprKindTag.Index:
      return [kind.obj, fileInIndexMemberKey(self, kind.index)];
    default:
      return null;
  }
}

export function fileInWrittenKind(self: Pinned<FileInInArena>, e: ExprId): ExprKind {
  "use inline";
  const kind = self.exprs[e].kind;
  if (kind.kind === ExprKindTag.Dot && kind.nameBeforeEnd === FAR_IN_BRACKETS) {
    const { obj, chain } = kind;
    const index = (e - 1) >>> 0;
    return { kind: ExprKindTag.Index, obj, index, chain };
  }
  return kind;
}

export function fileInCheckedKind(self: Pinned<FileInInArena>, e: ExprId): ExprKind {
  "use inline";
  const kind = self.exprs[e].kind;
  if (kind.kind === ExprKindTag.Dot && kind.nameBeforeEnd === FAR_IN_BRACKETS && !self.isJs) return fileInWrittenKind(self, e);
  return kind;
}

export function fileInIsWrittenInBrackets(self: Pinned<FileInInArena>, e: ExprId): boolean {
  "use inline";
  return (fileInExprFlags(self, e) & EXPR_FLAGS_BRACKET_ACCESS) !== 0;
}

export function fileInIndexMemberKey_Growable(self: FileInGrowable, index: ExprId): MemberKey {
  const exprKind = index < self.exprs.length ? self.exprs.room[index].kind : null;
  if (exprKind !== null && exprKind.kind === ExprKindTag.String) {
    const text = exprKind.value;
    return { kind: MemberKeyKind.Name, value: text };
  }
  if (exprKind !== null && exprKind.kind === ExprKindTag.Template) {
    const exprs = exprKind.exprs;
    if (exprs.isEmpty()) return { kind: MemberKeyKind.Name, value: fileInIdAt2(self, fileInTemplateTexts(self, exprs), 0) };
  }
  return { kind: MemberKeyKind.Computed, value: index };
}

export function fileInIndexMemberKey(self: Pinned<FileInInArena>, index: ExprId): MemberKey {
  const exprKind = index < self.exprs.length ? self.exprs[index].kind : null;
  if (exprKind !== null && exprKind.kind === ExprKindTag.String) {
    const text = exprKind.value;
    return { kind: MemberKeyKind.Name, value: text };
  }
  if (exprKind !== null && exprKind.kind === ExprKindTag.Template) {
    const exprs = exprKind.exprs;
    if (exprs.isEmpty()) return { kind: MemberKeyKind.Name, value: fileInIdAt(self, fileInTemplateTexts(self, exprs), 0) };
  }
  return { kind: MemberKeyKind.Computed, value: index };
}

function fileInIsLiteralOfCopiedFactory(self: Pinned<FileInInArena>, key: ExprId): boolean {
  const all = cowDeref_U8s(self.text);
  const at = self.exprs[key].pos;
  const first = at < all.length ? all[at] : null;
  const list = self.copiedFactories;
  const holds = (list !== null ? list.all() : []).length !== 0 && self.exprs[key].kind.kind === ExprKindTag.String;
  return holds && !(first !== null && (first === 34 || first === 39 || first === 96));
}

export function fileInIsNameResolvedByTranspiler(self: Pinned<FileInInArena>, access: ExprId, name: Bytes): boolean {
  const kind = self.exprs[access].kind;
  if (kind.kind === ExprKindTag.Index && fileInIsLiteralOfCopiedFactory(self, kind.index)) return false;
  return !fileInIsWrittenInBrackets(self, access) || isAscii(name);
}

export function fileInJsxAttributeText(self: Pinned<FileInInArena>, value: ExprId): SemaAtom {
  const texts = self.jsxAttributeTexts;
  const all: Lasting<[u32, u32][]> = texts !== null ? texts.all() : [];
  const at = searchBy(all, x => u32Cmp(x[0], value));
  if (!(at instanceof ThrownUsize)) return (texts !== null ? texts.all() : [])[at][1];
  const exprKind = value < self.exprs.length ? self.exprs[value].kind : null;
  if (exprKind !== null && exprKind.kind === ExprKindTag.String) return exprKind.value;
  return ATOM_NONE;
}

function fileInTypeAssertionOperand_Growable(self: FileInGrowable, e: ExprId): ExprId | null {
  if (e >= self.exprs.length) return null;
  const kind = self.exprs.room[e].kind;
  switch (kind.kind) {
    case ExprKindTag.As:
      return kind.expr;
    case ExprKindTag.Satisfies:
      return kind.expr;
    case ExprKindTag.AsConst:
      return kind.value;
    case ExprKindTag.NonNull:
      return kind.value;
    case ExprKindTag.Instantiation:
      return kind.expr;
    default:
      return null;
  }
}

export function fileInTypeAssertionOperand(self: Pinned<FileInInArena>, e: ExprId): ExprId | null {
  if (e >= self.exprs.length) return null;
  const kind = self.exprs[e].kind;
  switch (kind.kind) {
    case ExprKindTag.As:
      return kind.expr;
    case ExprKindTag.Satisfies:
      return kind.expr;
    case ExprKindTag.AsConst:
      return kind.value;
    case ExprKindTag.NonNull:
      return kind.value;
    case ExprKindTag.Instantiation:
      return kind.expr;
    default:
      return null;
  }
}

export function fileInSkipTypeAssertions_Growable(self: FileInGrowable, e: ExprId): ExprId {
  "use inline";
  for (;;) {
    const operand = fileInTypeAssertionOperand_Growable(self, e);
    if (operand === null) break;
    e = operand;
  }
  return e;
}

export function fileInSkipTypeAssertions(self: Pinned<FileInInArena>, e: ExprId): ExprId {
  "use inline";
  for (;;) {
    const operand = fileInTypeAssertionOperand(self, e);
    if (operand === null) break;
    e = operand;
  }
  return e;
}

export function fileInAddFlags(self: FileInGrowable, e: ExprId, flags: ExprFlags): void {
  self.exprFlags.room[e] = self.exprFlags.room[e] | flags;
}

export function fileInPopExpr(self: FileInGrowable): Expr | null {
  "use inline";
  if (self.exprFlags.length > 0) self.exprFlags.pop();
  return self.exprs.length > 0 ? self.exprs.pop() : null;
}

export const EXPR_FLAGS_BRACKET_ACCESS: ExprFlags = 1 << 1;
export const EXPR_FLAGS_OPTIONAL_CHAIN_LINK: ExprFlags = 1 << 2;
export const EXPR_FLAGS_PARENTHESIZED: ExprFlags = 1 << 0;
export const EXPR_FLAGS_PRIVATE_NAME: ExprFlags = 1 << 3;
export const EXPR_FLAGS_RESOLVED_AT_RUNTIME: ExprFlags = 1 << 5;
export const EXPR_FLAGS_TEMPLATE_LITERAL: ExprFlags = 1 << 4;
