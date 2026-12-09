"use on demand";
import { Buf, listed, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, kept } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { givenUp } from "../../rust/pointers.ts";
import { ch, letters, u64 } from "dough";
import { hexByteUpper, itoa } from "../bun-core/fmt.ts";
import { eqlCaseInsensitiveAsciiIgnoreLength, indexOfAny } from "../bun-core/string/immutable.ts";
import { htmlEscapeEntity } from "../bun-core/string/immutable/escape-html.ts";
import { arrayBitSetHas, arrayBitSetOf, arrayBitSetWithRange } from "../collections/bit-set.ts";
import {
  HeadingIdTracker,
  decodeEntityToUtf8,
  findEntity,
  helpersIsAsciiPunctuation,
  isBlank,
  isNewline,
  isWhitespace,
} from "./helpers.ts";
import { OutputBuffer, tryExtend, tryPush } from "./output.ts";
import { ThrownParserParserError } from "./parser.ts";
import type { RenderOptions } from "./root.ts";
import {
  BLOCK_FENCED_CODE,
  BlockType,
  type Definition,
  Renderer,
  RendererImpl,
  type SpanDetail,
  SpanType,
  TextType,
  type VerbatimLine,
  alignmentFromData,
  alignmentName,
  extensionSpan,
  isTaskChecked,
  leafSource,
  wantsSource,
} from "./types.ts";

const BYTES_INPUT_TYPE_CHECKBOX_CLASS_22: Bytes = letters('<input type="checkbox" class="task-list-item-checkbox" disabled checked>');
const BYTES_INPUT_TYPE_CHECKBOX_CLASS_2: Bytes = letters('<input type="checkbox" class="task-list-item-checkbox" disabled>');

class HtmlRendererAsRendererImpl extends RendererImpl {
  constructor(readonly it: Pinned<HtmlRenderer>) {
    super();
  }

  enterBlock(a: BlockType, b: u32, c: u32): true | ThrownParserParserError {
    return this.it.rendererImplEnterBlock(a, b, c);
  }

  leaveBlock(a: BlockType, b: u32): true | ThrownParserParserError {
    return this.it.rendererImplLeaveBlock(a, b);
  }

  enterSpan(a: SpanType, b: Pinned<SpanDetail>): true | ThrownParserParserError {
    return this.it.rendererImplEnterSpan(a, b);
  }

  leaveSpan(a: SpanType): true | ThrownParserParserError {
    return this.it.leaveSpanType(a);
  }

  text(a: TextType, b: Bytes): true | ThrownParserParserError {
    return this.it.rendererImplText(a, b);
  }

  wantsSource(): boolean {
    return wantsSource<Pinned<HtmlRenderer>>(this.it);
  }

  lineStarts(a: Lasting<u32[]>): void {}

  containerSource(a: u32, b: u32, c: u32): void {}

  leafSource(a: BlockType, b: Lasting<VerbatimLine[]>): boolean {
    return leafSource<Pinned<HtmlRenderer>>(this.it, a, b);
  }

  inlineSource(a: u32, b: u32): void {}

  extensionSpan(a: u32, b: Bytes): true | ThrownParserParserError {
    return extensionSpan(this.it, a, b);
  }

  definition(a: Pinned<Definition>): void {}
}

/** The bytes of a URL that are written as they are. */
const URL_SAFE: Lasting<u64[]> = arrayBitSetWithRange(
  arrayBitSetWithRange(arrayBitSetWithRange(arrayBitSetOf(letters("-._~:/?#@!$()*+,;=%")), ch("A"), ch("Z")), ch("a"), ch("z")),
  ch("0"),
  ch("9"),
);

export class HtmlRenderer implements Value {
  constructor(
    readonly out: Inline<Pinned<OutputBuffer>>,
    readonly srcText: Bytes,
    public imageNestingLevel: u32,
    public savedImgTitle: Bytes,
    readonly tagFilter: boolean,
    readonly autolinkHeadings: boolean,
    readonly headingBuf: Inline<Pinned<Buf>>,
    readonly headingTracker: Inline<Pinned<HeadingIdTracker>>,
  ) {}

  static init(srcText: Bytes, renderOpts: RenderOptions): HtmlRenderer {
    "use inline";
    return new HtmlRenderer(
      new OutputBuffer(new Buf(), false),
      srcText,
      /* imageNestingLevel */ 0,
      /* savedImgTitle */ NOTHING,
      renderOpts.tagFilter,
      renderOpts.autolinkHeadings,
      new Buf(),
      /* headingTracker */ HeadingIdTracker.init(renderOpts.headingIds),
    );
  }

