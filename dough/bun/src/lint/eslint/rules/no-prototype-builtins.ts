"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { bytesNear, isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerReplace } from "../../fix.ts";
import { global } from "../../linter/globals/index.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { type TokensToken, nextToken, tokensAfter } from "../../tokens/index.ts";
import { getBinaryOperatorPrecedence, getPrecedence } from "../../utils/ast-utils.ts";
import { isOpeningParenToken } from "../../utils/eslint-utils/token-predicate.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { BinOp, Chain } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const HAS_OWN_PROPERTY_OR_IS_PROTOTYPE_OF_ETC_BITS: Lasting<u32[]> = bitsOfNames([
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
]);

/** Disallow calling some `Object.prototype` methods directly on objects. */
export class NoPrototypeBuiltins implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-prototype-builtins", Kind.Problem).recommended().getHasSuggestions().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable"]);
  }

  check(e: Expr, cx: Pinned<Cx<NoPrototypeBuiltins>>): void {
    const call = e.asCall();
    if (call === null) return;
    const callee = call.callee();
    const calleeName = callee.memberName();
    const index = callee.index();
    let name: Name | null;
    if (calleeName !== null) {
      // Fast check: the source text starts with the first letter of one of the names, or with an escape.
      const at = calleeName.start;
      if (
        at < cx.base.file.hir.text.length &&
        (cx.base.file.hir.text[at] === ch("h") ||
          cx.base.file.hir.text[at] === ch("i") ||
          cx.base.file.hir.text[at] === ch("p") ||
          cx.base.file.hir.text[at] === ch("\\"))
      ) {
        name = calleeName.name;
      } else {
        name = null;
      }
    } else if (calleeName === null && index !== null) {
      // Among literals, only a string can be one of the names.
      const kind = index.kind();
      if (kind.kind === ExprKindTag.String) name = kind.value;
      else if (kind.kind === ExprKindTag.Template) name = kind.value.asStatic();
      else name = null;
    } else {
      name = null;
    }
    const prop = name !== null ? disallowedProp(name) : null;
    if (prop === null) return;
    const kind = callee.kind();
    let object: Expr;
    let property: Span;
    if (kind.kind === ExprKindTag.Dot) {
      const { obj, name } = kind;
      object = obj;
      property = name.span();
    } else if (kind.kind === ExprKindTag.Index) {
      const { obj, index } = kind;
      object = obj;
      property = index.span();
    } else {
      return;
    }
    const object2 = object;
    // oxlint points at the callee.
    const location = cx.base.file.language.isOxlint ? callee.span() : property;
    const hint = (): string | null => {
      if (prop === "hasOwnProperty") return "Use Object.hasOwn(object, key).";
      return `Use Object.prototype.${prop}.call(object, value).`;
    };
    const gone = pinned(
      cx
        .report(location, PROTOTYPE_BUILD_IN)
        .data("prop", prop)
        .hintWith(hint)
        .suggestWith(CALL_OBJECT_PROTOTYPE, [["prop", bytesNear(prop)]], (fixer): [Pinned<Fix>, Pinned<Fix>] | null => {
          // The call can be short-circuited, or it's on the result of a chain.
          if (isAfterOptional(e) || callee.isChainRoot()) return null;
          if (global(fixer, letters("Object")) === null || nodeScope({ kind: NodeKind.Expr, value: e }).resolve("Object") !== null)
            return null;
          const after = nextToken(fixer.hir.text, callee.outerSpan().end);
          const text = isText(slice(fixer, after), "(");
          let openParen: Span;
          if (text) {
            openParen = after;
          } else {
            const iterator = pinned(tokensAfter(fixer, callee));
            let found: TokensToken | null = null;
            for (let next = iterator.next(); next !== null; next = iterator.next()) {
              if (isOpeningParenToken(next)) {
                found = next;
                break;
              }
            }
            if (found === null) return null;
            openParen = found.span();
          }
          const needsParens = getPrecedence(object2) <= getBinaryOperatorPrecedence(BinOp.Comma);
          const argument = pinned(new Buf());
          if (needsParens) argument.push(ch("("));
          argument.add(object2.text());
          if (needsParens) argument.push(ch(")"));
          if (!call.args().isEmpty(Expr)) argument.addShort(0x202cn, 2);
          return [fixerReplace(fixer, callee, `Object.prototype.${prop}.call`), pinned(fixerInsertAfter(fixer, openParen, argument))];
        }),
    );
    gone.drop();
  }

  static new(given: Lasting<Json[]>): NoPrototypeBuiltins {
    return new NoPrototypeBuiltins();
  }

  start(file: File): true | null {
    "use inline";
    return HAS_OWN_PROPERTY_OR_IS_PROTOTYPE_OF_ETC_BITS.some(x => mentionsBit(file, x)) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoPrototypeBuiltins>>): void {
    this.check(e, cx);
  }
}

const PROTOTYPE_BUILD_IN: Message = Message.new("prototypeBuildIn", "Do not access Object.prototype method '{{prop}}' from target object.");
const CALL_OBJECT_PROTOTYPE: Message = Message.new("callObjectPrototype", "Call Object.prototype.{{prop}} explicitly.");

function disallowedProp(name: Name): string | null {
  "use inline";
  const bytes = name.bytes();
  if (isText(bytes, "hasOwnProperty")) return "hasOwnProperty";
  if (isText(bytes, "isPrototypeOf")) return "isPrototypeOf";
  if (isText(bytes, "propertyIsEnumerable")) return "propertyIsEnumerable";
  return null;
}

/** ESLint's `isAfterOptional`: `e` or something to the left of it in the same chain has a `?.`. */
function isAfterOptional(e: Expr): boolean {
  // Only a TypeScript `!` can come between a link of a chain and its `?.`, so JavaScript doesn't need the walk.
  if (e.chain() === Chain.No || e.file.isJs) return e.chain() !== Chain.No;
  let at = e;
  for (;;) {
    const kind = at.kind();
    let left: Expr;
    if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) {
      const { obj, chain } = kind;
      left = obj;
      if (chain === Chain.Start) return true;
    } else if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      left = call.callee();
      if (call.isOptional()) return true;
    } else {
      return false;
    }
    if (left.isChainRoot()) return false;
    at = left;
  }
}
