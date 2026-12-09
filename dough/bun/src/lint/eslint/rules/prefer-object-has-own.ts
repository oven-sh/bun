"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Prop } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { global } from "../../linter/globals/index.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { commentsIn, tokensBefore } from "../../tokens/index.ts";
import { canTokensBeAdjacent, getStaticPropertyName } from "../../utils/ast-utils.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import type { Json } from "../../../sema/json.ts";

const HAS_OWN_PROPERTY_BIT: u32 = bitOfName("hasOwnProperty");
const CALL_BIT: u32 = bitOfName("call");

/** Disallow use of `Object.prototype.hasOwnProperty.call()` and prefer use of `Object.hasOwn()`. */
export class PreferObjectHasOwn implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("prefer-object-has-own", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return PREFER_OBJECT_HAS_OWN_ON;
  }

  static new(given: Lasting<Json[]>): PreferObjectHasOwn {
    return new PreferObjectHasOwn();
  }

  narrow(file: File): On {
    if (mentionsBit(file, HAS_OWN_PROPERTY_BIT) && mentionsBit(file, CALL_BIT)) return PREFER_OBJECT_HAS_OWN_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferObjectHasOwn>>): void {
    const call = e.asCall();
    const callee = call !== null ? call.callee() : null;
    if (callee === null) return;
    const method = objectOfMember(callee);
    if (method === null) return;
    const object = objectOfMember(method);
    if (object === null) return;
    if (
      !isNamed(callee, "call") ||
      !isNamed(method, "hasOwnProperty") ||
      !isLeftHandObject(object) ||
      nodeScope({ kind: NodeKind.Expr, value: e }).resolve("Object") !== null ||
      global(cx.base.file, letters("Object")) === null
    )
      return;
    const gone = pinned(
      cx.report(e, USE_HAS_OWN).fix((fixer: File): Pinned<Fix> | null => {
        if (commentsIn(fixer, callee).next() !== null) return null;
        const start = callee.span().start;
        let needsSpace: boolean;
        if (fixer.language.isOxlint) {
          // oxlint goes by the previous character.
          const holds =
            start > 1 &&
            holdsFor(
              start - 1,
              at =>
                !(
                  at < fixer.hir.text.length &&
                  (fixer.hir.text[at] === 32 || fixer.hir.text[at] === 61 || fixer.hir.text[at] === 47 || fixer.hir.text[at] === 40)
                ),
            );
          needsSpace = holds;
        } else {
          const before = tokensBefore(fixer, callee).withComments().next();
          needsSpace = before !== null && before.raw.end === start && !canTokensBeAdjacent(before, "Object.hasOwn");
        }
        return pinned(fixerReplace(fixer, callee, needsSpace ? " Object.hasOwn" : "Object.hasOwn"));
      }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const USE_HAS_OWN: Message = Message.new("useHasOwn", "Use 'Object.hasOwn()' instead of 'Object.prototype.hasOwnProperty.call()'.");

/** Returns the object of `e`, if ESLint's node for `e` is a `MemberExpression` and not a `ChainExpression` around one. */
function objectOfMember(e: Expr): Expr | null {
  "use inline";
  const object2 = e.object();
  return object2 !== null && !e.isChainRoot() ? object2 : null;
}

function isNamed(member: Expr, name: string): boolean {
  const cow = getStaticPropertyName(member);
  return cow !== null && isText(cowDeref_U8s(cow), name);
}

/** True if `object` is `Object`, `Object.prototype` or `{}`. */
function isLeftHandObject(object: Expr): boolean {
  const props = object.asObject();
  if (props !== null) return props.isEmpty(Prop);
  const inner = objectOfMember(object);
  if (inner !== null && isNamed(object, "prototype")) return inner.isIdent("Object");
  return object.isIdent("Object");
}

const PREFER_OBJECT_HAS_OWN_ON: Pinned<On> = On.new().methodCalls(["call"]);
