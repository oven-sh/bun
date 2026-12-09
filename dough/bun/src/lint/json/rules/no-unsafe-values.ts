"use on demand";
"use among threads";
import { type Bytes, cut } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { Formatter, numberIsFinite } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import { bitsOf, ch, letters } from "dough";
import { jsStringToNumber } from "../../../bun-core/fmt.ts";
import { containsChar, indexOfAny } from "../../../bun-core/string/immutable.ts";
import { wtf8ToUtf16 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import type { Cx } from "../../context.ts";
import { LANGUAGES } from "../index.ts";
import { Document, type Node, NodeKind } from "../tree.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow JSON values that are unsafe for interchange */
export class NoUnsafeValues implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Json, "no-unsafe-values", Kind.Problem).recommended().withLanguages(LANGUAGES);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static checkString(node: Node, cx: Pinned<Cx<NoUnsafeValues, Document>>): void {
    const units = pinned(wtf8ToUtf16(node.value()));
    let at: usize = 0;
    for (;;) {
      const at2 = at;
      if (at2 >= units.length) break;
      const unit = units.room[at2];
      at++;
      if (
        unit >= 55296 &&
        unit <= 56319 &&
        holdsFor(at, at2 => at2 < units.length && units.room[at2] >= 56320 && units.room[at2] <= 57343)
      ) {
        at++;
      } else if (unit >= 55296 && unit <= 57343) {
        const report = pinned(cx.report(node, LONE_SURROGATE));
        const how = Formatter.with(1761607712, 4, null);
        report.data("surrogate", `\\u${how.number(unit.toString(16), "0x")}`).drop();
      }
    }
  }

  static new(given: Lasting<Json[]>): NoUnsafeValues {
    return new NoUnsafeValues();
  }

  start(file: File): Document | null {
    "use inline";
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<NoUnsafeValues, Document>>): void {
    const end = cx.state.tree.nodes.length;
    for (let number = 0; number < end; number++) {
      const number2 = cx.state.node(number);
      if (number2 === null) continue;
      if (number2.entry.kind !== NodeKind.Number) continue;
      const problem = problemOf(number2.text());
      if (problem !== null) cx.report(number2, problem).data("value", number2.text()).drop();
    }
    const self = cx.state;
    for (const item of self.tree.unescaped.all()) {
      const string_ = self.node(item[0]);
      if (string_ === null) continue;
      if (string_.entry.kind !== NodeKind.String) continue;
      NoUnsafeValues.checkString(string_, cx);
    }
  }
}

const UNSAFE_NUMBER: Message = Message.new("unsafeNumber", "The number '{{ value }}' will evaluate to Infinity.");
const UNSAFE_INTEGER: Message = Message.new("unsafeInteger", "The integer '{{ value }}' is outside the safe integer range.");
const UNSAFE_ZERO: Message = Message.new("unsafeZero", "The number '{{ value }}' will evaluate to zero.");

const SUBNORMAL: Message = Message.new(
  "subnormal",
  "Unexpected subnormal number '{{ value }}' found, which may cause interoperability issues.",
);

const LONE_SURROGATE: Message = Message.new("loneSurrogate", "Lone surrogate '{{ surrogate }}' found.");
const MAX_SAFE_INTEGER: number = 9007199254740991;

/** The problem with the number whose source text is `text`, if any. */
function problemOf(text: Bytes): Message | null {
  const hasExponent = indexOfAny(text, letters("eE")) !== null;
  // A number this short can't be too large or too small.
  if (text.length <= 15 && !hasExponent) return null;
  let unsigned: Bytes;
  if (text.length >= 1 && (text[0] === ch("+") || text[0] === ch("-"))) {
    const rest = cut(text, 1);
    unsigned = rest;
  } else {
    unsigned = text;
  }
  const isHex = unsigned.length >= 2 && unsigned[0] === ch("0") && (unsigned[1] === ch("x") || unsigned[1] === ch("X"));
  const value = jsStringToNumber(unsigned);
  if (!numberIsFinite(+value)) return UNSAFE_NUMBER;
  if (value === 0) {
    const exponent = indexOfAny(unsigned, letters("eE")) ?? unsigned.length;
    let found: boolean = false;
    for (let i = 0; i < exponent; i++) {
      const it = unsigned[i];
      let holds: boolean;
      switch (it) {
        case 49:
        case 50:
        case 51:
        case 52:
        case 53:
        case 54:
        case 55:
        case 56:
        case 57:
          holds = true;
          break;
        default:
          holds = false;
      }
      if (holds) {
        found = true;
        break;
      }
    }
    return !isHex && found ? UNSAFE_ZERO : null;
  }
  if (isHex || (!hasExponent && !containsChar(text, ch(".")))) return value > MAX_SAFE_INTEGER ? UNSAFE_INTEGER : null;
  return (bitsOf(value) & 0x7ff0000000000000n) === 0n ? SUBNORMAL : null;
}
