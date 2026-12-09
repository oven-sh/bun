"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, endsWithText, isSame, isText, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, USIZE_MAX, orderOf } from "../../../../rust/core.ts";
import { Vec, pinned, roomy } from "../../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { replaceOwned } from "../../../bun-core/index.ts";
import {
  type SplitIterator,
  contains,
  containsChar,
  immutableCountChar,
  immutableLastIndexOfChar,
  indexOf,
  indexOfAny,
  indexOfCharUsize,
  lastIndexOf,
  split,
  splitOnceChar,
} from "../../../bun-core/string/immutable.ts";
import { elementLengthUtf8IntoUtf16 } from "../../../bun-core/string/immutable/unicode.ts";
import {
  isAllUnicodeWhitespace,
  trimUnicodeWhitespace,
  trimUnicodeWhitespaceStart,
  unicodeWhitespaceLen,
} from "../../../bun-core/string/immutable/whitespace.ts";
import { sortSliceByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { embeddedOptions, formatEmbeddedJs, formatTypeViaFormatter, isJsTsLang, updateTemplateDepth } from "./embedded.ts";
import { processImportTags } from "./imports.ts";
import type { LineBuffer } from "./line-buffer.ts";
import { formatDescription } from "./markdown.ts";
import {
  appendTrailingDot,
  capitalizeFirst,
  normalizeMarkdownEmphasis,
  normalizeTagKind,
  normalizeType,
  normalizeTypePreserveQuotes,
  normalizeTypeReturn,
  stripJsdocStarsPreserveNewlines,
  stripOptionalTypeSuffix,
} from "./normalize.ts";
import { reorderParamTags } from "./param-order.ts";
import {
  type FormattedJsdoc,
  FormattedJsdocKind,
  JSDOC_FORMATTER_CONTINUATION_INDENT,
  formatDefaultValue,
  isKnownTag,
  isNamedGenericTag,
  isTagsGroupCondition,
  isTagsGroupHead,
  isTypeCommentTag,
  isTypeNameCommentTag,
  shouldPreserveDescriptionVerbatim,
  shouldRemoveEmptyTag,
  shouldSkipCapitalize,
  shouldSkipDescriptionFormatting,
  stripDefaultIsSuffix,
  tagSortPriority,
} from "./serialize.ts";
import { trimEndMatches, trimStartMatches } from "./text.ts";
import { CommentLineStrategy, type FormatOptions, IndentStyle, type JsdocOptions } from "../../options.ts";
import type { Stack } from "../../stack.ts";
import { slice as astSlice } from "../../../lint/ast/index.ts";
import { type JSDoc, JSDocTag, JSDocTagKindPart, slice as astJsdocSlice } from "../../../lint/ast/jsdoc.ts";
import type { File } from "../../../lint/runner.ts";
import { Span } from "../../../lint/span.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";

/** Returns `text` without the indentation that all its lines share, removing at most `baseIndent` columns. */
function dedentLines(text: Bytes, baseIndent: usize): Buf {
  const hasLastLineBreak = endsWithText(text, "\n");
  const count = text.length === 0 ? 0 : immutableCountChar(text, 10) + bitOf(!hasLastLineBreak);
  const iterator = split(text, letters("\n"));
  let best: usize | null = null;
  let top: usize | null = null;
  until: {
    let count2 = 0;
    let count3 = 0;
    for (;;) {
      if (count3 >= count) break until;
      const line = iterator.iteratorNext();
      if (line === null) break;
      count3++;
      const i = count2++;
      const line2 = i + 1 < count || hasLastLineBreak ? (stripSuffix(line, "\r") ?? line) : line;
      if (isAllUnicodeWhitespace(line2)) continue;
      const item = line2.length - trimUnicodeWhitespaceStart(line2).length;
      if (top === null || orderOf(item, top) < 0) {
        best = item;
        top = item;
      }
    }
  }
  for (const item of [baseIndent] as const) {
    if (top === null || orderOf(item, top) < 0) {
      best = item;
      top = item;
    }
  }
  const minIndent = best ?? 0;
  const result = pinned(new Buf(text.length));
  const hasLastLineBreak2 = endsWithText(text, "\n");
  const count2 = text.length === 0 ? 0 : immutableCountChar(text, 10) + bitOf(!hasLastLineBreak2);
  const iterator2 = split(text, letters("\n"));
  let count3 = 0;
  let count4 = 0;
  let count5 = 0;
  while (count5 < count2) {
    const line2 = iterator2.iteratorNext();
    if (line2 === null) break;
    count5++;
    const i = count4++;
    const x = i + 1 < count2 || hasLastLineBreak2;
    const i2 = count3++;
    const line = x ? (stripSuffix(line2, "\r") ?? line2) : line2;
    if (i2 > 0) result.push(10);
    if (!isAllUnicodeWhitespace(line)) result.add(minIndent <= line.length ? cut(line, minIndent) : trimUnicodeWhitespaceStart(line));
  }
  return result.moved();
}

/** The settings for formatting a comment, plus the lines produced so far. */
export class JsdocFormatter implements Value {
  constructor(
    readonly options: JsdocOptions,
    readonly formatOptions: Pinned<FormatOptions>,
    readonly wrapWidth: usize,
    readonly contentLines: Inline<Pinned<LineBuffer>>,
    readonly stack: Pinned<Stack>,
  ) {}

  /** `doc` is a comment in `file`. Returns `null` if the comment should stay as it is. */
  format(this: Pinned<JsdocFormatter>, doc: JSDoc, file: File): FormattedJsdoc | null {
    const content = astSlice(file, doc.commentSpan);
    const description = pinned(doc.comment().parsedPreservingWhitespace());
    if (isAllUnicodeWhitespace(description.bytes())) {
      const text = doc.text;
      const tags = doc.tags;
      let found: Pinned<JSDocTag> | null = null;
      for (const tag of tags) {
        const span = Span.new(tag.at, tag.nameEnd);
        const raw = astJsdocSlice(text, span);
        found = new JSDocTag(new JSDocTagKindPart(raw), text, tag);
        break;
      }
      if (found === null) return { kind: FormattedJsdocKind.Empty };
    }
    const text = doc.text;
    const all = doc.tags;
    const sorted = pinned(roomy<[Pinned<JSDocTag>, Bytes]>(all.length));
    let groupStart: usize = 0;
    let canGroupNextTags: boolean = false;
    for (const item of all) {
      const span = Span.new(item.at, item.nameEnd);
      const raw = astJsdocSlice(text, span);
      const tag = pinned(new JSDocTag(new JSDocTagKindPart(raw), text, item));
      const kind = normalizeTagKind(tag.kind.parsed());
      if (isTagsGroupHead(kind) && canGroupNextTags && sorted.length > groupStart) {
        sortSliceByKey(
          subarray(sorted.room, groupStart, sorted.length),
          given => {
            const kind = given[1];
            return tagSortPriority(kind);
          },
          u32Cmp,
        );
        groupStart = sorted.length;
        canGroupNextTags = false;
      }
      canGroupNextTags ||= isTagsGroupCondition(kind);
      sorted.push([tag, kind]);
    }
    sortSliceByKey(
      subarray(sorted.room, groupStart, sorted.length),
      given => {
        const kind = given[1];
        return tagSortPriority(kind);
      },
      u32Cmp,
    );
    // Merge the description and the `@description` tags.
    const mergedDescription = pinned(Buf.of(trimUnicodeWhitespace(description.bytes())));
    const effectiveTags = pinned(roomy<[Pinned<JSDocTag>, Bytes]>(sorted.length));
    const bytess = sorted.all();
    for (const [tag, normalizedKind] of bytess) {
      if (shouldRemoveEmptyTag(normalizedKind) && isAllUnicodeWhitespace(tag.comment().parsed().bytes())) continue;
      if (!isText(normalizedKind, "description")) {
        effectiveTags.push([tag, normalizedKind]);
        continue;
      }
      const parsed = pinned(tag.comment().parsed());
      const parsed2 = trimUnicodeWhitespace(parsed.bytes());
      if (parsed2.length !== 0) {
        if (mergedDescription.length !== 0) mergedDescription.addShort(0xa0an, 2);
        mergedDescription.add(parsed2);
      }
    }
    const isSingleLine = !containsChar(content, 10);
    // `/** @type */`
    let holds: boolean = mergedDescription.length === 0 && isSingleLine;
    if (holds) {
      done2: {
        if (effectiveTags.length === 1 && isText(effectiveTags.room[0][1], "type")) {
          const tag = effectiveTags.room[0][0];
          if (isAllUnicodeWhitespace(tag.comment().parsed().bytes())) {
            holds = true;
            break done2;
          }
        }
        holds = false;
      }
    }
    if (holds) return null;
    if (mergedDescription.length !== 0) {
      const description = pinned(
        formatDescription(
          mergedDescription.bytes(),
          this.wrapWidth,
          0,
          this.options.capitalizeDescriptions,
          this.formatOptions,
          this.stack,
        ),
      );
      const out = this.contentLines.beginLine();
      if (this.options.descriptionTag) out.addText("@description ");
      out.add(description.bytes());
    }
    reorderParamTags(effectiveTags.all(), file, doc.commentSpan.end);
    const [importLines, parsedImportIndices]: [Pinned<LineBuffer>, Pinned<Vec<usize>>] = processImportTags(
      effectiveTags.all(),
      this.formatOptions.quoteStyle,
    );
    let importLines2: Pinned<LineBuffer> | null = !importLines.isEmpty() ? importLines : null;
    let importsEmitted: boolean = false;
    let prevNormalizedKind: Bytes | null = null;
    let prevTagHadTrailingBlank: boolean = false;
    let firstNonImportTagEmitted: boolean = false;
    const effectiveTagsBytess = effectiveTags.all();
    for (let tagIndex = 0; tagIndex < effectiveTagsBytess.length; tagIndex++) {
      const [tag, normalizedKind] = effectiveTagsBytess[tagIndex];
      if (parsedImportIndices.all().includes(tagIndex)) {
        // All imports are emitted where the first one was.
        const importLines = importLines2;
        importLines2 = null;
        if (importLines !== null) {
          if (!this.contentLines.isEmpty() && !this.contentLines.lastIsEmpty()) this.contentLines.pushEmpty();
          this.contentLines.pushBuf(importLines.buf.moved());
          importsEmitted = true;
          prevNormalizedKind = letters("import");
        }
        continue;
      }
      const isFirstTag = !firstNonImportTagEmitted && !importsEmitted;
      const shouldCapitalize = this.options.capitalizeDescriptions && !shouldSkipCapitalize(normalizedKind) && isKnownTag(normalizedKind);
      if (isFirstTag) {
        if (!this.contentLines.isEmpty() && !this.contentLines.lastIsEmpty()) this.contentLines.pushEmpty();
      } else {
        const prev = prevNormalizedKind ?? NOTHING;
        const hasPrev = prevNormalizedKind !== null;
        const shouldSeparate =
          (hasPrev && isSame(prev, normalizedKind) && (isText(prev, "example") || isText(prev, "typedef") || isText(prev, "callback"))) ||
          (this.options.separateTagGroups
            ? hasPrev && !isSame(prev, normalizedKind)
            : this.options.separateReturnsFromParam
              ? (isText(normalizedKind, "returns") || isText(normalizedKind, "yields")) &&
                hasPrev &&
                !(isText(prev, "returns") || isText(prev, "yields"))
              : (isText(normalizedKind, "typedef") || isText(normalizedKind, "callback")) &&
                hasPrev &&
                !(isText(prev, "typedef") || isText(prev, "callback")) &&
                !(isText(prev, "import") || isText(prev, "template")));
        // Whatever follows an unknown tag is kept, including an empty line.
        const shouldSeparate2 = shouldSeparate || (prevTagHadTrailingBlank && hasPrev && !isKnownTag(prev));
        if (shouldSeparate2 && !this.contentLines.lastIsEmpty()) this.contentLines.pushEmpty();
      }
      firstNonImportTagEmitted = true;
      prevNormalizedKind = normalizedKind as Bytes | null;
      const buffer = pinned(tag.comment().parsedPreservingWhitespace());
      const sourceHasTrailingBlank = endsWithText(buffer.bytes(), "\n\n");
      prevTagHadTrailingBlank = sourceHasTrailingBlank;
      const linesBefore = this.contentLines.byteLen();
      const hasNoSpaceBeforeType = tag.hasNoSpaceBeforeType();
      if (isText(normalizedKind, "example")) {
        this.formatExampleTag(normalizedKind, tag);
      } else if (isTypeNameCommentTag(normalizedKind)) {
        this.formatTypeNameCommentTag(normalizedKind, tag, shouldCapitalize, hasNoSpaceBeforeType);
      } else if (isTypeCommentTag(normalizedKind)) {
        this.formatTypeCommentTag(normalizedKind, tag, shouldCapitalize, hasNoSpaceBeforeType);
      } else {
        this.formatGenericTag(normalizedKind, tag, shouldCapitalize);
      }
      const at = tagIndex + 1;
      const nextKind = at < effectiveTags.length ? effectiveTags.room[at][1] : null;
      const needsTrailingBlank =
        isText(normalizedKind, "example") && this.contentLines.lineCountSince(linesBefore) > 1
          ? nextKind !== null && !isSame(nextKind, normalizedKind)
          : nextKind !== null && sourceHasTrailingBlank && this.contentLines.lastLineIsBlockEnd();
      if (needsTrailingBlank && !this.contentLines.lastIsEmpty()) this.contentLines.pushEmpty();
    }
    const self_ = trimEndMatches(this.contentLines.buf.bytes(), c => c === 10);
    const iterator = split(self_, letters("\n"));
    const vec = pinned(new Vec<Bytes>());
    let skips = true;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (skips && next.length === 0) continue;
      skips = false;
      vec.push(next);
    }
    let lines = vec.all();
    const left = lines;
    if (left.length > 0) lines = subarray(left, 1);
    if (left.length === 0) return { kind: FormattedJsdocKind.Empty };
    const first = left[0];
    const ref: Gc<Ref<Lasting<Bytes[]>>> = new Ref<Lasting<Bytes[]>>(lines);
    const refLeft = ref.value;
    if (refLeft.length > 0) ref.value = subarray(refLeft, 1);
    const hasOneLine = refLeft.length === 0;
    const commentLineStrategy = this.options.commentLineStrategy;
    let useSingleLine: boolean;
    switch (commentLineStrategy) {
      case CommentLineStrategy.SingleLine:
        useSingleLine = hasOneLine;
        break;
      case CommentLineStrategy.Multiline:
        useSingleLine = false;
        break;
      default:
        useSingleLine = hasOneLine && isSingleLine;
        break;
    }
    if (useSingleLine) {
      const rest = stripPrefix(content, "/** ");
      const bytes = rest !== null ? stripSuffix(rest, " */") : null;
      const isUnchanged = bytes !== null && isSame(bytes, first);
      return !isUnchanged ? { kind: FormattedJsdocKind.SingleLine, value: pinned(Buf.of(first)) } : null;
    }
    const fullComment = pinned(Buf.ofText("/**"));
    for (const line of [first] as const) {
      fullComment.add(line.length === 0 ? letters("\n *") : letters("\n * "));
      fullComment.add(line);
    }
    for (const line of lines) {
      fullComment.add(line.length === 0 ? letters("\n *") : letters("\n * "));
      fullComment.add(line);
    }
    fullComment.addShort(0x2f2a200an, 4);
    return !isSame(fullComment.bytes(), content) ? { kind: FormattedJsdocKind.MultiLine, value: pinned(Buf.of(self_)) } : null;
  }

  formatExampleTag(this: Pinned<JsdocFormatter>, normalizedKind: Bytes, tag: Pinned<JSDocTag>): void {
    const rawText = pinned(tag.comment().parsedPreservingWhitespace());
    let code = trimUnicodeWhitespace(rawText.bytes());
    const out = this.contentLines.beginLine();
    out.push(ch("@"));
    out.add(normalizedKind);
    // A caption stays on the tag's line.
    const rest = stripPrefix(code, "<caption>");
    if (rest !== null) {
      const end = indexOf(rest, END);
      if (end !== null) {
        out.addText(" <caption>");
        out.add(cut(rest, 0, end + END.length));
        code = trimUnicodeWhitespace(cut(rest, end + END.length));
      }
    }
    this.formatExampleCode(code);
  }

  /** Pushes the lines of formatted code. Lines inside a template literal aren't indented. */
  pushFormattedCodeLines(this: Pinned<JsdocFormatter>, code: Bytes, indent: Bytes): void {
    let templateDepth: u32 = 0;
    const hasLastLineBreak = endsWithText(code, "\n");
    const count = code.length === 0 ? 0 : immutableCountChar(code, 10) + bitOf(!hasLastLineBreak);
    const iterator = split(code, letters("\n"));
    let count2 = 0;
    let count3 = 0;
    while (count3 < count) {
      const iteratorLine = iterator.iteratorNext();
      if (iteratorLine === null) break;
      count3++;
      const i = count2++;
      const line = i + 1 < count || hasLastLineBreak ? (stripSuffix(iteratorLine, "\r") ?? iteratorLine) : iteratorLine;
      const out = this.contentLines.beginLine();
      if (line.length !== 0 && templateDepth === 0) out.add(indent);
      out.add(line);
      templateDepth = updateTemplateDepth(line, templateDepth);
    }
  }

  pushRawCodeLines(this: Pinned<JsdocFormatter>, code: Bytes, indent: Bytes): void {
    const hasLastLineBreak = endsWithText(code, "\n");
    const count = code.length === 0 ? 0 : immutableCountChar(code, 10) + bitOf(!hasLastLineBreak);
    const iterator = split(code, letters("\n"));
    let count2 = 0;
    let count3 = 0;
    while (count3 < count) {
      const iteratorLine = iterator.iteratorNext();
      if (iteratorLine === null) break;
      count3++;
      const i = count2++;
      const line = i + 1 < count || hasLastLineBreak ? (stripSuffix(iteratorLine, "\r") ?? iteratorLine) : iteratorLine;
      const content = this.options.keepUnparsableExampleIndent ? line : trimUnicodeWhitespace(line);
      const out = this.contentLines.beginLine();
      if (content.length !== 0) {
        out.add(indent);
        out.add(content);
      }
    }
  }

  formatExampleCode(this: Pinned<JsdocFormatter>, code: Bytes): void {
    if (code.length === 0) return;
    // Three backticks also parse as JavaScript, so check for fences first.
    const parts = splitOnceChar(code, 10);
    if (parts !== null) {
      const [firstLine, rest] = parts;
      if (startsWithText(firstLine, "```")) {
        const closing = lastIndexOf(rest, letters("\n```"));
        if (closing !== null) {
          this.formatExampleFencedBlock(firstLine, cut(rest, 0, closing), trimUnicodeWhitespace(cut(rest, closing + 1)));
          return;
        }
        if (isText(trimUnicodeWhitespace(rest), "```")) {
          this.formatExampleFencedBlock(firstLine, NOTHING, trimUnicodeWhitespace(rest));
          return;
        }
      }
    }
    const indent: Bytes = this.codeIndent();
    const effectiveWidth = Math.max(this.wrapWidth - this.codeIndentWidth(), 0);
    // Text that isn't code can still parse as code. In that case the output has many more lines than the input.
    const embeddedJs: Pinned<Buf> | null = formatEmbeddedJs(code, effectiveWidth, this.formatOptions);
    if (embeddedJs !== null) {
      const hasLastLineBreak = endsWithText(embeddedJs.bytes(), "\n");
      const count = embeddedJs.length === 0 ? 0 : immutableCountChar(embeddedJs.bytes(), 10) + bitOf(!hasLastLineBreak);
      const iterator: Pinned<SplitIterator> = split(embeddedJs.bytes(), letters("\n"));
      let count2 = 0;
      let count3 = 0;
      let count4 = 0;
      while (count4 < count) {
        const line: Bytes | null = iterator.iteratorNext();
        if (line === null) break;
        count4++;
        const i = count3++;
        count2++;
      }
      const hasLastLineBreak2 = endsWithText(code, "\n");
      const count5 = code.length === 0 ? 0 : immutableCountChar(code, 10) + bitOf(!hasLastLineBreak2);
      const iterator2: Pinned<SplitIterator> = split(code, letters("\n"));
      let count6 = 0;
      let count7 = 0;
      let count8 = 0;
      while (count8 < count5) {
        const line: Bytes | null = iterator2.iteratorNext();
        if (line === null) break;
        count8++;
        const i = count7++;
        count6++;
      }
      const formatted: Pinned<Buf> | null = count2 <= count6 * 2 + 1 ? embeddedJs : null;
      if (formatted !== null) {
        this.pushFormattedCodeLines(formatted.bytes(), indent);
        return;
      }
    }
    this.pushRawCodeLines(code, indent);
  }

  formatExampleFencedBlock(this: Pinned<JsdocFormatter>, langLine: Bytes, innerCode: Bytes, closingFence: Bytes): void {
    const indent = this.codeIndent();
    const effectiveWidth = Math.max(this.wrapWidth - this.codeIndentWidth(), 0);
    this.contentLines.pushBuf(concat(indent, langLine));
    if (innerCode.length !== 0) {
      const formatted = isJsTsLang(trimUnicodeWhitespace(cut(langLine, 3)))
        ? formatEmbeddedJs(innerCode, effectiveWidth, this.formatOptions)
        : null;
      if (formatted !== null) {
        this.pushFormattedCodeLines(formatted.bytes(), indent);
      } else {
        this.pushRawCodeLines(innerCode, indent);
      }
    }
    this.contentLines.pushBuf(concat(indent, closingFence));
  }

  /** Appends ` {type}` to `tag_line`. */
  pushType(this: Pinned<JsdocFormatter>, tagLine: Pinned<Buf>, typeStr: Bytes, hasNoSpaceBeforeType: boolean): void {
    "use inline";
    // `@type{{` gets its space.
    if (!hasNoSpaceBeforeType || startsWithText(typeStr, "{")) tagLine.push(ch(" "));
    tagLine.add(this.options.bracketSpacing ? letters("{ ") : letters("{"));
    tagLine.add(typeStr);
    tagLine.add(this.options.bracketSpacing ? letters(" }") : letters("}"));
  }

  /** Pushes `description`, wrapped and indented. */
  pushWrappedDesc(this: Pinned<JsdocFormatter>, description: Bytes): void {
    "use inline";
    const wrapped = pinned(this.wrapText(description, this.indentedWidth(), 0));
    this.pushIndentedDesc(JSDOC_FORMATTER_CONTINUATION_INDENT, wrapped.bytes());
  }

  /** Same, but drops a leading empty line, for callers that already pushed one. */
  pushWrappedDescAfterBlankLine(this: Pinned<JsdocFormatter>, description: Bytes, indent: Bytes, width: usize): void {
    "use inline";
    const wrapped = pinned(this.wrapText(description, width, 0));
    this.pushIndentedDesc(indent, stripPrefix(wrapped.bytes(), "\n") ?? wrapped.bytes());
  }

  /** Pushes `prefix` followed by `description`, wrapped, with every line but the first indented. */
  pushDescAfter(this: Pinned<JsdocFormatter>, prefix: Bytes, description: Bytes): void {
    const tagStringLength = Math.max(elementLengthUtf8IntoUtf16(prefix) - JSDOC_FORMATTER_CONTINUATION_INDENT.length, 0);
    const wrapped = pinned(this.wrapText(description, this.indentedWidth(), tagStringLength));
    const out = this.contentLines.beginLine();
    out.add(prefix);
    const iterator = split(wrapped.bytes(), letters("\n"));
    let count = 0;
    for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
      const i = count++;
      if (i > 0) {
        out.push(10);
        if (line.length !== 0) out.add(JSDOC_FORMATTER_CONTINUATION_INDENT);
      }
      out.add(line);
    }
  }

  /** Pushes a description with `indent` before each non-empty line. */
  pushIndentedDesc(this: Pinned<JsdocFormatter>, indent: Bytes, description: Bytes): void {
    if (description.length === 0) return;
    const out = this.contentLines.beginLine();
    const iterator = split(description, letters("\n"));
    let count = 0;
    for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
      const i = count++;
      if (i > 0) out.push(10);
      if (line.length !== 0) {
        out.add(indent);
        out.add(line);
      }
    }
  }

  formatTypeNameCommentTag(
    this: Pinned<JsdocFormatter>,
    normalizedKind: Bytes,
    tag: Pinned<JSDocTag>,
    shouldCapitalize: boolean,
    hasNoSpaceBeforeType: boolean,
  ): void {
    const [typePart, namePart, commentPart] = tag.typeNameComment();
    const tagPrefixLen = 1 + normalizedKind.length;
    const tagLine = pinned(concat(letters("@"), normalizedKind));
    let isTypeOptional: boolean = false;
    let normalizedType: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: NOTHING };
    // `@typedef{import(...)}`: the type is kept as is.
    if (typePart !== null && typePart.parsed().length !== 0) {
      const raw = typePart.raw;
      const rawInner = cut(raw, 1, raw.length - 1);
      const rawWasMultiline = containsChar(rawInner, 10);
      const [typeToNormalize, typeOptional] = stripOptionalTypeSuffix(typePart.parsed());
      isTypeOptional = typeOptional;
      normalizedType = hasNoSpaceBeforeType
        ? normalizeTypePreserveQuotes(typeToNormalize, this.stack)
        : normalizeType(typeToNormalize, this.formatOptions.quoteStyle, this.stack);
      if (!hasNoSpaceBeforeType) {
        const isMultiline = containsChar(typeToNormalize, 10);
        const wasMultiline = rawWasMultiline || isMultiline;
        // A multiline type goes to the formatter with its line breaks, so the formatter keeps them.
        let formatterInput: Pinned<Buf>;
        if (wasMultiline) {
          const stripped = pinned(stripJsdocStarsPreserveNewlines(isMultiline ? typeToNormalize : rawInner));
          formatterInput = replaceOwned(stripped.bytes(), letters("*"), letters(" any "));
        } else {
          formatterInput = Buf.of(cowDeref_U8s(normalizedType));
        }
        const inputHasLineBreak = containsChar(formatterInput.bytes(), 10);
        const typeOptions = pinned(embeddedOptions(this.formatOptions, this.wrapWidth));
        const formatted = formatTypeViaFormatter(formatterInput.bytes(), typeOptions);
        if (
          formatted !== null &&
          wasMultiline &&
          inputHasLineBreak &&
          !containsChar(formatted.bytes(), 10) &&
          tagPrefixLen + 3 + formatted.length > this.wrapWidth
        ) {
          // It's on one line now, and that line is too long.
          normalizedType = { kind: CowKind.Owned, value: formatterInput } as Cow<Bytes, Pinned<Buf>>;
        } else if (formatted !== null) {
          normalizedType = { kind: CowKind.Owned, value: formatted } as Cow<Bytes, Pinned<Buf>>;
        } else if (formatted === null && wasMultiline && inputHasLineBreak) {
          normalizedType = { kind: CowKind.Owned, value: formatterInput } as Cow<Bytes, Pinned<Buf>>;
        }
      }
    }
    // The name and the default value.
    let name: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: NOTHING };
    let defaultValue: Bytes | null = null;
    if (namePart !== null) {
      const raw = namePart.raw;
      name = { kind: CowKind.Borrowed, value: raw } as Cow<Bytes, Pinned<Buf>>;
      if (isTypeOptional && !startsWithText(raw, "[")) {
        name = { kind: CowKind.Owned, value: pinned(concat(letters("["), raw, letters("]"))) } as Cow<Bytes, Pinned<Buf>>;
      } else if (startsWithText(raw, "[") && endsWithText(raw, "]")) {
        const equals = indexOfCharUsize(raw, ch("="));
        if (equals !== null) {
          const value = trimUnicodeWhitespace(cut(raw, equals + 1, raw.length - 1));
          name = {
            kind: CowKind.Owned,
            value:
              value.length === 0
                ? pinned(concat(letters("["), cut(raw, 1, equals), letters("]")))
                : pinned(concat(letters("["), cut(raw, 1, equals), letters("="), value, letters("]"))),
          } as Cow<Bytes, Pinned<Buf>>;
          defaultValue = value.length !== 0 ? value : null;
        }
      }
    }
    if (cowDeref_U8s(normalizedType).length !== 0) this.pushType(tagLine, cowDeref_U8s(normalizedType), hasNoSpaceBeforeType);
    if (cowDeref_U8s(name).length !== 0) {
      tagLine.push(ch(" "));
      tagLine.add(cowDeref_U8s(name));
    }
    const descWithWhitespace = pinned(commentPart.parsedPreservingWhitespace());
    const descNormalized = normalizeMarkdownEmphasis(trimUnicodeWhitespace(descWithWhitespace.bytes()));
    const descRaw = trimUnicodeWhitespace(cowDeref_U8s(descNormalized));
    // After a multiline type, the description goes on its own lines.
    if (containsChar(tagLine.bytes(), 10)) {
      this.contentLines.pushBuf(tagLine);
      if (descRaw.length !== 0) this.pushWrappedDesc(descRaw);
      return;
    }
    // The default of `@template [T=Value]` is syntax.
    const defaultValueForDesc =
      defaultValue !== null && this.options.addDefaultToDescription && !isText(normalizedKind, "template") ? defaultValue : null;
    const descRaw2 = defaultValueForDesc !== null ? trimUnicodeWhitespace(stripDefaultIsSuffix(descRaw)) : descRaw;
    if (descRaw2.length === 0 && defaultValue === null) {
      this.contentLines.pushBuf(tagLine);
      return;
    }
    if (startsWithBlankLine(descWithWhitespace.bytes()) && descRaw2.length !== 0) {
      this.contentLines.pushBuf(tagLine);
      this.contentLines.pushEmpty();
      this.pushWrappedDesc(descRaw2);
      return;
    }
    const parts = splitOnceChar(descRaw2, 10);
    let firstLine: Bytes;
    let restOfDesc: Bytes | null;
    if (parts !== null) {
      const [first, rest] = parts;
      firstLine = first;
      restOfDesc = rest;
    } else {
      firstLine = descRaw2;
      restOfDesc = null;
    }
    const firstTextLine = trimUnicodeWhitespace(firstLine);
    // Two spaces at the end of a line are a hard line break in Markdown.
    const firstHardBreak = restOfDesc !== null && endsWithText(firstLine, "  ");
    if (startsWithText(firstTextLine, "```")) {
      this.contentLines.pushBuf(tagLine);
      this.contentLines.pushEmpty();
      this.pushWrappedDescAfterBlankLine(descRaw2, JSDOC_FORMATTER_CONTINUATION_INDENT, this.indentedWidth());
      return;
    }
    const dash: [boolean, Bytes] = splitDash(firstTextLine);
    const hasDash = dash[0];
    const firstText: Bytes = dash[1];
    const firstText2: Cow<Bytes, Pinned<Buf>> = shouldCapitalize
      ? capitalizeFirst(firstText)
      : { kind: CowKind.Borrowed, value: firstText };
    if (cowDeref_U8s(firstText2).length === 0 && defaultValueForDesc === null && restOfDesc === null) {
      this.contentLines.pushBuf(tagLine);
      return;
    }
    const separator: Bytes = hasDash ? letters(" - ") : letters(" ");
    const remainingDesc =
      restOfDesc !== null ? pinned(dedentLines(restOfDesc, firstTextLine.length === 0 ? USIZE_MAX : 0)) : pinned(new Buf());
    const hasRemaining = !isAllUnicodeWhitespace(remainingDesc.bytes());
    const prefix = pinned(concat(tagLine.bytes(), separator));
    const prefixLen = elementLengthUtf8IntoUtf16(prefix.bytes());
    // "Default is `" and "`", and ". " before them.
    const oneLinerLen =
      prefixLen +
      elementLengthUtf8IntoUtf16(cowDeref_U8s(firstText2)) +
      (defaultValueForDesc !== null && !hasRemaining
        ? 13 + defaultValueForDesc.length + (cowDeref_U8s(firstText2).length === 0 ? 0 : 2)
        : 0);
    if (!hasRemaining && oneLinerLen <= this.wrapWidth) {
      const fullDesc: Pinned<Buf> = firstText2.kind === CowKind.Borrowed ? Buf.of(firstText2.value) : firstText2.value;
      let description: Pinned<Buf> = fullDesc;
      if (defaultValueForDesc !== null) {
        pushDefault(description, defaultValueForDesc);
      } else if (defaultValueForDesc === null && this.options.descriptionWithDot) {
        const trailingDot: Cow<Bytes, Pinned<Buf>> = appendTrailingDot(description.bytes());
        const buf: Pinned<Buf> = trailingDot.kind === CowKind.Borrowed ? Buf.of(trailingDot.value) : trailingDot.value;
        description = buf;
      }
      const all = pinned(new Buf());
      const bufs: Lasting<Pinned<Buf>[]> = [prefix, description];
      for (const buf of bufs) all.add(buf.bytes());
      this.contentLines.pushBuf(all);
      return;
    }
    // `@param {Type} name -` and the description on the next line.
    if (hasDash && cowDeref_U8s(firstText2).length === 0 && hasRemaining) {
      this.contentLines.pushBuf(concat(tagLine.bytes(), letters(" -")));
      this.pushWrappedDesc(remainingDesc.bytes());
      return;
    }
    const fullDesc: Pinned<Buf> = firstText2.kind === CowKind.Borrowed ? Buf.of(firstText2.value) : firstText2.value;
    if (hasRemaining) {
      if (firstHardBreak) fullDesc.addShort(0x2020n, 2);
      fullDesc.push(10);
      fullDesc.add(remainingDesc.bytes());
    }
    if (defaultValueForDesc !== null) {
      // Added even if there's nothing before it.
      fullDesc.add(
        fullDesc.length > 0 &&
          (fullDesc.room[fullDesc.length - 1] === 46 ||
            fullDesc.room[fullDesc.length - 1] === 33 ||
            fullDesc.room[fullDesc.length - 1] === 63)
          ? letters(" ")
          : letters(". "),
      );
      fullDesc.addText("Default is `");
      fullDesc.add(defaultValueForDesc);
      fullDesc.push(ch("`"));
    }
    let rest: Bytes = fullDesc.bytes();
    const next = (): Bytes | null => {
      rest = trimUnicodeWhitespaceStart(rest);
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, rest.length]);
      const from = ref.value[0];
      const end = ref.value[1];
      let found: usize | null = null;
      for (let item = from; item < end; item++) {
        if (unicodeWhitespaceLen(cut(rest, item)) > 0) {
          found = item;
          break;
        }
      }
      const len = found ?? rest.length;
      const word = cut(rest, 0, len);
      const after = cut(rest, len);
      rest = after;
      return word.length !== 0 ? word : null;
    };
    let fullDescRest: Bytes = fullDesc.bytes();
    const next2 = (): Bytes | null => {
      fullDescRest = trimUnicodeWhitespaceStart(fullDescRest);
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, fullDescRest.length]);
      const from = ref.value[0];
      const end = ref.value[1];
      let found: usize | null = null;
      for (let item = from; item < end; item++) {
        if (unicodeWhitespaceLen(cut(fullDescRest, item)) > 0) {
          found = item;
          break;
        }
      }
      const len = found ?? fullDescRest.length;
      const word = cut(fullDescRest, 0, len);
      const after = cut(fullDescRest, len);
      fullDescRest = after;
      return word.length !== 0 ? word : null;
    };
    let utf82: Bytes | null = null;
    for (let item = next2(); item !== null; item = next2()) {
      utf82 = item;
      break;
    }
    const firstWordWidth = utf82 !== null ? elementLengthUtf8IntoUtf16(utf82) : 0;
    if (prefixLen + firstWordWidth > this.wrapWidth) {
      if (hasDash) tagLine.addShort(0x2d20n, 2);
      this.contentLines.pushBuf(tagLine);
      this.pushWrappedDesc(fullDesc.bytes());
      return;
    }
    this.pushDescAfter(prefix.bytes(), fullDesc.bytes());
  }

  /** Returns the maximum width of a description that's indented by `CONTINUATION_INDENT`. */
  indentedWidth(this: Pinned<JsdocFormatter>): usize {
    return Math.max(this.wrapWidth - JSDOC_FORMATTER_CONTINUATION_INDENT.length, 0);
  }

  /** Returns the indentation for code. */
  codeIndent(this: Pinned<JsdocFormatter>): Bytes {
    if (this.formatOptions.indentStyle === IndentStyle.Tab) return letters("\t");
    switch (this.formatOptions.indentWidth) {
      case 0:
      case 1:
      case 3:
      case 4:
      case 5:
      case 6:
      case 7:
      case 8: {
        const width = this.formatOptions.indentWidth;
        return cut(letters("        "), 0, width);
      }
      default:
        return letters("  ");
    }
  }

  codeIndentWidth(this: Pinned<JsdocFormatter>): usize {
    return this.formatOptions.indentWidth;
  }

  /**
   * `wrapText`: wraps a description into lines of at most `maxWidth` columns. The first line gets
   * `tagStringLength` fewer.
   */
  wrapText(this: Pinned<JsdocFormatter>, text: Bytes, maxWidth: usize, tagStringLength: usize): Buf {
    "use inline";
    return formatDescription(text, maxWidth, tagStringLength, false, this.formatOptions, this.stack);
  }

  formatTypeCommentTag(
    this: Pinned<JsdocFormatter>,
    normalizedKind: Bytes,
    tag: Pinned<JSDocTag>,
    shouldCapitalize: boolean,
    hasNoSpaceBeforeType: boolean,
  ): void {
    const [typePart, commentPart] = tag.typeComment();
    const tagLine = pinned(concat(letters("@"), normalizedKind));
    const preserveQuotes = isText(normalizedKind, "type") || isText(normalizedKind, "satisfies");
    const rawType = typePart !== null ? typePart.parsed() : null;
    if (rawType !== null && rawType.length !== 0) {
      let normalizedType = preserveQuotes
        ? normalizeTypePreserveQuotes(rawType, this.stack)
        : normalizeTypeReturn(rawType, this.formatOptions.quoteStyle, this.stack);
      // `@type{import('...')}` stays as it is.
      if (!(preserveQuotes && hasNoSpaceBeforeType && !startsWithText(cowDeref_U8s(normalizedType), "{"))) {
        const starStripped: Pinned<Buf> | null = containsChar(rawType, 10) ? stripJsdocStarsPreserveNewlines(rawType) : null;
        const typeOptions = pinned(embeddedOptions(this.formatOptions, this.wrapWidth));
        const formatted = formatTypeViaFormatter(starStripped !== null ? starStripped.bytes() : cowDeref_U8s(normalizedType), typeOptions);
        if (formatted !== null && starStripped !== null && !containsChar(formatted.bytes(), 10)) {
          normalizedType = { kind: CowKind.Owned, value: starStripped } as Cow<Bytes, Pinned<Buf>>;
        } else if (formatted !== null) {
          normalizedType = { kind: CowKind.Owned, value: formatted } as Cow<Bytes, Pinned<Buf>>;
        } else if (formatted === null && starStripped !== null) {
          normalizedType = { kind: CowKind.Owned, value: starStripped } as Cow<Bytes, Pinned<Buf>>;
        }
      }
      this.pushType(tagLine, cowDeref_U8s(normalizedType), hasNoSpaceBeforeType);
    }
    const parsed = pinned(commentPart.parsed());
    const descNormalized = normalizeMarkdownEmphasis(trimUnicodeWhitespace(parsed.bytes()));
    const descText = trimUnicodeWhitespace(cowDeref_U8s(descNormalized));
    if (descText.length === 0) {
      this.contentLines.pushBuf(tagLine);
      return;
    }
    const descText2: Cow<Bytes, Pinned<Buf>> = shouldCapitalize ? capitalizeFirst(descText) : { kind: CowKind.Borrowed, value: descText };
    // After a multiline type, a single word stays on the type's last line, and anything longer gets its own lines.
    const lastLineBreak = immutableLastIndexOfChar(tagLine.bytes(), 10);
    if (lastLineBreak !== null) {
      const lastLineWidth = elementLengthUtf8IntoUtf16(cut(tagLine.room, lastLineBreak + 1, tagLine.length));
      if (
        !containsChar(cowDeref_U8s(descText2), ch(" ")) &&
        lastLineWidth + 1 + elementLengthUtf8IntoUtf16(cowDeref_U8s(descText2)) <= this.wrapWidth
      ) {
        tagLine.push(ch(" "));
        tagLine.add(cowDeref_U8s(descText2));
        this.contentLines.pushBuf(tagLine);
      } else {
        this.contentLines.pushBuf(tagLine);
        this.pushWrappedDesc(cowDeref_U8s(descText2));
      }
      return;
    }
    // The dash isn't a list marker.
    const [hasDash, partsDescText] = splitDash(cowDeref_U8s(descText2));
    const prefix = pinned(concat(tagLine.bytes(), hasDash ? letters(" - ") : letters(" ")));
    const prefixLen = elementLengthUtf8IntoUtf16(prefix.bytes());
    if (prefixLen + elementLengthUtf8IntoUtf16(partsDescText) <= this.wrapWidth || partsDescText.length === 0) {
      this.contentLines.pushBuf(concat(prefix.bytes(), partsDescText));
      return;
    }
    let rest = partsDescText;
    const next = (): Bytes | null => {
      rest = trimUnicodeWhitespaceStart(rest);
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, rest.length]);
      const from = ref.value[0];
      const end = ref.value[1];
      let found: usize | null = null;
      for (let item = from; item < end; item++) {
        if (unicodeWhitespaceLen(cut(rest, item)) > 0) {
          found = item;
          break;
        }
      }
      const len = found ?? rest.length;
      const word = cut(rest, 0, len);
      const after = cut(rest, len);
      rest = after;
      return word.length !== 0 ? word : null;
    };
    let rest2 = partsDescText;
    const next2 = (): Bytes | null => {
      rest2 = trimUnicodeWhitespaceStart(rest2);
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, rest2.length]);
      const from = ref.value[0];
      const end = ref.value[1];
      let found: usize | null = null;
      for (let item = from; item < end; item++) {
        if (unicodeWhitespaceLen(cut(rest2, item)) > 0) {
          found = item;
          break;
        }
      }
      const len = found ?? rest2.length;
      const word = cut(rest2, 0, len);
      const after = cut(rest2, len);
      rest2 = after;
      return word.length !== 0 ? word : null;
    };
    let utf82: Bytes | null = null;
    for (let item = next2(); item !== null; item = next2()) {
      utf82 = item;
      break;
    }
    const firstWordWidth = utf82 !== null ? elementLengthUtf8IntoUtf16(utf82) : 0;
    if (prefixLen + firstWordWidth > this.wrapWidth) {
      this.contentLines.pushBuf(tagLine);
      this.pushWrappedDesc(partsDescText);
      return;
    }
    this.pushDescAfter(prefix.bytes(), partsDescText);
  }

  /** Pushes lines as they are, except that a whitespace-only line becomes empty. */
  pushRawLines(this: Pinned<JsdocFormatter>, text: Bytes): void {
    const iterator = split(text, letters("\n"));
    for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
      this.contentLines.push(isAllUnicodeWhitespace(line) ? NOTHING : line);
    }
  }

  formatGenericTag(this: Pinned<JsdocFormatter>, normalizedKind: Bytes, tag: Pinned<JSDocTag>, shouldCapitalize: boolean): void {
    const tagLine = pinned(concat(letters("@"), normalizedKind));
    const rawWithWhitespace = pinned(tag.comment().parsedPreservingWhitespace());
    const hasLeadingBlankLine = startsWithBlankLine(rawWithWhitespace.bytes());
    const descStartsOnNewLine = startsWithText(
      trimStartMatches(rawWithWhitespace.bytes(), c => c === ch(" ")),
      "\n",
    );
    const parsed = pinned(tag.comment().parsed());
    const descNormalized = normalizeMarkdownEmphasis(trimUnicodeWhitespace(parsed.bytes()));
    const descText = trimUnicodeWhitespace(cowDeref_U8s(descNormalized));
    // Keeps the empty lines and the indentation.
    const rawNormalized = normalizeMarkdownEmphasis(trimUnicodeWhitespace(rawWithWhitespace.bytes()));
    const rawDesc = trimUnicodeWhitespace(cowDeref_U8s(rawNormalized));
    const isRawMultiline = containsChar(rawDesc, 10);
    if (descText.length === 0) {
      this.contentLines.pushBuf(tagLine);
      return;
    }
    const isNamed = isNamedGenericTag(normalizedKind);
    let descText2: Cow<Bytes, Pinned<Buf>>;
    if (isText(normalizedKind, "default") || isText(normalizedKind, "defaultValue")) {
      if (isRawMultiline) descText2 = { kind: CowKind.Borrowed, value: descText };
      else descText2 = formatDefaultValue(descText, this.formatOptions.quoteStyle);
    } else if (shouldCapitalize && isNamed && !hasLeadingBlankLine) {
      // The first word is a name. A type in braces counts as one word, including any whitespace in it.
      const nameEnd = startsWithText(descText, "{") ? findBalancedBraceEnd(descText) : indexOfAny(descText, letters(" \t\n\f\r"));
      done3: {
        if (nameEnd !== null) {
          const name = cut(descText, 0, nameEnd);
          const description = trimUnicodeWhitespaceStart(cut(descText, nameEnd));
          if (description.length !== 0) {
            descText2 = { kind: CowKind.Owned, value: pinned(concat(name, letters(" "), cowDeref_U8s(capitalizeFirst(description)))) };
            break done3;
          }
        }
        descText2 = { kind: CowKind.Borrowed, value: descText };
      }
    } else if (shouldCapitalize) {
      descText2 = capitalizeFirstSkipType(descText);
    } else {
      descText2 = { kind: CowKind.Borrowed, value: descText };
    }
    const skipFormatting = shouldSkipDescriptionFormatting(normalizedKind);
    if (hasLeadingBlankLine) {
      this.contentLines.pushBuf(tagLine);
      this.contentLines.pushEmpty();
      if (skipFormatting && isRawMultiline) this.pushRawLines(rawDesc);
      else if (skipFormatting) this.pushWrappedDescAfterBlankLine(rawDesc, NOTHING, this.wrapWidth);
      else this.pushWrappedDescAfterBlankLine(cowDeref_U8s(descText2), JSDOC_FORMATTER_CONTINUATION_INDENT, this.indentedWidth());
      return;
    }
    if (isText(normalizedKind, "remarks") || isText(normalizedKind, "privateRemarks")) {
      this.contentLines.pushBuf(tagLine);
      this.pushWrappedDesc(cowDeref_U8s(descText2));
      return;
    }
    const prefix = pinned(concat(tagLine.bytes(), letters(" ")));
    // `@categoryDescription Component` and the description on the next line.
    if (isNamed && descStartsOnNewLine && !skipFormatting) {
      const space = indexOfAny(cowDeref_U8s(descText2), letters(" \t\n\f\r")) ?? cowDeref_U8s(descText2).length;
      const description = trimUnicodeWhitespaceStart(cut(cowDeref_U8s(descText2), space));
      if (description.length === 0) {
        this.contentLines.pushBuf(concat(prefix.bytes(), cowDeref_U8s(descText2)));
      } else {
        this.contentLines.pushBuf(concat(prefix.bytes(), cut(cowDeref_U8s(descText2), 0, space)));
        this.pushWrappedDesc(description);
      }
      return;
    }
    const prefixLen = elementLengthUtf8IntoUtf16(prefix.bytes());
    const isUnknown = !isKnownTag(normalizedKind);
    const skipWrapping = skipFormatting || isUnknown;
    if (skipWrapping && descStartsOnNewLine) {
      this.contentLines.pushBuf(tagLine);
      this.pushRawLines(rawDesc);
      return;
    }
    const fitsOnOneLine = prefixLen + elementLengthUtf8IntoUtf16(cowDeref_U8s(descText2)) <= this.wrapWidth;
    // Anything else is wrapped, which collapses line breaks and runs of spaces into one space.
    const isPlainOneLiner =
      fitsOnOneLine && !containsChar(cowDeref_U8s(descText2), 10) && !contains(cowDeref_U8s(descText2), letters("  "));
    if (skipWrapping && isRawMultiline) {
      this.contentLines.pushBuf(concat(prefix.bytes(), rawDesc));
      return;
    }
    if (isPlainOneLiner || (skipWrapping && fitsOnOneLine)) {
      this.contentLines.pushBuf(concat(prefix.bytes(), cowDeref_U8s(descText2)));
      return;
    }
    if (shouldPreserveDescriptionVerbatim(normalizedKind) || isUnknown) {
      this.contentLines.pushBuf(concat(prefix.bytes(), rawDesc));
      return;
    }
    if (skipWrapping) {
      // `@deprecated` isn't capitalized, but it's still wrapped.
      this.pushDescAfter(prefix.bytes(), rawDesc);
      return;
    }
    let rest = cowDeref_U8s(descText2);
    const next = (): Bytes | null => {
      rest = trimUnicodeWhitespaceStart(rest);
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, rest.length]);
      const from = ref.value[0];
      const end = ref.value[1];
      let found: usize | null = null;
      for (let item = from; item < end; item++) {
        if (unicodeWhitespaceLen(cut(rest, item)) > 0) {
          found = item;
          break;
        }
      }
      const len = found ?? rest.length;
      const word = cut(rest, 0, len);
      const after = cut(rest, len);
      rest = after;
      return word.length !== 0 ? word : null;
    };
    let rest2 = cowDeref_U8s(descText2);
    const next2 = (): Bytes | null => {
      rest2 = trimUnicodeWhitespaceStart(rest2);
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, rest2.length]);
      const from = ref.value[0];
      const end = ref.value[1];
      let found: usize | null = null;
      for (let item = from; item < end; item++) {
        if (unicodeWhitespaceLen(cut(rest2, item)) > 0) {
          found = item;
          break;
        }
      }
      const len = found ?? rest2.length;
      const word = cut(rest2, 0, len);
      const after = cut(rest2, len);
      rest2 = after;
      return word.length !== 0 ? word : null;
    };
    let utf82: Bytes | null = null;
    for (let item = next2(); item !== null; item = next2()) {
      utf82 = item;
      break;
    }
    if (prefixLen + (utf82 !== null ? elementLengthUtf8IntoUtf16(utf82) : 0) > this.wrapWidth) {
      this.contentLines.pushBuf(tagLine);
      this.pushWrappedDesc(cowDeref_U8s(descText2));
      return;
    }
    this.pushDescAfter(prefix.bytes(), cowDeref_U8s(descText2));
  }
}

