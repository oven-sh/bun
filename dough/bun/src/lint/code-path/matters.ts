"use on demand";
"use among threads";
import { Ref } from "../../../rust/core.ts";
import { divCeil } from "../../../rust/integers.ts";
import { filled, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { u64, wrapU64 } from "dough";
import { ExprExpr as AstExprExpr, NodeKind, nodeParent } from "../../ahead.ts";
import { TYPE_TAG_ALL } from "../ast/ty.ts";
import type { Node } from "../ast/walk.ts";
import {
  NODE_TAGS_FUNC,
  NODE_TAGS_MEMBER,
  NODE_TAGS_PARAM,
  NODE_TAGS_PAT,
  NODE_TAGS_PAT_ELEM,
  NODE_TAGS_PAT_PROP,
  NODE_TAGS_PROP,
  NODE_TAGS_TUPLE_ELEM,
  NODE_TAGS_TYPE_PARAM,
  nodeTagsFromHirExprTag,
  nodeTagsFromTyTypeTag,
  nodeTagsHasIndex,
  nodeTagsUnion,
} from "../rule.ts";
import type { File } from "../runner.ts";
import { ParentKind } from "../../sema/bind/index.ts";
import { BinOp, type CallId, Chain, ExprKindTag, ExprTag, exprKindTag, listAtIsEmpty } from "../../sema/hir.ts";

const NEW_TABLE_8: Lasting<Wide[]> = [
  NODE_TAGS_TYPE_PARAM,
  NODE_TAGS_TUPLE_ELEM,
  NODE_TAGS_MEMBER,
  NODE_TAGS_FUNC,
  NODE_TAGS_PARAM,
  NODE_TAGS_PAT,
  NODE_TAGS_PAT_PROP,
  NODE_TAGS_PAT_ELEM,
];

export function newMarks(len: usize): Lasting<u64[]> {
  "use inline";
  return vecOf(filled(divCeil(len, 64), 0n)).all();
}

export function marksIsAny(self: Lasting<u64[]>): boolean {
  return self.some(x => x !== 0n);
}

export function marksSet(self: Lasting<u64[]>, at: usize, isMarked: boolean): Lasting<u64[]> {
  const at2 = Math.trunc(at / 64);
  if (at2 < self.length) {
    if (isMarked) {
      self[at2] |= wrapU64(1n << u64(at % 64));
      return self;
    }
    self[at2] &= wrapU64(~wrapU64(1n << u64(at % 64)));
    return self;
  }
  return self;
}

export function marksHas(self: Lasting<u64[]>, at: usize): boolean {
  "use inline";
  const at2 = Math.trunc(at / 64);
  return at2 < self.length && (self[at2] & wrapU64(1n << u64(at % 64))) !== 0n;
}

/** Returns true if it wasn't marked before. */
export function marksAdd(self: Ref<Lasting<u64[]>>, at: usize): boolean {
  "use inline";
  const at2 = Math.trunc(at / 64);
  if (at2 >= self.value.length) return false;
  const bit = wrapU64(1n << u64(at % 64));
  const isNew = (self.value[at2] & bit) === 0n;
  self.value[at2] |= bit;
  return isNew;
}

export class Matters implements Value {
  constructor(
    /** The expressions that matter or contain something that does. */
    readonly exprs: Lasting<u64[]>,
    /** The types that contain something that matters. */
    readonly types: Lasting<u64[]>,
    /** True if a rule listens for a kind of node that can appear inside a type. */
    readonly listensInTypes: boolean,
  ) {}

  withExprs(value: Lasting<u64[]>): Matters {
    "use inline";
    return new Matters(value, this.types, this.listensInTypes);
  }

  withTypes(value: Lasting<u64[]>): Matters {
    "use inline";
    return new Matters(this.exprs, value, this.listensInTypes);
  }

  /** `listened` is the set of node kinds that rules listen for. */
  static new(file: File, listened: Wide): Matters {
    const listensInTypes =
      TYPE_TAG_ALL.some(x => nodeTagsUnion(listened, nodeTagsFromTyTypeTag(x)).equals(listened)) ||
      NEW_TABLE_8.some(x => nodeTagsUnion(listened, x).equals(listened));
    const listensForProps = nodeTagsUnion(listened, NODE_TAGS_PROP).equals(listened);
    const listensForTemplates = nodeTagsUnion(listened, nodeTagsFromHirExprTag(ExprTag.Template)).equals(listened);
    const { hir, bound } = file;
    let matters: Matters = new Matters(newMarks(hir.exprs.length), newMarks(hir.types.length), listensInTypes);
    const all = hir.exprs;
    for (let i = 0; i < all.length; i++) {
      const raw = all[i];
      let isRelevant2 = nodeTagsHasIndex(listened, exprKindTag(raw.kind));
      if (!isRelevant2) {
        const kind = raw.kind;
        matched: {
          let call: CallId;
          arm: {
            switch (kind.kind) {
              case ExprKindTag.Fn:
              case ExprKindTag.Class:
              case ExprKindTag.Cond:
              case ExprKindTag.Yield:
                isRelevant2 = true;
                break matched;
              case ExprKindTag.Binary: {
                const op = kind.op;
                isRelevant2 = op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish;
                break matched;
              }
              case ExprKindTag.Assign:
                if (kind.op !== 255) {
                  const op = kind.op as BinOp;
                  isRelevant2 = op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish;
                  break matched;
                }
                if (kind.op === 255) {
                  const target = kind.target;
                  // Destructuring, or a default value in it.
                  const exprKind = target < hir.exprs.length ? hir.exprs[target].kind : null;
                  isRelevant2 = exprKind !== null && (exprKind.kind === ExprKindTag.Array || exprKind.kind === ExprKindTag.Object);
                  if (!isRelevant2) {
                    const parentOfExpr = bound.parentOfExpr(i >>> 0);
                    if (parentOfExpr.kind === ParentKind.Expr) {
                      const parent = parentOfExpr.value;
                      const exprKind = parent < hir.exprs.length ? hir.exprs[parent].kind : null;
                      if (exprKind !== null && exprKind.kind === ExprKindTag.Array) isRelevant2 = true;
                      else isRelevant2 = false;
                    } else if (parentOfExpr.kind === ParentKind.Prop) {
                      isRelevant2 = true;
                    } else {
                      isRelevant2 = false;
                    }
                  }
                  break matched;
                }
                break;
              case ExprKindTag.Dot:
                isRelevant2 = kind.chain !== Chain.No;
                break matched;
              case ExprKindTag.Index:
                isRelevant2 = kind.chain !== Chain.No;
                break matched;
              case ExprKindTag.Call: {
                const call = kind.value;
                isRelevant2 =
                  (call < hir.calls.length && hir.calls[call].chain !== Chain.No) ||
                  (listensInTypes && call < hir.calls.length && !listAtIsEmpty(hir.calls[call].typeArgs));
                break matched;
              }
              case ExprKindTag.New:
                call = kind.value;
                break arm;
              case ExprKindTag.TaggedTemplate:
                call = kind.value;
                break arm;
              case ExprKindTag.As:
              case ExprKindTag.Satisfies:
              case ExprKindTag.Instantiation:
                isRelevant2 = listensInTypes;
                break matched;
              case ExprKindTag.Object:
                isRelevant2 = listensForProps;
                break matched;
              case ExprKindTag.Jsx:
                isRelevant2 = listensForProps || listensInTypes;
                break matched;
              case ExprKindTag.String:
                // A template without substitutions.
                isRelevant2 = listensForTemplates;
                break matched;
            }
            isRelevant2 = false;
            break matched;
          }
          isRelevant2 = listensInTypes && call < hir.calls.length && !listAtIsEmpty(hir.calls[call].typeArgs);
        }
      }
      if (isRelevant2) matters = matters.mark({ kind: NodeKind.Expr, value: AstExprExpr.fromRaw(file, i >>> 0) });
    }
    return matters;
  }

  /**
   * Marks `node` and the expressions and types that contain it, up to the enclosing statement,
   * declaration or class.
   */
  mark(node: Node): Matters {
    let self: Matters = this;
    let node2 = node;
    for (;;) {
      const node = node2;
      switch (node.kind) {
        case NodeKind.Expr: {
          const e = node.value;
          const ref = new Ref<Lasting<u64[]>>(self.exprs);
          const result = marksAdd(ref, e.id);
          self = self.withExprs(ref.value);
          if (!result) return self;
          break;
        }
        case NodeKind.Type: {
          const ty = node.value;
          const ref = new Ref<Lasting<u64[]>>(self.types);
          const result = marksAdd(ref, ty.id);
          self = self.withTypes(ref.value);
          if (!result) return self;
          break;
        }
        case NodeKind.Prop:
        case NodeKind.Func:
        case NodeKind.Param:
        case NodeKind.Pat:
        case NodeKind.PatProp:
        case NodeKind.PatElem:
        case NodeKind.Member:
        case NodeKind.TypeParam:
        case NodeKind.TupleElem:
          break;
        default:
          return self;
      }
      node2 = nodeParent(node2);
    }
    return self;
  }

  /** True if nothing in `node` matters, except that it may throw. */
  canSkip(node: Node): boolean {
    if (node.kind === NodeKind.Expr) {
      const e = node.value;
      return !marksHas(this.exprs, e.id);
    }
    if (node.kind === NodeKind.Type) {
      const ty = node.value;
      return !this.listensInTypes && !marksHas(this.types, ty.id);
    }
    return false;
  }
}