  toOwnedSlice(this: Pinned<HtmlRenderer>): Bytes {
    "use inline";
    if (this.out.oom) givenUp();
    return this.out.list.taken().bytes();
  }

  renderer(this: Pinned<HtmlRenderer>): Renderer {
    return new Renderer(new HtmlRendererAsRendererImpl(this));
  }

  enterBlock(this: Pinned<HtmlRenderer>, blockType: BlockType, data: u32, flags: u32): void {
    switch (blockType) {
      case BlockType.Doc:
        return;
      case BlockType.Quote:
        this.ensureNewline();
        this.write(letters("<blockquote>\n"));
        return;
      case BlockType.Ul:
        this.ensureNewline();
        this.write(letters("<ul>\n"));
        return;
      case BlockType.Ol:
        this.ensureNewline();
        if (data === 1) {
          this.write(letters("<ol>\n"));
          return;
        }
        this.write(letters('<ol start="'));
        this.writeDecimal(data);
        this.write(letters('">\n'));
        return;
      case BlockType.Li: {
        const taskMark = data & 255;
        if (taskMark !== 0) {
          this.write(letters('<li class="task-list-item">'));
          if (isTaskChecked(taskMark)) {
            this.write(BYTES_INPUT_TYPE_CHECKBOX_CLASS_22);
            return;
          }
          this.write(BYTES_INPUT_TYPE_CHECKBOX_CLASS_2);
          return;
        }
        this.write(letters("<li>"));
        return;
      }
      case BlockType.Hr:
        this.ensureNewline();
        this.write(letters("<hr />\n"));
        return;
      case BlockType.H: {
        this.ensureNewline();
        if (this.headingTracker.enabled) {
          this.headingTracker.enterHeading();
          return;
        }
        let tag: Bytes;
        switch (data) {
          case 1:
            tag = letters("<h1>");
            break;
          case 2:
            tag = letters("<h2>");
            break;
          case 3:
            tag = letters("<h3>");
            break;
          case 4:
            tag = letters("<h4>");
            break;
          case 5:
            tag = letters("<h5>");
            break;
          default:
            tag = letters("<h6>");
        }
        this.write(tag);
        return;
      }
      case BlockType.Code:
        this.ensureNewline();
        this.write(letters("<pre><code"));
        if ((flags & BLOCK_FENCED_CODE) !== 0) {
          // Find end of language token (first word of info string)
          let langEnd: usize = data;
          while (langEnd < this.srcText.length && !isBlank(this.srcText[langEnd]) && !isNewline(this.srcText[langEnd])) langEnd++;
          if (langEnd > data) {
            this.write(letters(' class="language-'));
            // Capture the slice before the &mut self call.
            this.writeWithEntityDecoding(cut(this.srcText, data, langEnd));
            this.write(letters('"'));
          }
        }
        this.write(letters(">"));
        return;
      case BlockType.Html:
        this.ensureNewline();
        return;
      case BlockType.P:
        this.ensureNewline();
        this.write(letters("<p>"));
        return;
      case BlockType.Table:
        this.ensureNewline();
        this.write(letters("<table>\n"));
        return;
      case BlockType.Thead:
        this.write(letters("<thead>\n"));
        return;
      case BlockType.Tbody:
        this.write(letters("<tbody>\n"));
        return;
      case BlockType.Tr:
        this.write(letters("<tr>"));
        return;
      default: {
        const tag = (blockType as BlockType) === BlockType.Th ? letters("<th") : letters("<td");
        this.write(tag);
        const alignment = alignmentFromData(data);
        const name = alignmentName(alignment);
        if (name !== null) {
          this.write(letters(' align="'));
          this.write(name);
          this.write(letters('"'));
        }
        this.write(letters(">"));
        return;
      }
    }
  }

