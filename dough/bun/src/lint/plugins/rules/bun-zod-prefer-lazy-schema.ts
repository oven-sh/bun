"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, endsWith, isSame } from "../../../../rust/bytes.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectStr, optionsObject } from "../../options.ts";
import { getDeclarationOfVariable } from "../../oxlint/ast-util.ts";
import { chainStart, isListed, listOption, runsWhileModuleIsEvaluated } from "../bun.ts";
import { Kind, Message, Meta, On, Plugin, newNodeTags, nodeTagsExprs } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { DeclarationTag } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { ExprTag, mentionBit } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Disallow building a validation schema while the module loads.
 *
 * By default that's any call chain that starts with `z`, the name Zod's docs import it under.
 */
export class ZodPreferLazySchema implements Value {
  constructor(
    public roots: Lasting<Bytes[]>,
    readonly methods: Lasting<Bytes[]>,
    readonly factorySuffix: Bytes | null,
    readonly lazyWrapper: Bytes | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "zod-prefer-lazy-schema", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withEnter(nodeTagsExprs(newNodeTags(), [ExprTag.Call]))
      .withExit(nodeTagsExprs(newNodeTags(), [ExprTag.Call]));
  }

  /** `z`, if it's imported or a global variable. */
  isRoot(this: Pinned<ZodPreferLazySchema>, e: Expr): boolean {
    const ident = e.asIdent();
    if (!(ident !== null && isListed(this.roots, ident.bytes()))) return false;
    const it = getDeclarationOfVariable(e);
    return (
      it === null ||
      it.kind === DeclarationTag.ImportDefault ||
      it.kind === DeclarationTag.ImportNamespace ||
      it.kind === DeclarationTag.ImportSpec
    );
  }

  /**
   * True if `node` is a call that builds a schema and is the end of its chain: not the `z.string()` in
   * `z.string().min(1)`.
   */
  buildsSchema(this: Pinned<ZodPreferLazySchema>, node: Node): boolean {
    const expr = nodeAsExpr(node);
    if (expr === null) return false;
    const f = (e: Expr): [Expr, Expr] | null => {
      const callee = e.callee();
      if (callee === null) return null;
      return [e, callee];
    };
    const exprF = f(expr);
    if (exprF === null) return false;
    const [e, callee] = exprF;
    const parent = e.parent();
    if (parent.kind === NodeKind.Expr && (parent.value.object()?.eq2(e) === true || parent.value.tag() === ExprTag.NonNull)) return false;
    const kind = callee.kind();
    if (kind.kind === ExprKindTag.Ident) {
      const name = kind.value;
      const factorySuffix = this.factorySuffix;
      return (
        factorySuffix !== null &&
        endsWith(name.bytes(), factorySuffix) &&
        !(this.lazyWrapper !== null && isSame(this.lazyWrapper, name.bytes()))
      );
    }
    if (kind.kind === ExprKindTag.Dot) {
      const name = kind.name;
      return isListed(this.methods, name.bytes()) || this.isRoot(chainStart(callee));
    }
    return false;
  }

  static new(options: Lasting<Json[]>): ZodPreferLazySchema {
    const config = optionsObject(options, 0);
    const roots = listOption(options, "roots", ["z"]);
    const methods = listOption(options, "methods", []);
    const configStr = objectStr(config, "factorySuffix");
    const factorySuffix = configStr !== null ? bytesNear(configStr) : null;
    const str2 = objectStr(config, "lazyWrapper");
    return new ZodPreferLazySchema(roots, methods, factorySuffix, /* lazyWrapper */ str2 !== null ? bytesNear(str2) : null);
  }

  start(this: Pinned<ZodPreferLazySchema>, file: File): [u32, Pinned<AncestorMemo<true>>] | null {
    const all = this.roots;
    const methods = this.methods;
    let mayBuildSchema = this.factorySuffix !== null;
    if (!mayBuildSchema) {
      let found: boolean = false;
      outer: {
        for (const item of all) {
          if (mentionsBit(file, mentionBit(item))) {
            found = true;
            break outer;
          }
        }
        for (const method of methods) {
          if (mentionsBit(file, mentionBit(method))) {
            found = true;
            break outer;
          }
        }
      }
      mayBuildSchema = found;
    }
    return mayBuildSchema ? [0, AncestorMemo.default()] : null;
  }

  enter(
    this: Pinned<ZodPreferLazySchema>,
    node: Node,
    cx: Pinned<Cx<Pinned<ZodPreferLazySchema>, [u32, Pinned<AncestorMemo<true>>]>>,
  ): void {
    if (!this.buildsSchema(node)) return;
    cx.state = [(cx.state[0] + 1) >>> 0, cx.state[1]];
    if (cx.state[0] === 1 && !isLazy(node) && runsWhileModuleIsEvaluated(node, cx.state[1])) {
      const wrapper = this.lazyWrapper;
      if (wrapper !== null) cx.report<Node>(node, EAGER_SCHEMA_WITH_WRAPPER).data<Pinned<Buf>>("wrapper", Buf.of(wrapper)).drop();
      else cx.report<Node>(node, EAGER_SCHEMA).drop();
    }
  }

  exit(
    this: Pinned<ZodPreferLazySchema>,
    node: Node,
    cx: Pinned<Cx<Pinned<ZodPreferLazySchema>, [u32, Pinned<AncestorMemo<true>>]>>,
  ): void {
    "use inline";
    if (this.buildsSchema(node)) cx.state = [Math.max(cx.state[0] - 1, 0), cx.state[1]];
  }
}

const EAGER_SCHEMA: Message = Message.new(
  "eagerSchema",
  "This schema is built as soon as the module is imported. Build it when it is first used.",
);

const EAGER_SCHEMA_WITH_WRAPPER: Message = Message.new(
  "eagerSchemaWithWrapper",
  "This schema is built as soon as the module is imported. Build it when it is first used: `{{wrapper}}(() => ..)`.",
);

/** `z.lazy(..)`, which doesn't build anything yet. */
function isLazy(node: Node): boolean {
  const expr = nodeAsExpr(node);
  const expr2 = expr !== null ? expr.callee() : null;
  const callee = expr2 !== null ? expr2.kind() : null;
  if (callee !== null && callee.kind === ExprKindTag.Dot) {
    const obj = callee.obj;
    if (callee.name.name.is("lazy") && obj.tag() === ExprTag.Ident) return true;
  }
  return false;
}
