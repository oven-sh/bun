"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, trimAscii, trimAsciiEnd, trimAsciiStart } from "../../../rust/buf.ts";
import { type Bytes, cut, isAsciiBlank, isText } from "../../../rust/bytes.ts";
import { holdsFor, unreachable } from "../../../rust/core.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { contains, indexOf } from "../../bun-core/string/immutable.ts";
import { trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { wtf8LenUtf16 } from "../../bun-core/string/immutable/wtf8-text.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import { vecExprFlagsDefault } from "../../common/answers.ts";
import {
  FLAGS_HAS_CONDITION,
  FLAGS_HAS_DANGLING_SPACES,
  FLAGS_HAS_END_SPAN,
  FLAGS_HAS_HTM_COMPONENT_CLOSING_TAG,
  FLAGS_HAS_LEADING_SPACES,
  FLAGS_HAS_TRAILING_SPACES,
  FLAGS_IS_DANGLING_SPACE_SENSITIVE,
  FLAGS_IS_INDENTATION_SENSITIVE,
  FLAGS_IS_IN_V_PRE,
  FLAGS_IS_LEADING_SPACE_SENSITIVE,
  FLAGS_IS_SELF_CLOSING,
  FLAGS_IS_TRAILING_SPACE_SENSITIVE,
  FLAGS_IS_WHITESPACE_SENSITIVE,
  FLAGS_PRESERVES_CONTENT,
  Kind,
  Node,
} from "./ast.ts";
import { Display } from "./data.ts";
import { type Options, ParserKind } from "./index.ts";
import { Span } from "./lexer.ts";
import { type Tree, isPreLike, isScriptLikeTag } from "./utilities.ts";
import { HtmlWhitespaceSensitivity } from "../options.ts";
import { checkForTree } from "../stack.ts";
import { type Cow, CowKind, cowDefault_739, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { isSafeToRecurse } from "../../model/core/util.ts";

class Preprocessor implements Value {
  constructor(
    public tree: Pinned<Tree>,
    readonly options: Pinned<Options>,
    readonly stackCheck: StackCheck,
    public isNestedTooDeeply: boolean,
  ) {}

  visit(this: Pinned<Preprocessor>, id: u32, isInSvgForeignObject: boolean, svgTextEdges: SvgTextEdges | null): void {
    if (!isSafeToRecurse(this.stackCheck)) {
      this.isNestedTooDeeply = true;
      return;
    }
    const hasChildrenProperty = this.tree.nodes.room[id].hasChildrenProperty();
    if (hasChildrenProperty) {
      this.removeIgnorableFirstLf(id);
      this.mergeIeConditionalStartEndCommentIntoElementOpeningTag(id);
      this.mergeCdataIntoText(id);
      this.extractInterpolation(id);
    }
    this.extractWhitespaces(id);
    let next: u32 | null = this.tree.firstChild(id);
    for (;;) {
      const child = next;
      if (child === null) break;
      next = this.tree.next(child);
      const isInSvgForeignObject2 = isInSvgForeignObject || this.isSvgForeignObject(child);
      const nextCssDisplay = this.tree.cssDisplay(child, isInSvgForeignObject2, this.options);
      this.tree.nodes.room[child].cssDisplay = nextCssDisplay;
      this.addIsSelfClosing(child);
      this.addHasHtmComponentClosingTag(child);
      const holds =
        this.options.parser.kind === ParserKind.Vue &&
        (this.tree.nodes.room[id].has(FLAGS_IS_IN_V_PRE) || this.tree.withAttrs(child).some(x => isText(cowDeref_U8s(x.name), "v-pre")));
      if (holds) this.tree.nodes.room[child].flags = (this.tree.nodes.room[child].flags | FLAGS_IS_IN_V_PRE) >>> 0;
    }
    if (hasChildrenProperty) this.addIsSpaceSensitive(id, svgTextEdges);
    let nextFirstChild: u32 | null = this.tree.firstChild(id);
    for (;;) {
      const child = nextFirstChild;
      if (child === null) break;
      nextFirstChild = this.tree.next(child);
      const kind = this.tree.nodes.room[child].kind;
      if (!(kind === Kind.Text || kind === Kind.Comment || kind === Kind.DocType)) {
        const isInSvgForeignObject2 = isInSvgForeignObject || this.isSvgForeignObject(child);
        const svgTextEdges2: SvgTextEdges | null = isInSvgForeignObject2 ? null : this.svgTextEdges(child, svgTextEdges);
        this.visit(child, isInSvgForeignObject2, svgTextEdges2);
      }
    }
    if (hasChildrenProperty) this.mergeSimpleElementIntoText(id);
    // Prettier does this when it prints the block.
    if (this.tree.nodes.room[id].kind === Kind.AngularControlFlowBlock) {
      const first = this.tree.firstChild(id);
      const last = this.tree.lastChild(id);
      if (first !== null && last !== null) {
        this.tree.nodes.room[first].flags = (this.tree.nodes.room[first].flags | FLAGS_HAS_LEADING_SPACES) >>> 0;
        this.tree.nodes.room[last].flags = (this.tree.nodes.room[last].flags | FLAGS_HAS_TRAILING_SPACES) >>> 0;
      }
    }
    // Cached, because every child without an end tag checks it when it's printed.
    const preservesContent = this.tree.shouldPreserveContent(id, this.options);
    if (preservesContent) this.tree.nodes.room[id].flags = (this.tree.nodes.room[id].flags | FLAGS_PRESERVES_CONTENT) >>> 0;
    else this.tree.nodes.room[id].flags = (this.tree.nodes.room[id].flags & ~FLAGS_PRESERVES_CONTENT) >>> 0;
  }

  isSvgForeignObject(this: Pinned<Preprocessor>, id: u32): boolean {
    const node = this.tree.nodes.room[id];
    return node.kind === Kind.Element && isText(node.namespace, "svg") && isText(cowDeref_U8s(node.name), "foreignObject");
  }

  /** Returns the edges of `id`. `parentEdges` is `null` if the parent isn't in a `<text>`. */
  svgTextEdges(this: Pinned<Preprocessor>, id: u32, parentEdges: SvgTextEdges | null): SvgTextEdges | null {
    const node = this.tree.nodes.room[id];
    if (node.kind !== Kind.Element || !isText(node.namespace, "svg")) return null;
    if (parentEdges === null) {
      const isIgnored = this.options.format.htmlWhitespaceSensitivity === HtmlWhitespaceSensitivity.Ignore;
      return isText(cowDeref_U8s(node.name), "text") && !isIgnored ? new SvgTextEdges(false, false) : null;
    }
    return new SvgTextEdges(
      !node.has(FLAGS_HAS_LEADING_SPACES) && (this.tree.prev(id) !== null || parentEdges.start),
      !node.has(FLAGS_HAS_TRAILING_SPACES) && (this.tree.next(id) !== null || parentEdges.end),
    );
  }

  removeIgnorableFirstLf(this: Pinned<Preprocessor>, id: u32): void {
    const node = this.tree.nodes.room[id];
    // With a merged condition, the first child was still a comment when Prettier ran this step.
    if (node.kind !== Kind.Element || !node.tagDefinition.ignoreFirstLf || node.has(FLAGS_HAS_CONDITION)) return;
    const first = this.tree.firstChild(id);
    if (first === null) return;
    if (this.tree.nodes.room[first].kind !== Kind.Text) return;
    const all = cowDeref_U8s(this.tree.nodes.room[first].value);
    if (!(all.length > 0 && all[0] === 10)) return;
    if (cowDeref_U8s(this.tree.nodes.room[first].value).length === 1) {
      this.tree.remove(first);
      return;
    }
    this.tree.nodes.room[first].value = slice(this.tree.nodes.room[first].value, 1, cowDeref_U8s(this.tree.nodes.room[first].value).length);
  }

  /** `<!--[if ...]><!--><target><!--<![endif]-->` */
  mergeIeConditionalStartEndCommentIntoElementOpeningTag(this: Pinned<Preprocessor>, id: u32): void {
    let next: u32 | null = this.tree.firstChild(id);
    for (;;) {
      const child = next;
      if (child === null) break;
      next = this.tree.next(child);
      if (this.tree.nodes.room[child].kind !== Kind.Element) continue;
      const startComment = this.tree.prev(child);
      const endComment = this.tree.firstChild(child);
      if (!(startComment !== null && endComment !== null)) continue;
      const startSpan = this.tree.nodes.room[child].startSpan;
      const isTarget =
        this.tree.nodes.room[startComment].kind === Kind.IeConditionalStartComment &&
        this.tree.nodes.room[startComment].span.end === startSpan.start &&
        this.tree.nodes.room[endComment].kind === Kind.IeConditionalEndComment &&
        this.tree.nodes.room[endComment].span.start === startSpan.end;
      if (!isTarget) continue;
      this.tree.remove(startComment);
      this.tree.remove(endComment);
      const startSpan2 = Span.new(this.tree.nodes.room[startComment].span.start, this.tree.nodes.room[endComment].span.end);
      const condition = this.tree.nodes.room[startComment].value;
      this.tree.nodes.room[startComment].value = cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
      const node = this.tree.nodes.room[child];
      node.value = condition;
      node.flags = (node.flags | FLAGS_HAS_CONDITION) >>> 0;
      node.span = Span.new(startSpan2.start, node.span.end);
      node.startSpan = startSpan2;
    }
  }

  /** `mergeNodeIntoText`, for CDATA sections. */
  mergeCdataIntoText(this: Pinned<Preprocessor>, id: u32): void {
    let next: u32 | null = this.tree.firstChild(id);
    for (;;) {
      const child = next;
      if (child === null) break;
      next = this.tree.next(child);
      const kind = this.tree.nodes.room[child].kind;
      if (kind !== Kind.Text) {
        if (kind === Kind.Cdata) {
          const node = this.tree.nodes.room[child];
          node.kind = Kind.Text;
          node.value = {
            kind: CowKind.Owned,
            value: pinned(concat(letters("<![CDATA["), cowDeref_U8s(node.value), letters("]]>"))),
          } as Cow<Bytes, Pinned<Buf>>;
        } else {
          continue;
        }
      }
      const prev = this.tree.prev(child);
      if (!(prev !== null && this.tree.nodes.room[prev].kind === Kind.Text)) continue;
      const value = this.tree.nodes.room[child].value;
      this.tree.nodes.room[child].value = cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
      const end = this.tree.nodes.room[child].span.end;
      const node = this.tree.nodes.room[prev];
      const x = node.value;
      if (x.kind === CowKind.Borrowed) node.value = { kind: CowKind.Owned, value: pinned(Buf.of(x.value)) } as Cow<Bytes, Pinned<Buf>>;
      const nodeX = node.value;
      if (nodeX.kind === CowKind.Borrowed) unreachable();
      nodeX.value.add(cowDeref_U8s(value));
      node.span = node.span.withEnd(end);
      this.tree.remove(child);
    }
  }

  extractInterpolation(this: Pinned<Preprocessor>, id: u32): void {
    // `canHaveInterpolation`
    if (this.options.parser.kind === ParserKind.Html || isScriptLikeTag(this.tree.nodes.room[id], this.options)) return;
    // Vue doesn't compile anything under `v-pre`, so `{{a+b}}` is rendered as text. Prettier prints `{{ a + b }}`.
    if (this.tree.nodes.room[id].has(FLAGS_IS_IN_V_PRE)) return;
    let next: u32 | null = this.tree.firstChild(id);
    for (;;) {
      const child = next;
      if (child === null) break;
      next = this.tree.next(child);
      if (this.tree.nodes.room[child].kind !== Kind.Text) continue;
      if (cowDeref_U8s(this.tree.nodes.room[child].value).length === 0) {
        this.tree.remove(child);
        continue;
      }
      if (!contains(cowDeref_U8s(this.tree.nodes.room[child].value), letters("{{"))) {
        // `start.moveBy(value.length)`: a merged text's value is shorter than the source between its start and
        // its end.
        const node = this.tree.nodes.room[child];
        if (cowDeref_U8s(node.value).length !== node.span.len()) {
          const units = wtf8LenUtf16(cowDeref_U8s(node.value));
          node.span = node.span.withEnd(movedBy(this.options.originalText, node.span.start, units));
        }
        continue;
      }
      const value = this.tree.nodes.room[child].value;
      this.tree.nodes.room[child].value = cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
      const base = this.tree.nodes.room[child].span.start;
      // `value.split(/\{\{(.+?)\}\}/s)`
      let from: usize = 0;
      for (;;) {
        const index = indexOf(cut(cowDeref_U8s(value), from), letters("{{"));
        let found: [usize, usize] | null;
        if (index !== null) {
          const f = (open: usize): [usize, usize] | null => {
            const all = cowDeref_U8s(value);
            const from2 = open + 3;
            if (from2 > all.length) return null;
            const close = indexOf(cut(all, from2), letters("}}"));
            if (close === null) return null;
            return [open, open + 3 + close];
          };
          found = f(from + index);
        } else {
          found = null;
        }
        const textEnd = found !== null ? found[0] : cowDeref_U8s(value).length;
        if (textEnd > from) {
          const span = Span.new((base + (from >>> 0)) >>> 0, (base + (textEnd >>> 0)) >>> 0);
          const text = this.tree.add(Node.text(slice(value, from, textEnd), span));
          this.tree.insertBefore(child, text);
        }
        if (found === null) break;
        const [open, close] = found;
        const inner = Span.new((((base + (open >>> 0)) >>> 0) + 2) >>> 0, (base + (close >>> 0)) >>> 0);
        const interpolation = this.tree.add(Node.new(Kind.Interpolation, Span.new((inner.start - 2) >>> 0, (inner.end + 2) >>> 0)));
        const text = this.tree.add(Node.text(slice(value, open + 2, close), inner));
        this.tree.appendChild(interpolation, text);
        this.tree.insertBefore(child, interpolation);
        from = close + 2;
      }
      this.tree.remove(child);
    }
  }

  extractWhitespaces(this: Pinned<Preprocessor>, id: u32): void {
    const first = this.tree.firstChild(id);
    const isBlank =
      first === null ||
      (this.tree.next(first) === null &&
        this.tree.nodes.room[first].kind === Kind.Text &&
        trimAscii(cowDeref_U8s(this.tree.nodes.room[first].value)).length === 0);
    if (isBlank) {
      const hasDanglingSpaces = this.tree.hasChildren(id);
      if (hasDanglingSpaces) this.tree.nodes.room[id].flags = (this.tree.nodes.room[id].flags | FLAGS_HAS_DANGLING_SPACES) >>> 0;
      else this.tree.nodes.room[id].flags = (this.tree.nodes.room[id].flags & ~FLAGS_HAS_DANGLING_SPACES) >>> 0;
      this.tree.clearChildren(id);
      return;
    }
    const isWhitespaceSensitive = this.tree.isWhitespaceSensitive(id, this.options);
    const isIndentationSensitive = isPreLike(this.tree.nodes.room[id]);
    if (!isWhitespaceSensitive) {
      let nextChild: u32 | null = this.tree.firstChild(id);
      for (;;) {
        const child = nextChild;
        if (child === null) break;
        const prev = this.tree.prev(child);
        const next = this.tree.next(child);
        nextChild = next;
        if (this.tree.nodes.room[child].kind !== Kind.Text) continue;
        const cow = this.tree.nodes.room[child].value;
        const leading = cowDeref_U8s(cow).length - trimAsciiStart(cowDeref_U8s(cow)).length;
        const all = cowDeref_U8s(cow);
        const trailing = cowDeref_U8s(cow).length - leading - trimAsciiEnd(cut(all, leading)).length;
        const isAllWhitespace = leading + trailing === cowDeref_U8s(cow).length;
        const isEmpty = cowDeref_U8s(cow).length === 0;
        if (isAllWhitespace) {
          this.tree.remove(child);
        } else {
          const node = this.tree.nodes.room[child];
          node.value = slice(node.value, leading, cowDeref_U8s(node.value).length - trailing);
          node.span = Span.new((node.span.start + (leading >>> 0)) >>> 0, Math.max(node.span.end - (trailing >>> 0), 0));
          if (leading > 0) node.flags = (node.flags | FLAGS_HAS_LEADING_SPACES) >>> 0;
          else node.flags = (node.flags & ~FLAGS_HAS_LEADING_SPACES) >>> 0;
          if (trailing > 0) node.flags = (node.flags | FLAGS_HAS_TRAILING_SPACES) >>> 0;
          else node.flags = (node.flags & ~FLAGS_HAS_TRAILING_SPACES) >>> 0;
        }
        if ((leading > 0 || (isAllWhitespace && !isEmpty)) && prev !== null)
          this.tree.nodes.room[prev].flags = (this.tree.nodes.room[prev].flags | FLAGS_HAS_TRAILING_SPACES) >>> 0;
        if ((trailing > 0 || (isAllWhitespace && !isEmpty)) && next !== null)
          this.tree.nodes.room[next].flags = (this.tree.nodes.room[next].flags | FLAGS_HAS_LEADING_SPACES) >>> 0;
      }
    }
    if (isWhitespaceSensitive) this.tree.nodes.room[id].flags = (this.tree.nodes.room[id].flags | FLAGS_IS_WHITESPACE_SENSITIVE) >>> 0;
    else this.tree.nodes.room[id].flags = (this.tree.nodes.room[id].flags & ~FLAGS_IS_WHITESPACE_SENSITIVE) >>> 0;
    if (isIndentationSensitive) this.tree.nodes.room[id].flags = (this.tree.nodes.room[id].flags | FLAGS_IS_INDENTATION_SENSITIVE) >>> 0;
    else this.tree.nodes.room[id].flags = (this.tree.nodes.room[id].flags & ~FLAGS_IS_INDENTATION_SENSITIVE) >>> 0;
  }

  addIsSelfClosing(this: Pinned<Preprocessor>, id: u32): void {
    const node = this.tree.nodes.room[id];
    const isSelfClosing =
      !node.hasChildrenProperty() ||
      (node.kind === Kind.Element && (node.tagDefinition.isVoid || (node.has(FLAGS_HAS_END_SPAN) && node.startSpan.equals(node.endSpan))));
    if (isSelfClosing) node.flags = (node.flags | FLAGS_IS_SELF_CLOSING) >>> 0;
    else node.flags = (node.flags & ~FLAGS_IS_SELF_CLOSING) >>> 0;
  }

  addHasHtmComponentClosingTag(this: Pinned<Preprocessor>, id: u32): void {
    const node = this.tree.nodes.room[id];
    if (node.kind !== Kind.Element) return;
    // `/^<\s*\/\s*\/\s*>$/`
    const span = node.getEndSpan();
    let hasHtmComponentClosingTag: boolean;
    if (span !== null) {
      block: {
        const rest = stripPrefix(span.of(this.options.originalText), "<");
        if (rest === null) {
          hasHtmComponentClosingTag = false;
          break block;
        }
        let rest2 = rest;
        const all = "//>";
        for (let i = 0; i < 3; i++) {
          const expected = all.charCodeAt(i);
          const rest = trimJsWhitespaceStart(rest2);
          if (rest.length > 0) {
            const first = rest[0];
            const after = cut(rest, 1);
            if (first === expected) {
              rest2 = after;
              continue;
            }
          }
          hasHtmComponentClosingTag = false;
          break block;
        }
        hasHtmComponentClosingTag = rest2.length === 0;
      }
    } else {
      hasHtmComponentClosingTag = false;
    }
    if (hasHtmComponentClosingTag) node.flags = (node.flags | FLAGS_HAS_HTM_COMPONENT_CLOSING_TAG) >>> 0;
    else node.flags = (node.flags & ~FLAGS_HAS_HTM_COMPONENT_CLOSING_TAG) >>> 0;
  }

  addIsSpaceSensitive(this: Pinned<Preprocessor>, id: u32, svgTextEdges: SvgTextEdges | null): void {
    const first = this.tree.firstChild(id);
    if (first === null) {
      const isSensitive =
        this.tree.isDanglingSpaceSensitive(id, this.options) || (svgTextEdges !== null && svgTextEdges.start && svgTextEdges.end);
      if (isSensitive) this.tree.nodes.room[id].flags = (this.tree.nodes.room[id].flags | FLAGS_IS_DANGLING_SPACE_SENSITIVE) >>> 0;
      else this.tree.nodes.room[id].flags = (this.tree.nodes.room[id].flags & ~FLAGS_IS_DANGLING_SPACE_SENSITIVE) >>> 0;
      return;
    }
    let next: u32 | null = first;
    for (;;) {
      const child = next;
      if (child === null) break;
      next = this.tree.next(child);
      let isLeading = this.tree.isLeadingSpaceSensitive(child, this.options);
      let isTrailing = this.tree.isTrailingSpaceSensitive(child, this.options);
      // Prettier treats every SVG element as a block and puts it on its own line. Inside a `<text>` the elements
      // are one run of text, so `H<tspan>2</tspan>O` would render as "H 2 O". Nodes that already have whitespace
      // next to them keep Prettier's behavior.
      if (svgTextEdges !== null) {
        const node = this.tree.nodes.room[child];
        const prev = this.tree.prev(child);
        isLeading ||= prev !== null ? !node.has(FLAGS_HAS_LEADING_SPACES) : svgTextEdges.start;
        isTrailing ||= next !== null ? !node.has(FLAGS_HAS_TRAILING_SPACES) : svgTextEdges.end;
      }
      if (isLeading) this.tree.nodes.room[child].flags = (this.tree.nodes.room[child].flags | FLAGS_IS_LEADING_SPACE_SENSITIVE) >>> 0;
      else this.tree.nodes.room[child].flags = (this.tree.nodes.room[child].flags & ~FLAGS_IS_LEADING_SPACE_SENSITIVE) >>> 0;
      if (isTrailing) this.tree.nodes.room[child].flags = (this.tree.nodes.room[child].flags | FLAGS_IS_TRAILING_SPACE_SENSITIVE) >>> 0;
      else this.tree.nodes.room[child].flags = (this.tree.nodes.room[child].flags & ~FLAGS_IS_TRAILING_SPACE_SENSITIVE) >>> 0;
    }
    this.keepInlineContentJoinedAcrossHiddenBlocks(first);
    // In order, so each node sees the final flag of its previous sibling and the not yet adjusted flag of its next
    // one.
    let next2: u32 | null = first;
    for (;;) {
      const child = next2;
      if (child === null) break;
      next2 = this.tree.next(child);
      const prevOf = this.tree.prevOf(child);
      if (prevOf !== null && !prevOf.has(FLAGS_IS_TRAILING_SPACE_SENSITIVE))
        this.tree.nodes.room[child].flags = (this.tree.nodes.room[child].flags & ~FLAGS_IS_LEADING_SPACE_SENSITIVE) >>> 0;
      const nextOf = this.tree.nextOf(child);
      if (nextOf !== null && !nextOf.has(FLAGS_IS_LEADING_SPACE_SENSITIVE))
        this.tree.nodes.room[child].flags = (this.tree.nodes.room[child].flags & ~FLAGS_IS_TRAILING_SPACE_SENSITIVE) >>> 0;
    }
  }

  /** True for an element that renders nothing inline but that Prettier treats as a block. */
  isHiddenBlock(this: Pinned<Preprocessor>, id: u32): boolean {
    const node = this.tree.nodes.room[id];
    if (!(node.kind === Kind.Element && node.cssDisplay === Display.Block && node.namespace.length === 0)) return false;
    const all = cowDeref_U8s(node.name);
    return isText(all, "script") || isText(all, "dialog") || isText(all, "param") || isText(all, "source") || isText(all, "track");
  }

  /**
   * Prettier puts a hidden block on its own line, so `a<script></script>b` renders as "a b". If the content before
   * and after it is inline and there's no whitespace in between, this marks all of it as whitespace-sensitive so
   * that none is added. `first` is the first sibling. The siblings must already have the sensitivity flags that
   * Prettier computes.
   */
  keepInlineContentJoinedAcrossHiddenBlocks(this: Pinned<Preprocessor>, first: u32): void {
    let next: u32 | null = first;
    for (;;) {
      const start = next;
      if (start === null) break;
      next = this.tree.next(start);
      if (!this.isHiddenBlock(start)) continue;
      let end: u32 = start;
      for (;;) {
        const it = this.tree.next(end);
        if (!(it !== null && this.isHiddenBlock(it) && !this.tree.nodes.room[it].has(FLAGS_HAS_LEADING_SPACES))) break;
        end = it;
      }
      next = this.tree.next(end);
      const before = this.tree.prev(start);
      const leading = FLAGS_IS_LEADING_SPACE_SENSITIVE | FLAGS_HAS_LEADING_SPACES;
      const trailing = FLAGS_IS_TRAILING_SPACE_SENSITIVE | FLAGS_HAS_TRAILING_SPACES;
      if (
        (this.tree.nodes.room[start].flags & leading) >>> 0 !== FLAGS_IS_LEADING_SPACE_SENSITIVE ||
        (this.tree.nodes.room[end].flags & trailing) >>> 0 !== FLAGS_IS_TRAILING_SPACE_SENSITIVE
      )
        continue;
      const holds =
        before === null ||
        holdsFor(this.tree.nodes.room[before], node =>
          holdsFor(node.kind, kind => !(kind === Kind.FrontMatter || kind === Kind.AngularControlFlowBlock)),
        );
      if (!holds) continue;
      const holds2 =
        next === null ||
        holdsFor(this.tree.nodes.room[next], node =>
          holdsFor(node.kind, kind => !(kind === Kind.FrontMatter || kind === Kind.AngularControlFlowBlock)),
        );
      if (!holds2) continue;
      if (before !== null)
        this.tree.nodes.room[before].flags = (this.tree.nodes.room[before].flags | FLAGS_IS_TRAILING_SPACE_SENSITIVE) >>> 0;
      if (next !== null) this.tree.nodes.room[next].flags = (this.tree.nodes.room[next].flags | FLAGS_IS_LEADING_SPACE_SENSITIVE) >>> 0;
      let hidden: u32 | null = start;
      for (;;) {
        if (hidden === null) break;
        this.tree.nodes.room[hidden].flags =
          (this.tree.nodes.room[hidden].flags | (FLAGS_IS_LEADING_SPACE_SENSITIVE | FLAGS_IS_TRAILING_SPACE_SENSITIVE)) >>> 0;
        const x = this.tree.next(hidden);
        hidden = x !== null && hidden !== end ? x : null;
      }
    }
  }

  isSimpleElement(this: Pinned<Preprocessor>, id: u32): boolean {
    const node = this.tree.nodes.room[id];
    let holds: boolean = node.kind === Kind.Element && !node.hasAttrs() && !node.hasStartTagComments();
    if (holds) {
      const only = this.tree.onlyChild(id);
      if (only !== null) {
        const node = this.tree.nodes.room[only];
        const it = node.kind === Kind.Text && !cowDeref_U8s(node.value).some(x => isAsciiBlank(x));
        holds = it && (node.flags & (FLAGS_HAS_LEADING_SPACES | FLAGS_HAS_TRAILING_SPACES)) === 0;
      } else {
        holds = false;
      }
    }
    if (!(
      holds &&
      node.has(FLAGS_IS_LEADING_SPACE_SENSITIVE | FLAGS_IS_TRAILING_SPACE_SENSITIVE) &&
      (node.flags & (FLAGS_HAS_LEADING_SPACES | FLAGS_HAS_TRAILING_SPACES)) === 0
    ))
      return false;
    const prevOf = this.tree.prevOf(id);
    if (!(prevOf !== null && prevOf.kind === Kind.Text)) return false;
    const nextOf = this.tree.nextOf(id);
    return nextOf !== null && nextOf.kind === Kind.Text;
  }

  mergeSimpleElementIntoText(this: Pinned<Preprocessor>, id: u32): void {
    let nextChild: u32 | null = this.tree.firstChild(id);
    for (;;) {
      const child = nextChild;
      if (child === null) break;
      nextChild = this.tree.next(child);
      if (!this.isSimpleElement(child)) continue;
      const prev = this.tree.prev(child);
      const next = this.tree.next(child);
      const only = this.tree.firstChild(child);
      if (!(prev !== null && next !== null && only !== null)) continue;
      nextChild = this.tree.next(next);
      const old = this.tree.nodes.room[prev].value;
      this.tree.nodes.room[prev].value = cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
      const value: Pinned<Buf> = old.kind === CowKind.Borrowed ? Buf.of(old.value) : old.value;
      const [namespace, name] = this.tree.nodes.room[child].rawName();
      const all: Lasting<[Bytes, Bytes][]> = [
        [letters("<"), cowDeref_U8s(this.tree.nodes.room[only].value)],
        [letters("</"), cowDeref_U8s(this.tree.nodes.room[next].value)],
      ];
      for (const [open, close] of all) {
        value.add(open);
        if (namespace.length !== 0) {
          value.add(namespace);
          value.push(ch(":"));
        }
        value.add(name);
        value.push(ch(">"));
        value.add(close);
      }
      const end = this.tree.nodes.room[next].span.end;
      const flags = this.tree.nodes.room[next].flags;
      const text = this.tree.nodes.room[prev];
      text.value = { kind: CowKind.Owned, value } as Cow<Bytes, Pinned<Buf>>;
      text.span = text.span.withEnd(end);
      if ((flags & FLAGS_IS_TRAILING_SPACE_SENSITIVE) !== 0) text.flags = (text.flags | FLAGS_IS_TRAILING_SPACE_SENSITIVE) >>> 0;
      else text.flags = (text.flags & ~FLAGS_IS_TRAILING_SPACE_SENSITIVE) >>> 0;
      if ((flags & FLAGS_HAS_TRAILING_SPACES) !== 0) text.flags = (text.flags | FLAGS_HAS_TRAILING_SPACES) >>> 0;
      else text.flags = (text.flags & ~FLAGS_HAS_TRAILING_SPACES) >>> 0;
      this.tree.remove(child);
      this.tree.remove(next);
    }
  }
}

/**
 * Tracks whether whitespace at the start and at the end of an SVG `<text>`, or of an element inside one, would be
 * rendered. It's collapsed next to other whitespace and at either end of the `<text>`.
 */
class SvgTextEdges implements Value {
  constructor(
    readonly start: boolean,
    readonly end: boolean,
  ) {}
}

/** Returns false if the tree is nested too deeply. */
export function preprocess(tree: Pinned<Tree>, options: Pinned<Options>): boolean {
  const root = tree.root;
  const next = tree.cssDisplay(root, false, options);
  tree.nodes.room[root].cssDisplay = next;
  const preprocessor = pinned(new Preprocessor(tree, options, /* stackCheck */ checkForTree(), /* isNestedTooDeeply */ false));
  preprocessor.visit(root, false, null);
  return !preprocessor.isNestedTooDeeply;
}

/** `value[start..end]` */
export function slice(value: Cow<Bytes, Pinned<Buf>>, start: usize, end: usize): Cow<Bytes, Pinned<Buf>> {
  if (value.kind === CowKind.Borrowed) return { kind: CowKind.Borrowed, value: cut(value.value, start, end) };
  return { kind: CowKind.Owned, value: pinned(Buf.of(cut(value.value.room, start, end))) };
}

/** `ParseLocation.moveBy`: returns the offset `units` UTF-16 code units after `start` in `text`. */
function movedBy(text: Bytes, start: u32, units: u32): u32 {
  let at: usize = start;
  while (units > 0) {
    if (at >= text.length) break;
    const first = text[at];
    let len: usize;
    matched: {
      if (first < 192) {
        len = 1;
        break matched;
      }
      if (first >= 192 && first < 224) {
        len = 2;
        break matched;
      }
      switch (first) {
        case 224:
        case 225:
        case 226:
        case 227:
        case 228:
        case 229:
        case 230:
        case 231:
        case 232:
        case 233:
        case 234:
        case 235:
        case 236:
        case 237:
        case 238:
        case 239:
          len = 3;
          break matched;
      }
      len = 4;
    }
    units = Math.max(units - (len === 4 ? 2 : 1), 0);
    at += len;
  }
  return Math.min(at, text.length) >>> 0;
}