  leaveBlock(this: Pinned<HtmlRenderer>, blockType: BlockType, data: u32): void {
    switch (blockType) {
      case BlockType.Doc:
        return;
      case BlockType.Quote:
        this.write(letters("</blockquote>\n"));
        return;
      case BlockType.Ul:
        this.write(letters("</ul>\n"));
        return;
      case BlockType.Ol:
        this.write(letters("</ol>\n"));
        return;
      case BlockType.Li:
        this.write(letters("</li>\n"));
        return;
      case BlockType.Hr:
        return;
      case BlockType.H: {
        const slug = this.headingTracker.leaveHeading();
        if (slug !== null) {
          // Write opening tag with id
          let tag: Bytes;
          switch (data) {
            case 1:
              tag = letters("<h1");
              break;
            case 2:
              tag = letters("<h2");
              break;
            case 3:
              tag = letters("<h3");
              break;
            case 4:
              tag = letters("<h4");
              break;
            case 5:
              tag = letters("<h5");
              break;
            default:
              tag = letters("<h6");
          }
          this.out.write(tag);
          this.out.write(letters(' id="'));
          this.out.write(slug);
          this.out.write(letters('">'));
          if (this.autolinkHeadings) {
            this.out.write(letters('<a href="#'));
            this.out.write(slug);
            this.out.write(letters('">'));
          }
          // Flush buffered heading content
          this.out.write(this.headingBuf.bytes());
          if (this.autolinkHeadings) this.out.write(letters("</a>"));
          let bytes: Bytes;
          switch (data) {
            case 1:
              bytes = letters("</h1>\n");
              break;
            case 2:
              bytes = letters("</h2>\n");
              break;
            case 3:
              bytes = letters("</h3>\n");
              break;
            case 4:
              bytes = letters("</h4>\n");
              break;
            case 5:
              bytes = letters("</h5>\n");
              break;
            default:
              bytes = letters("</h6>\n");
          }
          this.out.write(bytes);
          this.headingBuf.length = 0;
          this.headingTracker.clearAfterHeading();
          return;
        }
        let tag: Bytes;
        switch (data) {
          case 1:
            tag = letters("</h1>\n");
            break;
          case 2:
            tag = letters("</h2>\n");
            break;
          case 3:
            tag = letters("</h3>\n");
            break;
          case 4:
            tag = letters("</h4>\n");
            break;
          case 5:
            tag = letters("</h5>\n");
            break;
          default:
            tag = letters("</h6>\n");
        }
        this.write(tag);
        return;
      }
      case BlockType.Code:
        this.write(letters("</code></pre>\n"));
        return;
      case BlockType.Html:
        return;
      case BlockType.P:
        this.write(letters("</p>\n"));
        return;
      case BlockType.Table:
        this.write(letters("</table>\n"));
        return;
      case BlockType.Thead:
        this.write(letters("</thead>\n"));
        return;
      case BlockType.Tbody:
        this.write(letters("</tbody>\n"));
        return;
      case BlockType.Tr:
        this.write(letters("</tr>\n"));
        return;
      case BlockType.Th:
        this.write(letters("</th>"));
        return;
      default:
        this.write(letters("</td>"));
        return;
    }
  }

  enterSpan(this: Pinned<HtmlRenderer>, spanType: SpanType, detail: Pinned<SpanDetail>): void {
    if (this.imageNestingLevel > 0) {
      if (spanType === SpanType.Img) this.imageNestingLevel = (this.imageNestingLevel + 1) >>> 0;
      return;
    }
    switch (spanType) {
      case SpanType.Em:
        this.write(letters("<em>"));
        return;
      case SpanType.Strong:
        this.write(letters("<strong>"));
        return;
      case SpanType.U:
        this.write(letters("<u>"));
        return;
      case SpanType.Code:
        this.write(letters("<code>"));
        return;
      case SpanType.Del:
        this.write(letters("<del>"));
        return;
      case SpanType.Latexmath:
        this.write(letters("<x-equation>"));
        return;
      case SpanType.LatexmathDisplay:
        this.write(letters('<x-equation type="display">'));
        return;
      case SpanType.A:
        this.write(letters('<a href="'));
        if (detail.permissiveAutolink) {
          // Permissive autolinks use HTML-escaping for href
          if (detail.autolinkEmail) this.write(letters("mailto:"));
          if (detail.autolinkWww) this.write(letters("http://"));
          this.writeHtmlEscaped(detail.href);
        } else if (detail.autolink) {
          // Standard autolinks: percent-encode only, no entity/escape processing
          if (detail.autolinkEmail) this.write(letters("mailto:"));
          this.writeUrlEscaped(detail.href);
        } else {
          // Regular links: full entity/escape processing
          if (detail.autolinkEmail) this.write(letters("mailto:"));
          this.writeUrlWithEscapes(detail.href);
        }
        this.write(letters('"'));
        if (detail.title.length !== 0) {
          this.write(letters(' title="'));
          this.writeTitleWithEscapes(detail.title);
          this.write(letters('"'));
        }
        this.write(letters(">"));
        return;
      case SpanType.Img:
        this.savedImgTitle = kept(detail.title);
        this.write(letters('<img src="'));
        this.writeUrlWithEscapes(detail.href);
        this.write(letters('" alt="'));
        this.imageNestingLevel = (this.imageNestingLevel + 1) >>> 0;
        return;
      default:
        this.write(letters('<x-wikilink data-target="'));
        this.writeHtmlEscaped(detail.href);
        this.write(letters('">'));
        return;
    }
  }

