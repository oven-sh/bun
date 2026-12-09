"use on demand";
"use among threads";
import { Buf, stripPrefix, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { anyFrom, at3 } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { trimJsWhitespace } from "../../bun-core/string/immutable/whitespace.ts";
import { type Attribute, Kind } from "./ast.ts";
import { printerPrintAttributeWith } from "./embed.ts";
import { Binding, Hug, Syntax, writeBinding, writeExpression, writeProgramInAttribute } from "./js.ts";
import type { Printer } from "./printer.ts";
import { HtmlRoot, InHtml, QuoteStyle } from "../options.ts";
import { leadingWhiteSpaceLen, startsWithWhiteSpace } from "../text.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";

/** `v-for="left operator right"` */
class VFor implements Value {
  constructor(
    /** The alias, then `iterator1` and `iterator2`. A missing one is empty. */
    readonly left: [Bytes, Bytes, Bytes],
    public operator: Bytes,
    readonly right: Bytes,
  ) {}
}

/** `parseVueVForDirective` */
function parseVueVForDirective(value: Bytes): Pinned<VFor> | null {
  // `/(.*?)\s+(in|of)\s+(.*)/s`
  let at: usize = 0;
  let alias: Bytes;
  let operator: Bytes;
  let right: Bytes;
  for (;;) {
    if (!(at <= value.length && at !== value.length)) return null;
    const rest = cut(value, at);
    const whitespaceLen = leadingWhiteSpaceLen(rest);
    const x = cut(rest, whitespaceLen);
    if ((x.length >= 2 && x[0] === ch("i") && x[1] === ch("n")) || (x.length >= 2 && x[0] === ch("o") && x[1] === ch("f"))) {
      const right2 = cut(x, 2);
      if (whitespaceLen > 0 && startsWithWhiteSpace(right2)) {
        const operator2 = cut(rest, whitespaceLen, whitespaceLen + 2);
        alias = cut(value, 0, at);
        operator = operator2;
        right = trimJsWhitespace(right2);
        break;
      }
    }
    // Skip the whole whitespace run, since a match can't start later in it either.
    at += Math.max(whitespaceLen, 1);
  }
  if (right.length === 0) return null;
  // `.replaceAll(/^\(|\)$/g, "")`
  const alias2 = trimJsWhitespace(alias);
  const alias3 = stripPrefix(alias2, "(") ?? alias2;
  const alias4 = stripSuffix(alias3, ")") ?? alias3;
  // `/,([^,\]}]*)(?:,([^,\]}]*))?$/`: splits at the last one or two commas that have no `]` or `}` after them.
  const all = pinned(new Vec<[usize, u8]>());
  for (let item = alias4.length - 1; item >= 0; item--) {
    const byte = alias4[item];
    if (!!(byte === 93 || byte === 125)) break;
    all.push([item, byte]);
  }
  let left = all.all();
  let last: usize | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    const byte = item[1];
    if (byte !== ch(",")) continue;
    last = item[0];
    break;
  }
  let first: usize | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    const byte = item[1];
    if (byte !== ch(",")) continue;
    first = item[0];
    break;
  }
  let left2: [Bytes, Bytes, Bytes];
  if (last === null) {
    left2 = [alias4, NOTHING, NOTHING];
  } else if (last !== null && first === null) {
    left2 = [cut(alias4, 0, last), trimJsWhitespace(cut(alias4, last + 1)), NOTHING];
  } else {
    if (!(last !== null && first !== null)) unreachable();
    left2 = [cut(alias4, 0, first), trimJsWhitespace(cut(alias4, first + 1, last)), trimJsWhitespace(cut(alias4, last + 1))];
  }
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, 3]);
  const from = ref.value[0];
  const end = ref.value[1];
  let holds: boolean = false;
  for (let item = from; item < end; item++) {
    if (at3(left2, item).length === 0) {
      let holds2 = item === 0;
      if (!holds2) {
        const bytess: Lasting<Bytes[]> = [left2[0], left2[1], left2[2]];
        const from2 = item + 1;
        holds2 = anyFrom(from2, 3, i => bytess[i].length !== 0);
      }
      if (holds2) {
        holds = true;
        break;
      }
    }
  }
  if (holds) return null;
  return new VFor(left2, operator, right);
}

