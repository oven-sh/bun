"use on demand";
"use among threads";
import { isText } from "../../../rust/bytes.ts";
import { isSomeAnd } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { BindingTag } from "../bind/runtime.ts";
import { type Constant, ConstantKind } from "../fold.ts";
import { ValueKind } from "./evaluate.ts";
import { folderFolded } from "./folder.ts";
import type { Folder } from "./known-to-bun-run.ts";
import { type Call, type ExprId, ExprKindTag, UnOp, exprIdFrom } from "../hir.ts";
import { fileInSkipTypeAssertions } from "../hir/expr-flags.ts";

const FIND_KIND_OF_PRIMITIVE_TABLE: Inline<Lasting<Kind[]>, 6> = [2, 2, 2, 0, 2, 1];

export const enum KnownConstructionKind {
  EmptyObject,
  ArrayOfArguments,
  Argument,
  LeftOutWhereUnused,
}
export type KnownConstruction =
  | { readonly kind: KnownConstructionKind.EmptyObject }
  | { readonly kind: KnownConstructionKind.ArrayOfArguments }
  | { readonly kind: KnownConstructionKind.Argument; readonly value: ExprId }
  | { readonly kind: KnownConstructionKind.LeftOutWhereUnused };

export function knownConstructionIsLiteral(self: KnownConstruction): boolean {
  return self.kind !== KnownConstructionKind.LeftOutWhereUnused;
}