  leaveSpan(this: Pinned<HtmlRenderer>, spanType: SpanType): void {
    if (this.imageNestingLevel > 0) {
      if (spanType === SpanType.Img) {
        this.imageNestingLevel = (this.imageNestingLevel - 1) >>> 0;
        if (this.imageNestingLevel === 0) {
          this.write(letters('"'));
          if (this.savedImgTitle.length !== 0) {
            this.write(letters(' title="'));
            // Take the field before the &mut self call.
            const title = this.savedImgTitle;
            this.savedImgTitle = NOTHING;
            this.writeTitleWithEscapes(title);
            this.write(letters('"'));
          }
          this.write(letters(" />"));
          this.savedImgTitle = NOTHING;
        }
      }
      return;
    }
    switch (spanType) {
      case SpanType.Em:
        this.write(letters("</em>"));
        return;
      case SpanType.Strong:
        this.write(letters("</strong>"));
        return;
      case SpanType.U:
        this.write(letters("</u>"));
        return;
      case SpanType.A:
        this.write(letters("</a>"));
        return;
      case SpanType.Code:
        this.write(letters("</code>"));
        return;
      case SpanType.Del:
        this.write(letters("</del>"));
        return;
      case SpanType.Latexmath:
        this.write(letters("</x-equation>"));
        // handled above
        return;
      case SpanType.LatexmathDisplay:
        this.write(letters("</x-equation>"));
        return;
      case SpanType.Wikilink:
        this.write(letters("</x-wikilink>"));
        return;
      default:
        return;
    }
  }

  text(this: Pinned<HtmlRenderer>, textType: TextType, content: Bytes): void {
    const inImage = this.imageNestingLevel > 0;
    // Track plain text for slug generation when inside a heading
    this.headingTracker.trackText(textType, content);
    switch (textType) {
      case TextType.NullChar:
        this.write(letters("\xef\xbf\xbd"));
        return;
      case TextType.Br:
        if (inImage) {
          this.write(letters(" "));
          return;
        }
        this.write(letters("<br />\n"));
        return;
      case TextType.Softbr:
        if (inImage) {
          this.write(letters(" "));
          return;
        }
        this.write(letters("\n"));
        return;
      case TextType.Html:
        if (this.tagFilter) {
          this.writeHtmlWithTagFilter(content);
          return;
        }
        this.write(content);
        return;
      case TextType.Entity:
        this.writeEntity(content);
        return;
      case TextType.Code: {
        // In code spans, newlines become spaces
        let start: usize = 0;
        for (let j = 0; j < content.length; j++) {
          const byte = content[j];
          if (byte === 10) {
            if (j > start) this.writeHtmlEscaped(cut(content, start, j));
            this.write(letters(" "));
            start = j + 1;
          }
        }
        if (start < content.length) {
          this.writeHtmlEscaped(cut(content, start));
          return;
        }
        return;
      }
      default:
        this.writeHtmlEscaped(content);
        return;
    }
  }

  write(this: Pinned<HtmlRenderer>, data: Bytes): void {
    if (this.headingTracker.inHeading) {
      const ref = new Ref<boolean>(this.out.oom);
      tryExtend(ref, this.headingBuf, data);
      this.out.oom = ref.value;
      return;
    }
    this.out.write(data);
  }

  writeByte(this: Pinned<HtmlRenderer>, b: u8): void {
    if (this.headingTracker.inHeading) {
      this.out.oom = tryPush<u8, Buf>(this.out.oom, this.headingBuf, b);
      return;
    }
    this.out.writeByte(b);
  }

  /**
   * Write HTML content with GFM tag filter applied. Scans for disallowed
   * tags and replaces their leading `<` with `&lt;`.
   */
  writeHtmlWithTagFilter(this: Pinned<HtmlRenderer>, content: Bytes): void {
    let start: usize = 0;
    let i: usize = 0;
    while (i < content.length) {
      if (content[i] === ch("<") && isDisallowedTag(cut(content, i))) {
        // Write everything before this '<'
        if (i > start) this.write(cut(content, start, i));
        this.write(letters("&lt;"));
        start = i + 1;
      }
      i++;
    }
    if (start < content.length) this.write(cut(content, start));
  }