/** `isVueSfcWithTypescriptScript` */
export function printerIsVueSfcWithTypescriptScript(self: Pinned<Printer>): boolean {
  const { tree, options } = self;
  if (self.hasTypescriptScript === null) {
    const iterator = pinned(tree.children(tree.root));
    let hasTypescriptScript: boolean = false;
    for (let child: u32 | null = iterator.iteratorNext(); child !== null; child = iterator.iteratorNext()) {
      if (tree.isVueScriptTag(child, options)) {
        const attribute = tree.attribute(child, letters("lang"));
        const bytes = attribute !== undefined ? attribute : null;
        if (bytes !== null && (isText(bytes, "ts") || isText(bytes, "typescript"))) {
          hasTypescriptScript = true;
          break;
        }
      }
    }
    self.hasTypescriptScript = hasTypescriptScript;
  }
  return self.hasTypescriptScript;
}

/** oxfmt's `hasTsxScriptBlock`. True if any `<script>` in the file has `lang="tsx"`. */
export function printerHasTsxScript(self: Pinned<Printer>): boolean {
  const tree = self.tree;
  if (self.hasTsxScript === null) {
    const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([0, tree.nodes.length]);
    const from = ref.value[0];
    const end = ref.value[1];
    let found: boolean = false;
    for (let item = from; item < end; item++) {
      if (tree.nodes.room[item].kind === Kind.Element && tree.nodes.room[item].isFullName(letters("script"))) {
        const attribute = tree.attribute(item, letters("lang"));
        const bytes = attribute !== undefined ? attribute : null;
        if (bytes !== null && isText(bytes, "tsx")) {
          found = true;
          break;
        }
      }
    }
    self.hasTsxScript = found;
  }
  return self.hasTsxScript;
}

/** `printVueVForDirective` */
function printerPrintVueVForDirective(self: Pinned<Printer>, value: Bytes, isTypescript: boolean, inHtml: InHtml): boolean {
  const vueVForDirective = parseVueVForDirective(value);
  if (vueVForDirective === null) return false;
  const { left, operator, right } = vueVForDirective;
  const vec = pinned(new Vec<Bytes>());
  for (const item of [left[0], left[1], left[2]] as const) {
    if (item.length === 0) continue;
    vec.push(item);
  }
  const left2 = pinned(new Buf());
  let isFirst = true;
  for (const item of vec.all()) {
    if (!isFirst) left2.push(ch(","));
    isFirst = false;
    left2.add(item);
  }
  self.out.startGroup();
  const binding = self.options.scriptFlavor;
  const isWritten = self.out.foreign(f => writeBinding(f, left2.bytes(), isTypescript, inHtml, [Binding.ForLeft, binding]));
  self.out.endGroup();
  self.out.token(" ");
  self.out.text(operator);
  self.out.token(" ");
  return isWritten && self.out.foreign(f => writeExpression(f, right, isTypescript, inHtml, Hug.Always));
}

/**
 * The printers in `embed/vue-attributes.js`. `value` has its quote entities already decoded. Returns true if it
 * printed the attribute.
 */
