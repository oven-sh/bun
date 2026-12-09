"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, isSame } from "../../../../rust/bytes.ts";
import { Vec, filled, vecOf } from "../../../../rust/vec.ts";
import { bitOf } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import type { Node } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectArray, objectHas, objectOf, objectStr, optionsObject as lintOptionsOptionsObject } from "../../options.ts";
import { Kind, Message, Meta, On, Plugin, newNodeTags, nodeTagsExprs } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Disallow a JSX element with one name anywhere inside an element with another name.
 *
 * The defaults are what the HTML Standard forbids for `a` and `button` (no interactive descendants), and for `form`
 * and `label` (no descendants of the same kind).
 */
export class JsxNoForbiddenNesting implements Value {
  constructor(
    /** The outer element's name and the inner element's name. */
    readonly pairs: Lasting<[Bytes, Bytes][]>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "jsx-no-forbidden-nesting", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withEnter(nodeTagsExprs(newNodeTags(), [ExprTag.Jsx]))
      .withExit(nodeTagsExprs(newNodeTags(), [ExprTag.Jsx]));
  }

  static new(options: Lasting<Json[]>): JsxNoForbiddenNesting {
    const config = lintOptionsOptionsObject(options, 0);
    const all = objectArray(config, "pairs");
    let pairs: Lasting<[Bytes, Bytes][]>;
    if (objectHas(config, "pairs")) {
      const vec: Pinned<Vec<[Bytes, Bytes]>> = new Vec<[Bytes, Bytes]>();
      for (const item of all) {
        const f = (it: Json): [Bytes, Bytes] | null => {
          const optionsObject = objectOf(it);
          const str2 = objectStr(optionsObject, "outer");
          if (str2 === null) return null;
          const near = bytesNear(str2);
          const str3 = objectStr(optionsObject, "inner");
          if (str3 === null) return null;
          return [near, bytesNear(str3)];
        };
        const f2 = f(item);
        if (f2 === null) continue;
        vec.push(f2);
      }
      pairs = vec.all();
    } else {
      const vec: Pinned<Vec<[Bytes, Bytes]>> = new Vec<[Bytes, Bytes]>();
      vec.reserve(6);
      for (const item of HTML) vec.push([bytesNear(item[0]), bytesNear(item[1])]);
      pairs = vec.all();
    }
    return new JsxNoForbiddenNesting(pairs);
  }

  start(file: File): Pinned<Vec<u32>> | null {
    if (!file.hasExprs([ExprTag.Jsx])) return null;
    return vecOf<u32>(filled(this.pairs.length, 0));
  }

  enter(node: Node, cx: Pinned<Cx<JsxNoForbiddenNesting, Pinned<Vec<u32>>>>): void {
    const tag = tagOf(node);
    if (tag === null) return;
    let isReported: boolean = false;
    const all = this.pairs;
    for (let at = 0; at < all.length; at++) {
      const [outer, inner] = all[at];
      if (!isReported && isSame(inner, tag.text()) && at < cx.state.length && cx.state.room[at] > 0) {
        cx.report(tag, FORBIDDEN_NESTING).data("inner", tag.text()).data<Pinned<Buf>>("outer", Buf.of(outer)).drop();
        isReported = true;
      }
      if (isSame(outer, tag.text()) && at < cx.state.length) cx.state.room[at] = (cx.state.room[at] + 1) >>> 0;
    }
  }

  exit(node: Node, cx: Pinned<Cx<JsxNoForbiddenNesting, Pinned<Vec<u32>>>>): void {
    const tag = tagOf(node);
    if (tag === null) return;
    const all = this.pairs;
    const all2 = cx.state.all();
    const count = Math.min(all.length, all2.length);
    for (let i = 0; i < count; i++) {
      const outer = all[i][0];
      const next = Math.max(all2[i] - bitOf(isSame(outer, tag.text())), 0);
      all2[i] = next;
    }
  }
}

const FORBIDDEN_NESTING: Message = Message.new("forbiddenNesting", "`<{{inner}}>` cannot be inside `<{{outer}}>`.");

const HTML: Lasting<[string, string][]> = [
  ["a", "a"],
  ["a", "button"],
  ["button", "a"],
  ["button", "button"],
  ["form", "form"],
  ["label", "label"],
];

/** An element's tag. Its text is the name as written: `a`, `A.B`, `a-b`. */
function tagOf(node: Node): Expr | null {
  const expr = nodeAsExpr(node);
  if (expr === null) return null;
  const kind = expr.kind();
  if (kind.kind === ExprKindTag.Jsx) return kind.value.tag();
  return null;
}
