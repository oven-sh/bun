"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isAsciiGraphic, kept } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { indexOf, indexOfAny, split } from "../../../bun-core/string/immutable.ts";
import { type JsLines, jsLineBreakLen, jsLines, jsLinesNext } from "../../../bun-core/string/immutable/whitespace.ts";
import { wtf8LenUtf16, wtf8SliceByUtf16 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { Expr, ExprKindTag, JsxChildKind } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectArray, objectGet, objectOf, optionsObject as lintOptionsOptionsObject } from "../../options.ts";
import { isJsx } from "../react.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { ExprTag } from "../../../sema/hir.ts";
import { type Json, jsonAsArray, jsonAsStr } from "../../../sema/json.ts";

/** Disallow unescaped HTML entities from appearing in markup. */
export class NoUnescapedEntities implements Value {
  constructor(
    /** `null` if the option isn't given. */
    readonly forbid: Entities | null,
    readonly defaults: Entities,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-unescaped-entities", Kind.None).getHasSuggestions().recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): NoUnescapedEntities {
    const json = objectGet(lintOptionsOptionsObject(options, 0), "forbid");
    const forbid = json !== null ? jsonAsArray(json) : null;
    let entities: Entities | null;
    if (forbid !== null) {
      const all = pinned(new Vec<Entity>());
      for (const item of forbid) {
        const f = (it: Json): Entity | null => {
          const char = jsonAsStr(it);
          if (char !== null) return new Entity(kept(char), null);
          const optionsObject = objectOf(it);
          const jsons = objectArray(optionsObject, "alternatives");
          const alternatives = pinned(new Vec<Bytes>());
          for (const json of jsons) {
            const str = jsonAsStr(json);
            if (str === null) continue;
            alternatives.push(kept(str));
          }
          const json = objectGet(optionsObject, "char");
          if (json === null) return null;
          const str = jsonAsStr(json);
          if (str === null) return null;
          return new Entity(kept(str), alternatives);
        };
        const entity = f(item);
        if (entity === null) continue;
        all.push(entity);
      }
      entities = Entities.new(all);
    } else {
      entities = null;
    }
    const all = pinned(new Vec<Entity>());
    all.reserve(4);
    for (const item of [DEFAULTS[0], DEFAULTS[1], DEFAULTS[2], DEFAULTS[3]] as const) {
      const [char, alternatives] = item;
      all.push(
        new Entity(
          bytesNear(char),
          mappedList<string, Bytes>(alternatives, item => bytesNear(item)),
        ),
      );
    }
    return new NoUnescapedEntities(entities, Entities.new(all));
  }

  start(file: File): true | null {
    "use inline";
    // oxlint decides by the file type.
    return !file.language.isOxlint || isJsx(file) ? true : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoUnescapedEntities>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    // oxlint has no options.
    const forbid = this.forbid;
    const entities = forbid !== null && !isOxlint ? forbid : this.defaults;
    for (const it of jsx.children().each(Expr)) {
      if (!(it.tag() === ExprTag.String && it.jsxContainerSpan() === null)) continue;
      const jsxText = it.span();
      if (indexOfAny(slice(cx.base.file, jsxText), entities.starts.bytes()) !== null) entities.reportInvalidEntity(jsxText, isOxlint, cx);
    }
    if (entities.hasBlank) {
      const iterator = pinned(jsx.childrenWithWhitespace());
      for (let child = iterator.next(); child !== null; child = iterator.next()) {
        if (child.kind === JsxChildKind.Whitespace) {
          const span = child.value;
          if (indexOfAny(slice(cx.base.file, span), entities.starts.bytes()) !== null) entities.reportInvalidEntity(span, isOxlint, cx);
        }
      }
    }
  }
}

const UNESCAPED_ENTITY: Message = Message.new("unescapedEntity", "HTML entity, `{{entity}}` , must be escaped.");
const UNESCAPED_ENTITY_ALTS: Message = Message.new("unescapedEntityAlts", "`{{entity}}` can be escaped with {{alts}}.");
const REPLACE_WITH_ALT: Message = Message.new("replaceWithAlt", "Replace with `{{alt}}`.");
const NO_UNESCAPED_ENTITIES: Message = Message.new("", "`{{unescaped}}` can be escaped with {{escaped}}");
const REPLACE: Message = Message.new("", "Replace with `{{alt}}`");

const DEFAULTS: [[string, Lasting<string[]>], [string, Lasting<string[]>], [string, Lasting<string[]>], [string, Lasting<string[]>]] = [
  [">", ["&gt;"]],
  ['"', ["&quot;", "&ldquo;", "&#34;", "&rdquo;"]],
  ["'", ["&apos;", "&lsquo;", "&#39;", "&rsquo;"]],
  ["}", ["&#125;"]],
];

class Entity implements Value {
  constructor(
    readonly char: Bytes,
    /** `null` for a plain string in `forbid`. */
    readonly alternatives: Pinned<Vec<Bytes>> | null,
  ) {}
}

class Entities implements Value {
  constructor(
    readonly list: Pinned<Vec<Entity>>,
    /** The first byte of each. */
    readonly starts: Pinned<Buf>,
    /** True if one of them can occur in whitespace-only text. */
    readonly hasBlank: boolean,
  ) {}