export function printerEmbedVueAttribute(self: Pinned<Printer>, element: u32, attr: Pinned<Attribute>, value: Bytes): boolean {
  const name = attr.fullName();
  const name2 = cowDeref_U8s(name);
  const isTypescript = printerIsVueSfcWithTypescriptScript(self);
  const flavor = self.options.scriptFlavor;
  const expression = new InHtml(
    HtmlRoot.JsExpression,
    /* isInAttribute */ true,
    /* isInInterpolation */ false,
    /* isInlineEventHandler */ false,
    /* isStyleAttribute */ false,
    QuoteStyle.Double,
    /* hasSingleQuotes */ false,
    /* hasBabelTree */ false,
  );
  if (isText(name2, "v-for"))
    return printerPrintAttributeWith(self, attr, printer => printerPrintVueVForDirective(printer, value, isTypescript, expression));
  if (isText(name2, "generic") && self.tree.isVueScriptTag(element, self.options))
    return printerPrintAttributeWith(self, attr, printer =>
      printer.out.foreign(f =>
        writeBinding(
          f,
          value,
          true,
          new InHtml(
            HtmlRoot.Program,
            /* isInAttribute */ true,
            /* isInInterpolation */ false,
            /* isInlineEventHandler */ false,
            /* isStyleAttribute */ false,
            QuoteStyle.Double,
            /* hasSingleQuotes */ false,
            /* hasBabelTree */ false,
          ),
          [Binding.TypeParameters, flavor],
        ),
      ),
    );
  // `isVueSlotAttribute`, `isVueSfcBindingsAttribute`
  const isBindings =
    startsWithText(name2, "#") ||
    isText(name2, "slot-scope") ||
    isText(name2, "v-slot") ||
    startsWithText(name2, "v-slot:") ||
    (self.tree.isVueSfcBlock(element, self.options) &&
      ((self.tree.nodes.room[element].isFullName(letters("script")) && isText(name2, "setup")) ||
        (self.tree.nodes.room[element].isFullName(letters("style")) && isText(name2, "vars"))));
  if (isBindings)
    return printerPrintAttributeWith(self, attr, printer =>
      printer.out.foreign(f =>
        writeBinding(
          f,
          value,
          isTypescript,
          new InHtml(
            HtmlRoot.Program,
            /* isInAttribute */ true,
            /* isInInterpolation */ false,
            /* isInlineEventHandler */ false,
            /* isStyleAttribute */ false,
            QuoteStyle.Double,
            /* hasSingleQuotes */ false,
            /* hasBabelTree */ false,
          ),
          [Binding.Parameters, flavor],
        ),
      ),
    );
  if (startsWithText(name2, "@") || startsWithText(name2, "v-on:")) {
    // `printVueVOnDirective`
    const syntax = isTypescript ? Syntax.BabelTs : Syntax.Babel;
    return (
      printerPrintAttributeWith(self, attr, printer =>
        printer.out.foreign<boolean>(f => writeExpression(f, value, isTypescript, expression, Hug.Expression)),
      ) ||
      printerPrintAttributeWith(self, attr, printer =>
        printer.out.foreign(f =>
          writeProgramInAttribute(
            f,
            value,
            syntax,
            new InHtml(
              HtmlRoot.VueEventBinding,
              /* isInAttribute */ true,
              /* isInInterpolation */ false,
              /* isInlineEventHandler */ false,
              /* isStyleAttribute */ false,
              QuoteStyle.Double,
              /* hasSingleQuotes */ false,
              /* hasBabelTree */ false,
            ),
            Hug.Expression,
          ),
        ),
      )
    );
  }
  let root: HtmlRoot;
  if (startsWithText(name2, ":") || startsWithText(name2, ".") || startsWithText(name2, "v-bind:")) root = HtmlRoot.VueExpression;
  else if (startsWithText(name2, "v-")) root = HtmlRoot.JsExpression;
  else return false;
  const root2 = root;
  return printerPrintAttributeWith(self, attr, printer =>
    printer.out.foreign(f =>
      writeExpression(
        f,
        value,
        isTypescript,
        new InHtml(
          root2,
          /* isInAttribute */ true,
          /* isInInterpolation */ false,
          /* isInlineEventHandler */ false,
          /* isStyleAttribute */ false,
          QuoteStyle.Double,
          /* hasSingleQuotes */ false,
          /* hasBabelTree */ false,
        ),
        Hug.Expression,
      ),
    ),
  );
}

// From src/format/html/vue.rs:
// Formats Vue attributes. A port of Prettier's `language-html/embed/vue-*.js`.
