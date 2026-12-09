"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { numberFract, usizeOfFloat } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectHas, objectNumber, objectObject, objectStr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { isOnOneLine } from "../../utils/ast-utils.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce maximum of props on a single line in JSX */
export class JsxMaxPropsPerLine implements Value {
  constructor(
    /** The limit in a single-line tag. `null`: `Infinity`. */
    readonly single: usize | null,
    /** The limit in a multiline tag. */
    readonly multi: usize | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-max-props-per-line", Kind.None).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): JsxMaxPropsPerLine {
    const configuration = optionsObject(options, 0);
    // With a non-integer upstream throws where it would otherwise report.
    if (objectHas(configuration, "maximum") && objectNumber(configuration, "maximum") === null) {
      const maximum = objectObject(configuration, "maximum");
      const it = objectNumber(maximum, "single");
      const single = it !== null && it >= 1 && numberFract(+it) === 0 ? usizeOfFloat(it) : null;
      const it2 = objectNumber(maximum, "multi");
      const multi = it2 !== null && it2 >= 1 && numberFract(+it2) === 0 ? usizeOfFloat(it2) : null;
      return new JsxMaxPropsPerLine(single, multi);
    }
    const it: number | null = objectNumber(configuration, "maximum") ?? 1;
    const multi: usize | null = it !== null && it >= 1 && numberFract(+it) === 0 ? usizeOfFloat(it) : null;
    return new JsxMaxPropsPerLine(multi !== null && objectStr(configuration, "when") !== "multiline" ? multi : null, multi);
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxMaxPropsPerLine>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const attributes = jsx.attrs();
    const max = this.single;
    if (max === null || attributes.getLen(Prop) <= max) {
      const max2 = this.multi;
      if (max2 === null || attributes.getLen(Prop) <= max2) return;
    }
    const file = cx.base.file;
    const isSingleLineTag = isOnOneLine(file, jsx.openingSpan());
    const max2 = isSingleLineTag ? this.single : this.multi;
    if (max2 === null) return;
    // `linePartitionedProps`, one line at a time: where the line starts and how many props it has.
    const rest = pinned(attributes.iter());
    let line: Pinned<Iter<Prop>> = rest.copy();
    let count: usize = 0;
    let last: Prop | null = null;
    for (;;) {
      const fromHere = pinned(rest.copy());
      const decl = rest.next(Prop);
      if (decl === null) break;
      if (last !== null && !isOnOneLine(file, last.span().between(decl.span()))) {
        checkLine(line, count, max2, [jsx.openingSpan(), cx]);
        line = fromHere.copy();
        count = 0;
      }
      count++;
      last = decl as Prop | null;
    }
    checkLine(line, count, max2, [jsx.openingSpan(), cx]);
  }

  start(given: File): true | null {
    return true;
  }
}

const NEW_LINE: Message = Message.new("newLine", "Prop `{{prop}}` must be placed on a new line");

/** The first `count` items of `line` are the attributes on one line. */
function checkLine(line: Pinned<Iter<Prop>>, count: usize, max: usize, given: [Span, Pinned<Cx<JsxMaxPropsPerLine>>]): void {
  const line2 = pinned(line.copy());
  const [opening, cx] = given;
  if (count <= max) return;
  const iterator: Pinned<Iter<Prop>> = line2.copy();
  let prop: Prop | null = null;
  let count2 = 0;
  for (let next: Prop | null = line2.next(Prop); next !== null; next = line2.next(Prop)) {
    if (!(count2++ >= max)) continue;
    prop = next;
    break;
  }
  if (prop === null) return;
  // `getPropName`: for `a:b` upstream uses the node `b` as the name.
  const key = prop.key();
  const name2 = key !== null ? key.getName() : null;
  let name: Bytes;
  if (name2 !== null && containsChar(name2.bytes(), ch(":"))) {
    name = letters("[object Object]");
  } else if (name2 !== null) {
    name = name2.bytes();
  } else {
    const expr = prop.value();
    name = expr !== null ? expr.text() : NOTHING;
  }
  const gone = pinned(
    cx
      .report(prop, NEW_LINE)
      .listenedOn(opening)
      .data("prop", name)
      .fix((fixer: File): Pinned<Fix> | null => {
        const code = pinned(new Buf());
        let range: Span | null = null;
        let count2 = 0;
        let count3 = 0;
        while (count3 < count) {
          const node: Prop | null = iterator.next(Prop);
          if (node === null) break;
          count3++;
          const i = count2++;
          if (i > 0) code.push(i % max === 0 ? 10 : ch(" "));
          code.add(node.text());
          range = (range ?? node.span()).to(node.span());
        }
        if (range === null) return null;
        return fixerReplace<Span, Pinned<Buf>>(fixer, range, code);
      }),
  );
  gone.drop();
}