  /**
   * Drops the entries that aren't a single UTF-16 code unit other than a line break, since that's what upstream
   * compares them with.
   */
  static new(list: Pinned<Vec<Entity>>): Entities {
    list.retain(it => wtf8LenUtf16(it.char) === 1 && jsLineBreakLen(it.char) === 0);
    const all = list.all();
    const starts = pinned(new Buf());
    for (const item of all) {
      if (item.char.length === 0) continue;
      starts.push(item.char[0]);
    }
    const hasBlank = !starts.bytes().every(x => isAsciiGraphic(x));
    return new Entities(list, starts, hasBlank);
  }

  reportInvalidEntity(node: Span, isOxlint: boolean, cx: Pinned<Cx<NoUnescapedEntities>>): void {
    "use cold";
    const raw = slice(cx.base.file, node);
    for (const item of this.list.all()) {
      const { char, alternatives } = item;
      let from: usize = 0;
      while (from <= raw.length) {
        const rest = cut(raw, from);
        const restIndexOf = indexOf(rest, char);
        if (restIndexOf === null) break;
        const index = from + restIndexOf;
        from = index + char.length;
        const start = (node.start + (index >>> 0)) >>> 0;
        if (alternatives === null) {
          cx.reportAt(start, UNESCAPED_ENTITY).data<Pinned<Buf>>("entity", Buf.of(char)).drop();
          continue;
        }
        // oxlint prints `a or b`.
        let quote: Bytes;
        let separator: Bytes;
        if (isOxlint) {
          quote = NOTHING;
          separator = letters(" or ");
        } else {
          quote = letters("`");
          separator = letters(", ");
        }
        const bytess: Lasting<Bytes[]> = alternatives.all();
        const alts = pinned(new Vec<Pinned<Buf>>());
        alts.reserve(bytess.length);
        for (const item of bytess) {
          alts.push(concat(quote, item, quote));
        }
        // oxlint reports the character, and its suggestion only replaces that.
        const character = Span.new(start, (start + (char.length >>> 0)) >>> 0);
        let report: Pinned<Report> = isOxlint
          ? cx.report(character, NO_UNESCAPED_ENTITIES).data<Pinned<Buf>>("unescaped", Buf.of(char))
          : cx.reportAt(start, UNESCAPED_ENTITY_ALTS).data<Pinned<Buf>>("entity", Buf.of(char));
        let reportLives = true;
        try {
          reportLives = false;
          const x2 = isOxlint ? "escaped" : "alts";
          const buf = pinned(new Buf());
          let isFirst = true;
          for (const alt of alts.all()) {
            if (!isFirst) buf.add(separator);
            isFirst = false;
            buf.add(alt.bytes());
          }
          const next = pinned(report.data<Pinned<Buf>>(x2, buf));
          if (reportLives) report.drop();
          report = next;
          reportLives = true;
          for (const alt of alternatives.all()) {
            const message = isOxlint ? REPLACE : REPLACE_WITH_ALT;
            reportLives = false;
            const next = pinned(
              report.suggestWith(message, [["alt", alt]], (fixer: File): Pinned<Fix> => {
                if (isOxlint) return fixerReplace<Span, Bytes>(fixer, character, alt);
                return fixerReplace<Span, Pinned<Buf>>(fixer, node, replaced(raw, index, alt));
              }),
            );
            if (reportLives) report.drop();
            report = next;
            reportLives = true;
          }
        } finally {
          if (reportLives) report.drop();
        }
      }
    }
  }
}

/**
 * `newText` in upstream's `fix`. It counts lines the way ESLint does, but uses the result as an index into the text
 * split on `\n`.
 */
function replaced(raw: Bytes, at: usize, alt: Bytes): Buf {
  const before = jsLines(at <= raw.length ? cut(raw, 0, at) : NOTHING);
  let iterator = before;
  let count = 0;
  let count2 = 0;
  for (;;) {
    const ref = new Ref<JsLines>(iterator);
    const result = jsLinesNext(ref);
    iterator = ref.value;
    if (result === null) break;
    if (!(count2++ >= 1)) continue;
    count++;
  }
  let iterator2 = before;
  let sum: Bytes | null = null;
  for (;;) {
    const ref = new Ref<JsLines>(iterator2);
    const result = jsLinesNext(ref);
    iterator2 = ref.value;
    if (result === null) break;
    sum = result;
  }
  const index = wtf8LenUtf16(sum ?? NOTHING);
  const newText = pinned(new Buf(raw.length + alt.length));
  const iterator3 = split(raw, letters("\n"));
  let count3 = 0;
  for (let line = iterator3.iteratorNext(); line !== null; line = iterator3.iteratorNext()) {
    const i = count3++;
    if (i > 0) newText.push(10);
    if (i === count) {
      newText.add(wtf8SliceByUtf16(line, 0, index));
      newText.add(alt);
      newText.add(wtf8SliceByUtf16(line, (index + 1) >>> 0, 0xffffffff));
    } else {
      newText.add(line);
    }
  }
  return newText.moved();
}