  ensureNewline(this: Pinned<HtmlRenderer>): void {
    if (this.headingTracker.inHeading) {
      const items = this.headingBuf.bytes();
      if (items.length !== 0 && items[items.length - 1] !== 10) {
        this.out.oom = tryPush<u8, Buf>(this.out.oom, this.headingBuf, 10);
        return;
      }
      return;
    }
    const items = this.out.list.bytes();
    if (items.length !== 0 && items[items.length - 1] !== 10) this.out.writeByte(10);
  }

  writeHtmlEscaped(this: Pinned<HtmlRenderer>, txt: Bytes): void {
    let i: usize = 0;
    for (;;) {
      const next = indexOfAny(cut(txt, i), letters('&<>"'));
      if (next === null) {
        this.write(cut(txt, i));
        return;
      }
      const pos = i + next;
      if (pos > i) this.write(cut(txt, i, pos));
      // needle b"&<>\"" guarantees Some
      this.write(htmlEscapeEntity(txt[pos])!);
      i = pos + 1;
    }
  }

  writeUrlEscaped(this: Pinned<HtmlRenderer>, txt: Bytes): void {
    let i: usize = 0;
    while (i < txt.length) {
      const more = this.writeUrlSafeRun(cut(txt, i));
      i += more;
      if (i < txt.length) {
        const byte = txt[i];
        this.writeUrlByte(byte);
        i++;
      }
    }
  }

  /**
   * Writes the bytes at the start of `txt` that are written as they are.
   * Returns how many there are.
   */
  writeUrlSafeRun(this: Pinned<HtmlRenderer>, txt: Bytes): usize {
    let count = 0;
    for (const item of txt) {
      if (!arrayBitSetHas(URL_SAFE, item)) break;
      count++;
    }
    if (count > 0) this.write(cut(txt, 0, count));
    return count;
  }

  writeUrlByte(this: Pinned<HtmlRenderer>, byte: u8): void {
    if (byte === ch("&") || byte === ch("'")) {
      this.write(htmlEscapeEntity(byte)!);
      return;
    }
    if (arrayBitSetHas(URL_SAFE, byte)) {
      this.writeByte(byte);
      return;
    }
    const [hi, lo]: Bytes = hexByteUpper(byte);
    this.write(listed([ch("%"), hi, lo]));
  }

  /** Write URL with backslash escape and entity processing. */
  writeUrlWithEscapes(this: Pinned<HtmlRenderer>, txt: Bytes): void {
    let i: usize = 0;
    while (i < txt.length) {
      const more = this.writeUrlSafeRun(cut(txt, i));
      i += more;
      if (i === txt.length) break;
      if (txt[i] === ch("\\") && i + 1 < txt.length && helpersIsAsciiPunctuation(txt[i + 1])) {
        this.writeUrlByte(txt[i + 1]);
        i += 2;
      } else if (txt[i] === ch("&")) {
        const endPos = findEntityInText(txt, i);
        if (endPos !== null) {
          this.writeEntityToUrl(cut(txt, i, endPos));
          i = endPos;
        } else {
          this.write(letters("&amp;"));
          i++;
        }
      } else {
        this.writeUrlByte(txt[i]);
        i++;
      }
    }
  }

  /** Write title attribute with backslash escape and entity processing (HTML-escaped). */
  writeTitleWithEscapes(this: Pinned<HtmlRenderer>, txt: Bytes): void {
    let i: usize = 0;
    while (i < txt.length) {
      if (txt[i] === ch("\\") && i + 1 < txt.length && helpersIsAsciiPunctuation(txt[i + 1])) {
        this.writeHtmlEscaped(cut(txt, i + 1, i + 2));
        i += 2;
      } else if (txt[i] === ch("&")) {
        const endPos = findEntityInText(txt, i);
        if (endPos !== null) {
          this.writeEntity(cut(txt, i, endPos));
          i = endPos;
        } else {
          this.write(letters("&amp;"));
          i++;
        }
      } else {
        this.writeHtmlEscaped(cut(txt, i, i + 1));
        i++;
      }
    }
  }

