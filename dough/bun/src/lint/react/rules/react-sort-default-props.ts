"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Vec, chunkByList, pinned } from "../../../../rust/vec.ts";
import { orderUtf16 } from "../../../bun-core/string/immutable.ts";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { type Member, Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { nodeFromDeclMember, nodeFromExprExpr } from "../../ast/node.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { isDefaultPropsDeclaration } from "../util-props.ts";
import { FoundKind, findVariableByName } from "../util-variable.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { isPropertyDefinition } from "../../utils/ast-utils.ts";
import { toLowerCase } from "../../utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const DEFAULT_PROPS_BIT: u32 = bitOfName("defaultProps");
const GET_DEFAULT_PROPS_BIT: u32 = bitOfName("getDefaultProps");
const DEFAULT_PROPS_BIT_2: u32 = bitOfName("#defaultProps");
const GET_DEFAULT_PROPS_BIT_2: u32 = bitOfName("#getDefaultProps");

/** Enforce defaultProps declarations alphabetical sorting. `OLD_NAME` registers it as `jsx-sort-default-props`. */
export class SortDefaultProps<OLD_NAME extends boolean> implements Value {
  constructor(readonly ignoreCase: boolean) {}

  static META<OLD_NAME extends Exact<boolean>>(oldName: OLD_NAME): Pinned<Meta> {
    "use inline";
    return oldName
      ? Meta.withPlugin(Plugin.React, "jsx-sort-default-props", Kind.None).deprecated()
      : Meta.withPlugin(Plugin.React, "sort-default-props", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Dot, ExprTag.Index]).getMembers().finish();
  }

  static new<OLD_NAME extends boolean>(options: Lasting<Json[]>): SortDefaultProps<OLD_NAME> {
    "use inline";
    return new SortDefaultProps<OLD_NAME>(objectBoolOr(optionsObject(options, 0), "ignoreCase", false));
  }

  start(file: File): Pinned<Vec<Expr>> | null {
    // Upstream treats a private name like the same name without the `#`.
    const isCandidate =
      mentionsBit(file, DEFAULT_PROPS_BIT) ||
      mentionsBit(file, GET_DEFAULT_PROPS_BIT) ||
      mentionsBit(file, DEFAULT_PROPS_BIT_2) ||
      mentionsBit(file, GET_DEFAULT_PROPS_BIT_2);
    return isCandidate ? new Vec<Expr>() : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<SortDefaultProps<OLD_NAME>, Pinned<Vec<Expr>>>>): void {
    "use inline";
    const expression = memberExpression(e);
    if (expression !== null) cx.state.push(expression);
  }

  onMember(member: Member, cx: Pinned<Cx<SortDefaultProps<OLD_NAME>, Pinned<Vec<Expr>>>>): void {
    "use inline";
    const definition = propertyDefinition(member);
    if (definition !== null) cx.state.push(definition);
  }

  /** `checkSorted`, for each object. An object that's listed several times is checked once and reported each time. */
  finish(cx: Pinned<Cx<SortDefaultProps<OLD_NAME>, Pinned<Vec<Expr>>>>): void {
    const objects = pinned(cx.state.taken());
    sortSliceUnstableByKey(objects.all(), it => it.span().start, u32Cmp);
    for (const same of chunkByList(objects.all(), (a, b) => a.eq2(b))) {
      const unsorted = same.length > 0 ? pinned(this.unsorted(same[0])) : pinned(new Vec<Prop>());
      for (const item of same) {
        for (const property of unsorted.all()) cx.report(property, PROPS_NOT_SORTED).drop();
      }
    }
  }

  /** The properties of `object` that `checkSorted` reports. */
  unsorted(object: Expr): Vec<Prop> {
    const kind = object.kind();
    if (kind.kind !== ExprKindTag.Object) return new Vec<Prop>();
    const declarations = kind.value;
    const file = object.file;
    const unsorted = pinned(new Vec<Prop>());
    // `getKey` of the last property that's in order. `null` at the start and after a spread.
    let prev: Cow<Bytes, Pinned<Buf>> | null = null;
    for (const curr of declarations.each(Prop)) {
      const key = curr.key();
      if (key === null) {
        prev = null;
        continue;
      }
      const keyText = slice(file, key.innerSpan(file));
      const name: Cow<Bytes, Pinned<Buf>> = this.ignoreCase ? toLowerCase(keyText) : { kind: CowKind.Borrowed, value: keyText };
      if (prev !== null && orderUtf16(cowDeref_U8s(name), cowDeref_U8s(prev)) === -1) unsorted.push(curr);
      else prev = name as Cow<Bytes, Pinned<Buf>> | null;
    }
    return unsorted.moved();
  }
}

const PROPS_NOT_SORTED: Message = Message.new("propsNotSorted", "Default prop types declarations should be sorted alphabetically");

/** `"right" in node.parent && node.parent.right` */
function rightOfParent(e: Expr): Expr | null {
  // A whole optional chain's parent is the `ChainExpression`.
  if (e.isChainRoot()) return null;
  // A `SequenceExpression` has no `right`.
  const parent = e.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    if (parent2.binaryOp() !== BinOp.Comma) return parent2.right();
  }
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) return kind.expr;
    return null;
  }
  return null;
}

/** `checkNode`. Returns the `ObjectExpression` whose properties `checkSorted` is called with. */
function checkNode(node: Expr): Expr | null {
  const name = node.asIdent();
  let object: Expr;
  if (name !== null) {
    const variableByName = findVariableByName(nodeFromExprExpr(node), name);
    if (variableByName === null) return null;
    if (variableByName.kind === FoundKind.Init) object = variableByName.value;
    else return null;
  } else {
    object = node;
  }
  return object.tag() === ExprTag.Object ? object : null;
}

/** The `MemberExpression` listener. Returns the same as `checkNode`. */
function memberExpression(e: Expr): Expr | null {
  if (isDefaultPropsDeclaration(nodeFromExprExpr(e))) {
    const node = rightOfParent(e);
    if (node === null) return null;
    return checkNode(node);
  }
  return null;
}

/** The `PropertyDefinition` listener. Returns the same as `checkNode`. */
function propertyDefinition(member: Member): Expr | null {
  const isDeclaration = isPropertyDefinition(member) && isDefaultPropsDeclaration(nodeFromDeclMember(member));
  if (isDeclaration) {
    const node = member.init();
    if (node === null) return null;
    return checkNode(node);
  }
  return null;
}
