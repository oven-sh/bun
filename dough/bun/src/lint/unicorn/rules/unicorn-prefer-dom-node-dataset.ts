"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, endsWithText, isAsciiLower, isText, upper } from "../../../../rust/bytes.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { getMemberExpr } from "../../oxlint/ast-util.ts";
import { printString } from "../../oxlint/codegen.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { callUsesOptionalChain, isExpressionStatement, unicornConcat } from "../unicorn.ts";
import { isIdentifierName, toLowerCase } from "../../utils/text.ts";
import { isVisiblyDomNode } from "../../utils/visible.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const METHODS: [string, string, string, string] = ["setAttribute", "getAttribute", "removeAttribute", "hasAttribute"];
const ON_TABLE_17: Lasting<string[]> = [METHODS[0], METHODS[1], METHODS[2], METHODS[3]];
const ON_TABLE_17_BITS: Lasting<u32[]> = bitsOfNames(ON_TABLE_17);

/**
 * Use `.dataset` on DOM elements over `getAttribute(…)`, `.setAttribute(…)`, `.removeAttribute(…)` and
 * `.hasAttribute(…)`.
 */
export class PreferDomNodeDataset implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-dom-node-dataset", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return PREFER_DOM_NODE_DATASET_ON;
  }

  static new(given: Lasting<Json[]>): PreferDomNodeDataset {
    return new PreferDomNodeDataset();
  }

  narrow(file: File): On {
    if (ON_TABLE_17_BITS.some(x => mentionsBit(file, x))) return PREFER_DOM_NODE_DATASET_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferDomNodeDataset>>): void {
    const callExpr = e.asCall();
    if (callExpr === null) return;
    const memberExpr = getMemberExpr(callExpr.callee());
    if (!(memberExpr !== null && !memberExpr.isPrivateMember())) return;
    const kind = memberExpr.kind();
    if (kind.kind !== ExprKindTag.Dot) return;
    const { obj, name: method } = kind;
    const args = callExpr.args();
    const bytes = method.bytes();
    let isCandidate: boolean;
    if (isText(bytes, "setAttribute")) {
      isCandidate = args.getLen(Expr) === 2;
    } else if (isText(bytes, "removeAttribute") || isText(bytes, "hasAttribute")) {
      isCandidate = args.getLen(Expr) === 1;
    } else if (isText(bytes, "getAttribute")) {
      // Playwright's `Locator#getAttribute()` returns a promise.
      const parent = e.parent();
      const isAwaited = parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Await;
      isCandidate = args.getLen(Expr) === 1 && !(isAwaited && !e.isParenthesized() && !e.isChainRoot());
    } else {
      isCandidate = false;
    }
    const stringLit = args.first(Expr);
    if (!(stringLit !== null && isCandidate && !stringLit.isParenthesized())) return;
    const stringLitString = stringLit.asString();
    const attribute = stringLitString !== null ? stringLitString.bytes() : null;
    if (attribute === null) return;
    const datasetPropertyName = stripPrefix(attribute, "data-") ?? stripPrefix(attribute, "DATA-");
    if (datasetPropertyName === null) return;
    const isRemoval = method.name.is("removeAttribute");
    const reportSpan = isRemoval ? stringLit.span() : method.span();
    const isSafe = (): boolean => {
      let is = !method.name.is("getAttribute");
      if (is) {
        // `HTMLRewriter` elements and XML libraries' elements have these methods but no `dataset`. For a missing
        // attribute, `getAttribute` returns `null` and `dataset` returns `undefined`. `data-a-1` is `dataset["a-1"]`,
        // which oxlint gets wrong.
        const count = Math.min(datasetPropertyName.length, datasetPropertyName.length - 1);
        let found: boolean = true;
        for (const item of datasetPropertyName) {
          let holds: boolean;
          switch (item) {
            case 97:
            case 98:
            case 99:
            case 100:
            case 101:
            case 102:
            case 103:
            case 104:
            case 105:
            case 106:
            case 107:
            case 108:
            case 109:
            case 110:
            case 111:
            case 112:
            case 113:
            case 114:
            case 115:
            case 116:
            case 117:
            case 118:
            case 119:
            case 120:
            case 121:
            case 122:
            case 48:
            case 49:
            case 50:
            case 51:
            case 52:
            case 53:
            case 54:
            case 55:
            case 56:
            case 57:
            case 45:
              holds = true;
              break;
            default:
              holds = false;
          }
          if (!holds) {
            found = false;
            break;
          }
        }
        is =
          found &&
          !endsWithText(datasetPropertyName, "-") &&
          allFrom(0, count, i => {
            const byte = datasetPropertyName[i];
            const next = datasetPropertyName[1 + i];
            return byte !== 45 || isAsciiLower(next);
          });
      }
      return is && isVisiblyDomNode(obj);
    };
    const gone = pinned(
      cx
        .report(reportSpan, PREFER_DATASET)
        .data("method_name", method)
        .fixWhereSafe(isSafe, (fixer: File): Pinned<Fix> | null => {
          const name = pinned(dashToCamelCase(datasetPropertyName));
          const access = memberExpr.isOptional() ? letters("?.dataset") : letters(".dataset");
          const objectText = slice(fixer, obj.outerSpan());
          const bytes = method.bytes();
          let fixed: Pinned<Buf>;
          if (isText(bytes, "setAttribute")) {
            if (callUsesOptionalChain(callExpr) || !isExpressionStatement(e)) return null;
            const argsExpr = args.get(1, Expr);
            if (argsExpr === null) return null;
            const value = slice(fixer, argsExpr.outerSpan());
            fixed = unicornConcat([objectText, letters(".dataset"), datasetPropertyText(name.bytes()).bytes(), letters(" = "), value]);
          } else if (isText(bytes, "getAttribute") && !callExpr.isOptional()) {
            fixed = unicornConcat([objectText, access, datasetPropertyText(name.bytes()).bytes()]);
          } else if (isText(bytes, "removeAttribute") && !callExpr.isOptional() && isExpressionStatement(e)) {
            fixed = unicornConcat([letters("delete "), objectText, access, datasetPropertyText(name.bytes()).bytes()]);
          } else if (isText(bytes, "hasAttribute") && !callUsesOptionalChain(callExpr)) {
            const fixed2 = pinned(unicornConcat([letters("Object.hasOwn("), objectText, letters(".dataset, ")]));
            printString(fixed2, name.bytes(), ch('"'));
            fixed2.push(ch(")"));
            fixed = fixed2;
          } else {
            return null;
          }
          return fixerReplace<Expr, Pinned<Buf>>(fixer, e, fixed);
        }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_DATASET: Message = Message.new("", "Prefer using `dataset` over `{{method_name}}`.");
const PREFER_DOM_NODE_DATASET_ON: Pinned<On> = On.new().methodCalls(ON_TABLE_17);

function dashToCamelCase(s: Bytes): Buf {
  const lower = toLowerCase(s);
  const result = pinned(new Buf(cowDeref_U8s(lower).length));
  let capitalizeNext: boolean = false;
  for (const byte of cowDeref_U8s(lower)) {
    if (byte === ch("-")) {
      capitalizeNext = true;
    } else {
      result.push(capitalizeNext ? upper(byte) : byte);
      // The continuation bytes of a multi-byte character are never changed.
      capitalizeNext = false;
    }
  }
  return result.moved();
}

/** `.name`, `["na-me"]` */
function datasetPropertyText(name: Bytes): Buf {
  if (isIdentifierName(name)) return unicornConcat([letters("."), name]);
  const property = pinned(Buf.ofText("["));
  printString(property, name, ch('"'));
  property.push(ch("]"));
  return property.moved();
}