  /**
   * Write text with entity and backslash escape decoding, then HTML-escape the result.
   * Used for code fence info strings where entities are recognized.
   */
  writeWithEntityDecoding(this: Pinned<HtmlRenderer>, txt: Bytes): void {
    let i: usize = 0;
    while (i < txt.length) {
      if (txt[i] === ch("&")) {
        const endPos = findEntityInText(txt, i);
        if (endPos !== null) {
          this.writeEntity(cut(txt, i, endPos));
          i = endPos;
          continue;
        }
      } else if (txt[i] === ch("\\") && i + 1 < txt.length && helpersIsAsciiPunctuation(txt[i + 1])) {
        this.writeHtmlEscaped(cut(txt, i + 1, i + 2));
        i += 2;
        continue;
      }
      this.writeHtmlEscaped(cut(txt, i, i + 1));
      i++;
    }
  }

  writeEntity(this: Pinned<HtmlRenderer>, entityText: Bytes): void {
    "use inline";
    const buf = zeros(8);
    const decoded = decodeEntityToUtf8(entityText, buf);
    if (decoded !== null) {
      this.writeHtmlEscaped(decoded);
      return;
    }
    this.write(entityText);
  }

  /** Decode an entity and write its UTF-8 bytes as percent-encoded URL bytes. */
  writeEntityToUrl(this: Pinned<HtmlRenderer>, entityText: Bytes): void {
    "use inline";
    const buf = zeros(8);
    const decoded = decodeEntityToUtf8(entityText, buf);
    if (decoded !== null) {
      for (const b of decoded) this.writeUrlByte(b);
      return;
    }
    this.writeUrlEscaped(entityText);
  }

  writeDecimal(this: Pinned<HtmlRenderer>, value: u32): void {
    this.write(itoa<u32>(value));
  }

  rendererImplEnterBlock(this: Pinned<HtmlRenderer>, blockType: BlockType, data: u32, flags: u32): true | ThrownParserParserError {
    "use inline";
    this.enterBlock(blockType, data, flags);
    return true;
  }

  rendererImplLeaveBlock(this: Pinned<HtmlRenderer>, blockType: BlockType, data: u32): true | ThrownParserParserError {
    "use inline";
    this.leaveBlock(blockType, data);
    return true;
  }

  rendererImplEnterSpan(this: Pinned<HtmlRenderer>, spanType: SpanType, detail: Pinned<SpanDetail>): true | ThrownParserParserError {
    "use inline";
    this.enterSpan(spanType, detail);
    return true;
  }

  leaveSpanType(this: Pinned<HtmlRenderer>, spanType: SpanType): true | ThrownParserParserError {
    "use inline";
    this.leaveSpan(spanType);
    return true;
  }

  rendererImplText(this: Pinned<HtmlRenderer>, textType: TextType, content: Bytes): true | ThrownParserParserError {
    "use inline";
    this.text(textType, content);
    return true;
  }
}

/**
 * GFM 6.11: Check if HTML content starts with a disallowed tag.
 * Disallowed tags have their leading `<` replaced with `&lt;`.
 */
function isDisallowedTag(content: Bytes): boolean {
  // Must start with '<', optionally followed by '/'
  if (content.length < 2 || content[0] !== ch("<")) return false;
  const afterLt = content[1] === ch("/") ? 2 : 1;
  if (afterLt >= content.length) return false;
  for (const tag of DISALLOWED) if (matchTagNameCi(content, afterLt, tag)) return true;
  return false;
}

const DISALLOWED: Lasting<Bytes[]> = [
  letters("title"),
  letters("textarea"),
  letters("style"),
  letters("xmp"),
  letters("iframe"),
  letters("noembed"),
  letters("noframes"),
  letters("script"),
  letters("plaintext"),
];

/**
 * Case-insensitive match of tag name at `pos` in `content`.
 * After the name, the next char must be '>', '/', whitespace, or end of string.
 */
function matchTagNameCi(content: Bytes, pos: usize, tag: Bytes): boolean {
  if (pos + tag.length > content.length) return false;
  if (!eqlCaseInsensitiveAsciiIgnoreLength(cut(content, pos, pos + tag.length), tag)) return false;
  // Check delimiter after tag name
  const end = pos + tag.length;
  if (end >= content.length) return true;
  const item = content[end];
  return item === 62 || item === 47 || isWhitespace(content[end]);
}

/** Find an entity in text starting at `start`. Delegates to helpers.findEntity. */
function findEntityInText(content: Bytes, start: usize): usize | null {
  return findEntity(content, start);
}
