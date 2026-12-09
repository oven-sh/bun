"use on demand";
"use among threads";
import { parseU64 } from "../../../../rust/integers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, latin1 } from "dough";
import type { Cx } from "../../context.ts";
import type { Literal } from "../../literal.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow octal literals. */
export class NoOctal implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-octal", Kind.Suggestion).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().numberLiterals();
  }

  static new(given: Lasting<Json[]>): NoOctal {
    return new NoOctal();
  }

  onNumberLiteral(literal: Literal, cx: Pinned<Cx<NoOctal>>): void {
    const text = literal.text();
    if (text.length >= 2 && text[0] === ch("0") && text[1] >= ch("0") && text[1] <= ch("9")) {
      const gone = pinned(
        cx.report(literal, NO_OCTAL).hintWith(() => {
          const bytes = literal.text();
          if (!isUtf8(bytes)) return null;
          const text = latin1(bytes);
          const value = parseU64(text, 8);
          return value !== null
            ? `The leading 0 makes it octal: ${text} is ${value}. Write 0o${value.toString(8)}.`
            : "The leading 0 does nothing. Remove it.";
        }),
      );
      gone.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_OCTAL: Message = Message.new("noOctal", "Octal literals should not be used.");
