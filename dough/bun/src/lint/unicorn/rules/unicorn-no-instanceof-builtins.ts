"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, isText } from "../../../../rust/bytes.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, objectStr, objectStrings, optionsObject } from "../../options.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { BinOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `instanceof` with built-in objects. */
export class NoInstanceofBuiltins implements Value {
  constructor(
    readonly include: Pinned<Vec<string>>,
    readonly exclude: Pinned<Vec<string>>,
    readonly useErrorIsError: boolean,
    readonly isStrict: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-instanceof-builtins", Kind.Problem).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.Instanceof]);
  }

  static new(options: Lasting<Json[]>): NoInstanceofBuiltins {
    const options2 = optionsObject(options, 0);
    const include = mappedList<string, string>(objectStrings(options2, "include").all(), item => item);
    const exclude = mappedList<string, string>(objectStrings(options2, "exclude").all(), item => item);
    return new NoInstanceofBuiltins(
      include,
      exclude,
      /* useErrorIsError */ objectBoolOr(options2, "useErrorIsError", false),
      /* isStrict */ objectStr(options2, "strategy") === "strict",
    );
  }

  onBinary(e: Expr, cx: Pinned<Cx<NoInstanceofBuiltins>>): void {
    const self = this;
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Binary) return;
    const { left, right } = kind;
    const ctorName: Name | null = getInnerExpression(right).asIdent();
    if (ctorName === null) return;
    if (self.exclude.all().some(x => ctorName.is(x))) return;
    // The text before and after the left operand in the replacement.
    const bytes: Bytes = ctorName.bytes();
    const wrapper: [string, string] | null = isText(bytes, "Array")
      ? ["Array.isArray(", ")"]
      : isText(bytes, "Error") && self.useErrorIsError
        ? ["Error.isError(", ")"]
        : isText(bytes, "Function")
          ? ["typeof (", ") === 'function'"]
          : isText(bytes, "String")
            ? ["typeof (", ") === 'string'"]
            : isText(bytes, "Number")
              ? ["typeof (", ") === 'number'"]
              : isText(bytes, "Boolean")
                ? ["typeof (", ") === 'boolean'"]
                : isText(bytes, "BigInt")
                  ? ["typeof (", ") === 'bigint'"]
                  : isText(bytes, "Symbol")
                    ? ["typeof (", ") === 'symbol'"]
                    : null;
    const span = Span.new(left.outerSpan().start, right.outerSpan().end);
    if (wrapper !== null) {
      const [before, after] = wrapper;
      const gone = pinned(
        cx.report(span, NO_INSTANCEOF_BUILTINS).suggest(USE_ALTERNATIVE, (fixer): Pinned<Fix> => {
          const leftText = slice(fixer, left.outerSpan());
          return fixerReplace<Span, Pinned<Buf>>(fixer, span, concat(bytesNear(before), leftText, bytesNear(after)));
        }),
      );
      gone.drop();
      return;
    }
    if (self.include.all().some(x => ctorName.is(x)) || (self.isStrict && ctorName.isAny(STRICT_STRATEGY_CONSTRUCTORS))) {
      cx.report(span, NO_INSTANCEOF_BUILTINS).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_INSTANCEOF_BUILTINS: Message = Message.new("", "Do not use `instanceof` with built-in constructors");

const USE_ALTERNATIVE: Message = Message.new(
  "",
  "Use `Array.isArray(\xe2\x80\xa6)`, `typeof \xe2\x80\xa6 === 'string'`, or another realm-safe alternative instead",
);

const STRICT_STRATEGY_CONSTRUCTORS: Lasting<string[]> = [
  "Error",
  "EvalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
  "InternalError",
  "AggregateError",
  "Map",
  "Set",
  "WeakMap",
  "WeakRef",
  "WeakSet",
  "ArrayBuffer",
  "Int8Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "Int16Array",
  "Uint16Array",
  "Int32Array",
  "Uint32Array",
  "Float16Array",
  "Float32Array",
  "Float64Array",
  "BigInt64Array",
  "BigUint64Array",
  "Object",
  "RegExp",
  "Promise",
  "Proxy",
  "DataView",
  "Date",
  "SharedArrayBuffer",
  "FinalizationRegistry",
];