export function findKnownConstruction(self: Pinned<Folder>, call: Call): KnownConstruction | null {
  const hir = self.hir;
  const callee = fileInSkipTypeAssertions(hir, call.callee);
  const kind = hir.exprs[callee].kind;
  if (kind.kind !== ExprKindTag.Ident) return null;
  const name = kind.value;
  const staticBinding = self.bound.staticBinding(callee);
  if (!(staticBinding !== null && staticBinding.kind === BindingTag.Free)) return null;
  const range = call.args.range();
  const all = hir.ids;
  const [from, to] = range;
  const arguments_ = pinned(new Vec<u32>(64));
  arguments_.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) arguments_.push(fileInSkipTypeAssertions(hir, exprIdFrom(all[i])));
  const bytes = self.atoms.bytes(name);
  if (isText(bytes, "Object") && arguments_.length === 0) return { kind: KnownConstructionKind.EmptyObject };
  if (isText(bytes, "Object") && arguments_.length === 1) {
    const only = arguments_.room[0];
    const kind = hir.exprs[only].kind;
    if (kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Array) return { kind: KnownConstructionKind.Argument, value: only };
  }
  if (isText(bytes, "Object") && arguments_.length === 1) {
    const only = arguments_.room[0];
    const literalOfBunRun = findLiteralOfBunRun(self, only);
    if (literalOfBunRun !== null && (literalOfBunRun.kind === ConstantKind.Null || literalOfBunRun.kind === ConstantKind.Undefined)) {
      return { kind: KnownConstructionKind.EmptyObject };
    }
  }
  if (isText(bytes, "Array") && arguments_.length === 0) return { kind: KnownConstructionKind.ArrayOfArguments };
  if (isText(bytes, "Array") && arguments_.length === 1) {
    const only = arguments_.room[0];
    const kind = hir.exprs[only].kind;
    const isNoNumber =
      kind.kind === ExprKindTag.Object ||
      kind.kind === ExprKindTag.Array ||
      isSomeAnd(findKindOfPrimitive(self, only), kind => (kind as Kind) !== Kind.Number);
    return isNoNumber ? { kind: KnownConstructionKind.ArrayOfArguments } : null;
  }
  if (isText(bytes, "Array")) {
    const many = arguments_.all();
    const hasSpread = many.some(x => {
      return hir.exprs[x].kind.kind === ExprKindTag.Spread;
    });
    return !hasSpread ? { kind: KnownConstructionKind.ArrayOfArguments } : null;
  }
  if (
    (isText(bytes, "Set") ||
      isText(bytes, "Map") ||
      isText(bytes, "WeakSet") ||
      isText(bytes, "WeakMap") ||
      isText(bytes, "Date") ||
      isText(bytes, "Headers") ||
      isText(bytes, "Response") ||
      isText(bytes, "TextEncoder") ||
      isText(bytes, "TextDecoder")) &&
    arguments_.length === 0
  ) {
    return { kind: KnownConstructionKind.LeftOutWhereUnused };
  }
  if ((isText(bytes, "Set") || isText(bytes, "Map") || isText(bytes, "WeakSet") || isText(bytes, "WeakMap")) && arguments_.length === 1) {
    const only = arguments_.room[0];
    const literalOfBunRun = findLiteralOfBunRun(self, only);
    if (literalOfBunRun !== null && (literalOfBunRun.kind === ConstantKind.Null || literalOfBunRun.kind === ConstantKind.Undefined)) {
      return { kind: KnownConstructionKind.LeftOutWhereUnused };
    }
  }
  if (isText(bytes, "Set") && arguments_.length === 1) {
    const only = arguments_.room[0];
    const kind = hir.exprs[only].kind;
    const idList = kind.kind === ExprKindTag.Array ? kind.value : null;
    return idList !== null ? { kind: KnownConstructionKind.LeftOutWhereUnused } : null;
  }
  if (isText(bytes, "Map") && arguments_.length === 1) {
    const only = arguments_.room[0];
    const kind = hir.exprs[only].kind;
    const idList = kind.kind === ExprKindTag.Array ? kind.value : null;
    let holds: boolean;
    if (idList !== null) {
      const range = idList.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      let found: boolean = true;
      for (let i = rangeFrom; i < to; i++) {
        const e = fileInSkipTypeAssertions(hir, exprIdFrom(ids[i]));
        const kind = hir.exprs[e].kind;
        const idList = kind.kind === ExprKindTag.Array ? kind.value : null;
        if (idList === null) {
          found = false;
          break;
        }
      }
      holds = found;
    } else {
      holds = false;
    }
    return holds ? { kind: KnownConstructionKind.LeftOutWhereUnused } : null;
  }
  if ((isText(bytes, "WeakSet") || isText(bytes, "WeakMap")) && arguments_.length === 1) {
    const only = arguments_.room[0];
    const kind = hir.exprs[only].kind;
    const idList = kind.kind === ExprKindTag.Array ? kind.value : null;
    return idList !== null && idList.isEmpty() ? { kind: KnownConstructionKind.LeftOutWhereUnused } : null;
  }
  if ((isText(bytes, "Date") || isText(bytes, "Response")) && arguments_.length === 1) {
    const only = arguments_.room[0];
    const kind = findKindOfPrimitive(self, only);
    return kind !== null && kind !== Kind.BigInt ? { kind: KnownConstructionKind.LeftOutWhereUnused } : null;
  }
  return null;
}

function findLiteralOfBunRun(self: Pinned<Folder>, e: ExprId): Constant | null {
  const value = folderFolded(self, e).value;
  if (value.kind === ValueKind.Known) {
    const value2 = value.value;
    if (self.isLiteralToBunRun(e)) return self.evaluator.toConstant(value2);
  }
  return null;
}

function findKindOfPrimitive(self: Pinned<Folder>, e: ExprId): Kind | null {
  const literal = findLiteralOfBunRun(self, e);
  if (literal !== null) return FIND_KIND_OF_PRIMITIVE_TABLE[literal.kind];
  const kind = self.hir.exprs[e].kind;
  if (kind.kind === ExprKindTag.Template) return Kind.Other;
  if (kind.kind === ExprKindTag.Unary && (kind.op === UnOp.Typeof || kind.op === UnOp.Not || kind.op === UnOp.Void)) return Kind.Other;
  return null;
}

const enum Kind {
  Number,
  BigInt,
  Other,
}
