"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiDigit, isSame } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { NodeKind } from "../../../ahead.ts";
import { containsChar, indexOfAny, splitOnceChar } from "../../../bun-core/string/immutable.ts";
import { isTypeScriptIdentifierPart } from "../../../bun-core/string/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import type { Literal } from "../../literal.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lastCodePoint } from "../../utils/text.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Prevents the use of zero fractions. */
export class NoZeroFractions implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-zero-fractions", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().numberLiterals();
  }

  static new(given: Lasting<Json[]>): NoZeroFractions {
    return new NoZeroFractions();
  }

  onNumberLiteral(numberLiteral: Literal, cx: Pinned<Cx<NoZeroFractions>>): void {
    const raw = numberLiteral.text();
    if (raw.length < 2 || !containsChar(raw, ch("."))) return;
    const buf = formatRaw(raw);
    if (!(buf !== null && !isSame(buf[0].bytes(), raw))) return;
    const [fmt, isDanglingDot] = buf;
    const message = isDanglingDot ? DANGLING_DOT : ZERO_FRACTION;
    const gone = pinned(
      cx
        .report(numberLiteral, message)
        .data<Pinned<Buf>>("lit", fmt.clone())
        .fix((fixer: File): Pinned<Fix> => {
          const owner = numberLiteral.owner;
          let isMemberExpression: boolean = false;
          if (owner.kind === NodeKind.Expr) {
            const e = owner.value;
            let isParenthesized = !e.isParenthesized();
            if (isParenthesized) {
              const node = e.parent();
              done2: {
                if (node.kind === NodeKind.Expr) {
                  const tag = node.value.tag();
                  if (tag === ExprTag.Dot || tag === ExprTag.Index) {
                    isParenthesized = true;
                    break done2;
                  }
                }
                isParenthesized = false;
              }
            }
            if (isParenthesized) isMemberExpression = true;
          }
          // `1.0.toString()`, `a[1.0]`
          let found: boolean = true;
          for (const item of fmt.bytes()) {
            let holds: boolean;
            switch (item) {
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
              case 95:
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
          let open: Bytes;
          let close: Bytes;
          if (isMemberExpression && found) {
            open = letters("(");
            close = letters(")");
          } else {
            open = NOTHING;
            close = NOTHING;
          }
          // `case.0` must not become `case0`.
          const before = numberLiteral.span.start <= fixer.hir.text.length ? cut(fixer.hir.text, 0, numberLiteral.span.start) : NOTHING;
          const codePoint = lastCodePoint(before);
          const followsName = codePoint !== null && isTypeScriptIdentifierPart(codePoint | 0);
          const space = followsName ? letters(" ") : NOTHING;
          return fixerReplace<Literal, Pinned<Buf>>(fixer, numberLiteral, concat(space, open, fmt.bytes(), close));
        }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const ZERO_FRACTION: Message = Message.new("", "Don't use a zero fraction in the number.");
const DANGLING_DOT: Message = Message.new("", "Don't use a dangling dot in the number.");

/**
 * Returns the number as it should be written, and whether nothing follows its dot. `null` if it
 * has no dot.
 */
function formatRaw(raw: Bytes): [Pinned<Buf>, boolean] | null {
  const at = indexOfAny(raw, letters("eE"));
  let base: Bytes;
  let exponent: Bytes | null;
  if (at !== null) {
    if (at > raw.length) return null;
    const from = at + 1;
    base = cut(raw, 0, at);
    exponent = from <= raw.length ? cut(raw, from) : null;
  } else {
    base = raw;
    exponent = null;
  }
  const parts = splitOnceChar(base, ch("."));
  if (parts === null) return null;
  const [before, afterAndDot] = parts;
  let count = 0;
  for (const item of afterAndDot) {
    if (!(isAsciiDigit(item) || item === ch("_"))) break;
    count++;
  }
  if (count > afterAndDot.length) return null;
  const from = count + 1;
  const dotAndFractions = cut(afterAndDot, 0, count);
  const after = from <= afterAndDot.length ? cut(afterAndDot, from) : NOTHING;
  let count2 = 0;
  for (let i = dotAndFractions.length - 1; i >= 0; i--) {
    const it = dotAndFractions[i];
    if (!(it === 48 || it === 95)) break;
    count2++;
  }
  const to = count - count2;
  if (to > dotAndFractions.length) return null;
  const fixedDotAndFractions = cut(dotAndFractions, 0, to);
  const formatted = pinned(new Buf(raw.length));
  formatted.add(before.length === 0 && fixedDotAndFractions.length === 0 ? letters("0") : before);
  if (fixedDotAndFractions.length !== 0) formatted.push(ch("."));
  formatted.add(fixedDotAndFractions);
  formatted.add(after);
  if (exponent !== null) {
    formatted.push(ch("e"));
    formatted.add(exponent);
  }
  return [formatted, dotAndFractions.length === 0];
}