/** True if there's an empty line between a tag and `raw`, the text that follows it. */
function startsWithBlankLine(raw: Bytes): boolean {
  const rest = trimStartMatches(raw, c => c === ch(" "));
  return startsWithText(rest, "\n\n") || startsWithText(rest, "\n \n");
}

/** `- text` is `(true, text)`. */
function splitDash(text: Bytes): [boolean, Bytes] {
  "use inline";
  const rest = stripPrefix(text, "- ");
  if (rest !== null) return [true, rest];
  if (rest === null && isText(text, "-")) return [true, NOTHING];
  return [false, text];
}

/** Appends `. Default is `value``. */
function pushDefault(out: Pinned<Buf>, value: Bytes): void {
  if (out.length !== 0)
    out.add(
      out.length > 0 && (out.room[out.length - 1] === 46 || out.room[out.length - 1] === 33 || out.room[out.length - 1] === 63)
        ? letters(" ")
        : letters(". "),
    );
  out.addText("Default is `");
  out.add(value);
  out.push(ch("`"));
}

const END: Bytes = bytesOf("</caption>");

/** Returns the index after the `}` that closes the `{` that `text` starts with. */
function findBalancedBraceEnd(text: Bytes): usize | null {
  let depth: u32 = 0;
  for (let index = 0; index < text.length; index++) {
    const byte = text[index];
    if (byte === ch("{")) {
      depth = (depth + 1) >>> 0;
    } else if (byte === ch("}")) {
      depth = Math.max(depth - 1, 0);
      if (depth === 0) return index + 1;
    }
  }
  return null;
}

/** `capitalizeFirst`, applied after the `{type}` that `text` starts with, if there is one. */
function capitalizeFirstSkipType(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  const end = findBalancedBraceEnd(text);
  if (!(end !== null && startsWithText(text, "{"))) return capitalizeFirst(text);
  const cow = capitalizeFirst(trimUnicodeWhitespaceStart(cut(text, end)));
  if (cow.kind === CowKind.Borrowed) return { kind: CowKind.Borrowed, value: text };
  const capitalized = cow.value;
  return { kind: CowKind.Owned, value: pinned(concat(cut(text, 0, end), letters(" "), capitalized.bytes())) };
}
