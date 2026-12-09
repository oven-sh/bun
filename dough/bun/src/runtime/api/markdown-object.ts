"use on demand";
import { Buf, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, kept } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { u16OfFloat, usizeOfFloat } from "../../../rust/formatting.ts";
import { i32OfFloat } from "../../../rust/integers.ts";
import { givenUp } from "../../../rust/pointers.ts";
import { callInternal } from "../../../rust/script.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, i64, int, letters } from "dough";
import { OutOfRangeOptions, i64TypeName } from "../../bun-core/fmt.ts";
import { JsError, ThrownJsError } from "../../bun-core/global.ts";
import { CoreString, utf8BytesSlice } from "../../bun-core/string/index.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import { ERROR_CODE_OUT_OF_RANGE } from "../../codegen/error-code.generated.ts";
import {
  type AnsiTheme,
  AutolinksKind,
  type ComponentOverrides,
  HeadingsKind,
  type MarkdownOptions,
  type ReactOptions,
  type RenderCallbacks,
} from "../../codegen/generated-bindgen-bun-runtime.ts";
import { dropStringOrBuffer } from "../../common/members.ts";
import { PinnedArrayBuffer } from "../../jsc/array-buffer.ts";
import type { JsBytes } from "../../jsc/bindgen.ts";
import { createUtf8ForJs, stringToJs } from "../../jsc/bun-string-jsc.ts";
import {
  jsGlobalObjectErr,
  jsGlobalObjectThrowInvalidArguments,
  jsGlobalObjectThrowOutOfMemory,
  jsGlobalObjectThrowRangeError,
  jsGlobalObjectThrowStackOverflow,
} from "../../jsc/jsglobal-object.ts";
import {
  jsValueCreateEmptyArray,
  jsValueCreateEmptyObject,
  jsValueFromBoolean,
  jsValueGetIndex,
  jsValueGetLength,
  jsValueIsEmptyOrUndefinedOrNull,
  jsValueIsString,
  jsValuePush,
  jsValuePut,
  jsValueToUtf8,
} from "../../jsc/jsvalue.ts";
import { Theme, detectLightBackground, renderToAnsi } from "../../md/ansi-renderer.ts";
import { HeadingIdTracker, decodeEntityToUtf8 } from "../../md/helpers.ts";
import { MAX_INPUT_LEN, ParserError, ThrownParserParserError, setMaxBlockBytesForTesting } from "../../md/parser.ts";
import { OPTIONS_TERMINAL, Options, renderToHtmlWithOptions, renderWithRenderer } from "../../md/root.ts";
import {
  Align,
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
} from "../../md/types.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import { JSVALUE_TRUE, JSVALUE_UNDEFINED, JSVALUE_ZERO, JSValue } from "../../model/jsc/js-value.ts";
import { markedArgumentBufferAppend, newMarkedArgumentBuffer } from "../../model/jsc/marked-argument-buffer.ts";
import { boolGiven, u32Given, u8Given } from "../../model/outside.ts";
import { fromJsStable } from "../../model/runtime/node/types.ts";
import { type StringOrBuffer, StringOrBufferKind, stringOrBufferSlice } from "../node/types.ts";

const GET_SPAN_TYPE_TAG_TABLE: Inline<Lasting<TagIndex[]>, 10> = [21, 22, 23, 24, 25, 26, 27, 27, 23, 28];

class JsCallbackRendererAsRendererImpl extends RendererImpl {
  constructor(readonly it: Pinned<JsCallbackRenderer>) {
    super();
  }

  enterBlock(a: BlockType, b: u32, c: u32): true | ThrownParserParserError {
    return this.it.enterBlock(a, b, c);
  }

  leaveBlock(a: BlockType, b: u32): true | ThrownParserParserError {
    return this.it.leaveBlock(a, b);
  }

  enterSpan(a: SpanType, b: Pinned<SpanDetail>): true | ThrownParserParserError {
    return this.it.enterSpan(a, b);
  }

  leaveSpan(a: SpanType): true | ThrownParserParserError {
    return this.it.leaveSpan(a);
  }

  text(a: TextType, b: Bytes): true | ThrownParserParserError {
    return this.it.text(a, b);
  }

  wantsSource(): boolean {
    return wantsSource<Pinned<JsCallbackRenderer>>(this.it);
  }

  lineStarts(a: Lasting<u32[]>): void {}

  containerSource(a: u32, b: u32, c: u32): void {}

  leafSource(a: BlockType, b: Lasting<VerbatimLine[]>): boolean {
    return leafSource<Pinned<JsCallbackRenderer>>(this.it, a, b);
  }

  inlineSource(a: u32, b: u32): void {}

  extensionSpan(a: u32, b: Bytes): true | ThrownParserParserError {
    return extensionSpan(this.it, a, b);
  }

  definition(a: Pinned<Definition>): void {}
}

class ParseRendererAsRendererImpl extends RendererImpl {
  constructor(readonly it: Pinned<ParseRenderer>) {
    super();
  }

  enterBlock(a: BlockType, b: u32, c: u32): true | ThrownParserParserError {
    return this.it.enterBlock(a, b, c);
  }

  leaveBlock(a: BlockType, b: u32): true | ThrownParserParserError {
    return this.it.leaveBlock(a, b);
  }

  enterSpan(a: SpanType, b: Pinned<SpanDetail>): true | ThrownParserParserError {
    return this.it.enterSpan(a, b);
  }

  leaveSpan(a: SpanType): true | ThrownParserParserError {
    return this.it.leaveSpan(a);
  }

  text(a: TextType, b: Bytes): true | ThrownParserParserError {
    return this.it.text(a, b);
  }

  wantsSource(): boolean {
    return wantsSource<Pinned<ParseRenderer>>(this.it);
  }

  lineStarts(a: Lasting<u32[]>): void {}

  containerSource(a: u32, b: u32, c: u32): void {}

  leafSource(a: BlockType, b: Lasting<VerbatimLine[]>): boolean {
    return leafSource<Pinned<ParseRenderer>>(this.it, a, b);
  }

  inlineSource(a: u32, b: u32): void {}

  extensionSpan(a: u32, b: Bytes): true | ThrownParserParserError {
    return extensionSpan(this.it, a, b);
  }

  definition(a: Pinned<Definition>): void {}
}

function jsArrayPush(arr: JSValue, item: JSValue): void {
  "use inline";
  jsValuePush(arr, item);
}

/**
 * Map a host-fn `JsError` back into the parser's error enum so it can
 * bubble through `md::renderWithRenderer` and be re-thrown at the top.
 */
function jsToParserErr(e: JsError): ParserError {
  "use inline";
  if (e === JsError.Thrown || e === JsError.Terminated) return ParserError.JSError;
  return ParserError.OutOfMemory;
}

/**
 * Throw the JS exception for a `ParserError` returned by `bun_md`.
 * `inputLen` is the byte length of the rendered input, reported back by the
 * `InputTooLarge` range error.
 */
function parserErrToJs(err: ParserError, inputLen: usize): JsError {
  "use cold";
  switch (err) {
    case ParserError.JSError:
      // A renderer callback threw (or the VM is terminating); the exception
      // is already pending on the VM.
      return JsError.Thrown;
    case ParserError.OutOfMemory:
      return jsGlobalObjectThrowOutOfMemory();
    case ParserError.StackOverflow:
      return jsGlobalObjectThrowStackOverflow();
    case ParserError.InputTooLarge:
      return jsGlobalObjectThrowRangeError<i64>(
        i64(inputLen),
        new OutOfRangeOptions(
          /* min */ 0x7fffffffffffffffn,
          i64(MAX_INPUT_LEN),
          /* fieldName */ letters("input.byteLength"),
          /* msg */ NOTHING,
        ),
        i64TypeName,
      );
    default:
      // The blocks are over their cap, so an `input.byteLength` bound would be misleading.
      return jsGlobalObjectErr(
        ERROR_CODE_OUT_OF_RANGE,
        "markdown input requires more block metadata than the parser can address (4 GiB)",
      ).throw();
  }
}

/** Pins a buffer input for the render, which can re-enter JS; `null` for a string. */
function pin(input: StringOrBuffer): Pinned<PinnedArrayBuffer> | null {
  if (input.kind !== StringOrBufferKind.Buffer) return null;
  const buffer = input.value;
  const pinned = PinnedArrayBuffer.pin(buffer.buffer.value);
  if (pinned !== null) return pinned;
  throw new ThrownJsError(jsGlobalObjectThrowOutOfMemory());
}

/**
 * `bun:internal-for-testing`'s `setMaxMarkdownBlockBytesForTesting(limit)`:
 * shrink the parser's block-metadata cap so its `TooManyBlocks` error is
 * testable without 4 GiB of input. Returns the previous limit.
 */
export function setMaxMarkdownBlockBytesForTesting(limit: number): usize {
  "use inline";
  return setMaxBlockBytesForTesting(usizeOfFloat(limit));
}

/**
 * `Bun.markdown.ansi(text, theme?)` — render markdown to an ANSI-colored
 * terminal string. By default colors are enabled, hyperlinks are
 * disabled (the caller doesn't know if stdout is a TTY), and columns is 80.
 */
export function ansi(input: JsBytes, theme: Pinned<AnsiTheme>): Bytes {
  const light = theme.light ?? detectLightBackground();
  const columns = theme.columns;
  const theme2 = pinned(
    new Theme(
      light,
      columns !== null ? u16OfFloat(columns) : 80,
      theme.colors ?? true,
      theme.hyperlinks ?? false,
      theme.kittyGraphics ?? false,
      /* remoteImagePaths */ null,
      /* imageBaseDir */ null,
    ),
  );
  const input2 = input.get();
  const inputLen = input2.length;
  const r = renderToAnsi(input2, OPTIONS_TERMINAL, theme2);
  if (!(r instanceof ThrownParserParserError) && r !== null) {
    // The parser can only return null via JSError
    // from a renderer callback; the ANSI renderer has none, so this
    // path is unreachable but handle it safely.
    return r;
  }
  if (!(r instanceof ThrownParserParserError) && r === null) throw new ThrownJsError(jsGlobalObjectThrowOutOfMemory());
  if (!(r instanceof ThrownParserParserError)) unreachable();
  const err = r.error;
  throw new ThrownJsError(parserErrToJs(err, inputLen));
}

export function html(input: JsBytes, options: Pinned<MarkdownOptions> | null): Bytes {
  const input2 = input.get();
  const inputLen = input2.length;
  const options2 = pinned(Options.default());
  if (options !== null) {
    const autolinks = options.autolinks;
    if (autolinks !== null && autolinks.kind === AutolinksKind.All) {
      const all = autolinks.value;
      options2.permissiveAutolinks ||= all;
    } else if (autolinks !== null && autolinks.kind === AutolinksKind.Each) {
      const each = autolinks.value;
      const url = each.url;
      if (url !== null) options2.permissiveUrlAutolinks = url;
      const www = each.www;
      if (www !== null) options2.permissiveWwwAutolinks = www;
      const email = each.email;
      if (email !== null) options2.permissiveEmailAutolinks = email;
    }
    const headings = options.headings;
    if (headings !== null && headings.kind === HeadingsKind.All) {
      const all = headings.value;
      options2.headingIds ||= all;
      options2.autolinkHeadings ||= all;
    } else if (headings !== null && headings.kind === HeadingsKind.Each) {
      const each = headings.value;
      const ids = each.ids;
      if (ids !== null) options2.headingIds = ids;
      const autolink = each.autolink;
      if (autolink !== null) options2.autolinkHeadings = autolink;
    }
    const value = options.tables;
    if (value !== null) options2.tables = value;
    const strikethrough = options.strikethrough;
    if (strikethrough !== null) options2.strikethrough = strikethrough;
    const tasklists = options.tasklists;
    if (tasklists !== null) options2.tasklists = tasklists;
    const hardSoftBreaks = options.hardSoftBreaks;
    const wikiLinks = options.wikiLinks;
    if (wikiLinks !== null) options2.wikiLinks = wikiLinks;
    const underline = options.underline;
    const latexMath = options.latexMath;
    if (latexMath !== null) options2.latexMath = latexMath;
    const collapseWhitespace = options.collapseWhitespace;
    if (collapseWhitespace !== null) options2.collapseWhitespace = collapseWhitespace;
    const permissiveAtxHeaders = options.permissiveAtxHeaders;
    if (permissiveAtxHeaders !== null) options2.permissiveAtxHeaders = permissiveAtxHeaders;
    const noIndentedCodeBlocks = options.noIndentedCodeBlocks;
    if (noIndentedCodeBlocks !== null) options2.noIndentedCodeBlocks = noIndentedCodeBlocks;
    const noHtmlBlocks = options.noHtmlBlocks;
    if (noHtmlBlocks !== null) options2.noHtmlBlocks = noHtmlBlocks;
    const noHtmlSpans = options.noHtmlSpans;
    if (noHtmlSpans !== null) options2.noHtmlSpans = noHtmlSpans;
    const tagFilter = options.tagFilter;
    if (tagFilter !== null) options2.tagFilter = tagFilter;
  }
  const render = renderToHtmlWithOptions(input2, options2);
  let e: ThrownParserParserError;
  if (render instanceof ThrownParserParserError) {
    e = render;
    const err = e.error;
    throw new ThrownJsError(parserErrToJs(err, inputLen));
  }
  return render;
}

/**
 * `Bun.markdown.render(text, callbacks, options?)` — render markdown with custom callbacks.
 *
 * Each callback receives the accumulated children as a string plus an optional
 * metadata object, and returns a string. The final result is the concatenation
 * of all callback outputs.
 */
export function render(input: JSValue, callbacks: Pinned<RenderCallbacks> | null, options: Pinned<MarkdownOptions> | null): Buf {
  if (jsValueIsEmptyOrUndefinedOrNull(input))
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected a string or buffer to render"));
  const buffer = fromJsStable(input);
  if (buffer === null) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected a string or buffer to render"));
  try {
    const pinned2 = pin(buffer);
    try {
      const input = pinned2 !== null ? pinned2.buffer.slice() : stringOrBufferSlice(buffer);
      const options2 = pinned(Options.default());
      if (options !== null) {
        const autolinks = options.autolinks;
        if (autolinks !== null && autolinks.kind === AutolinksKind.All) {
          const all = autolinks.value;
          options2.permissiveAutolinks ||= all;
        } else if (autolinks !== null && autolinks.kind === AutolinksKind.Each) {
          const each = autolinks.value;
          const url = each.url;
          if (url !== null) options2.permissiveUrlAutolinks = url;
          const www = each.www;
          if (www !== null) options2.permissiveWwwAutolinks = www;
          const email = each.email;
          if (email !== null) options2.permissiveEmailAutolinks = email;
        }
        const headings = options.headings;
        if (headings !== null && headings.kind === HeadingsKind.All) {
          const all = headings.value;
          options2.headingIds ||= all;
          options2.autolinkHeadings ||= all;
        } else if (headings !== null && headings.kind === HeadingsKind.Each) {
          const each = headings.value;
          const ids = each.ids;
          if (ids !== null) options2.headingIds = ids;
          const autolink = each.autolink;
          if (autolink !== null) options2.autolinkHeadings = autolink;
        }
        const value = options.tables;
        if (value !== null) options2.tables = value;
        const strikethrough = options.strikethrough;
        if (strikethrough !== null) options2.strikethrough = strikethrough;
        const tasklists = options.tasklists;
        if (tasklists !== null) options2.tasklists = tasklists;
        const hardSoftBreaks = options.hardSoftBreaks;
        const wikiLinks = options.wikiLinks;
        if (wikiLinks !== null) options2.wikiLinks = wikiLinks;
        const underline = options.underline;
        const latexMath = options.latexMath;
        if (latexMath !== null) options2.latexMath = latexMath;
        const collapseWhitespace = options.collapseWhitespace;
        if (collapseWhitespace !== null) options2.collapseWhitespace = collapseWhitespace;
        const permissiveAtxHeaders = options.permissiveAtxHeaders;
        if (permissiveAtxHeaders !== null) options2.permissiveAtxHeaders = permissiveAtxHeaders;
        const noIndentedCodeBlocks = options.noIndentedCodeBlocks;
        if (noIndentedCodeBlocks !== null) options2.noIndentedCodeBlocks = noIndentedCodeBlocks;
        const noHtmlBlocks = options.noHtmlBlocks;
        if (noHtmlBlocks !== null) options2.noHtmlBlocks = noHtmlBlocks;
        const noHtmlSpans = options.noHtmlSpans;
        if (noHtmlSpans !== null) options2.noHtmlSpans = noHtmlSpans;
        const tagFilter = options.tagFilter;
        if (tagFilter !== null) options2.tagFilter = tagFilter;
      }
      const options3 = pinned(options2.copy());
      // Create JS callback renderer
      const r = JsCallbackRenderer.init(input, options3.headingIds);
      if (callbacks !== null) r.extractCallbacks(callbacks);
      // Run parser with the JS callback renderer
      const result = renderWithRenderer(input, options3, r.renderer());
      if (result instanceof ThrownParserParserError) {
        const err = result.error;
        throw new ThrownJsError(parserErrToJs(err, input.length));
      }
      return r.intoResult();
    } finally {
      if (pinned2 !== null) pinned2.drop();
    }
  } finally {
    dropStringOrBuffer(buffer);
  }
}

/**
 * `Bun.markdown.react(text, components?, options?)` — returns a React Fragment element
 * containing the parsed markdown as children.
 */
export function react(input: JSValue, components: Pinned<ComponentOverrides> | null, options: Pinned<ReactOptions> | null): JSValue {
  // react.element (React 18 and older)
  // react.transitional.element (React 19+)
  const version = options !== null ? options.reactVersion : null;
  const reactVersion = version !== null && i32OfFloat(version) <= 18 ? 0 : 1;
  return newMarkedArgumentBuffer<JSValue>(markedArgs => {
    const options2 = pinned(Options.default());
    if (options !== null) {
      const autolinks = options.autolinks;
      if (autolinks !== null && autolinks.kind === AutolinksKind.All) {
        const all = autolinks.value;
        options2.permissiveAutolinks ||= all;
      } else if (autolinks !== null && autolinks.kind === AutolinksKind.Each) {
        const each = autolinks.value;
        const url = each.url;
        if (url !== null) options2.permissiveUrlAutolinks = url;
        const www = each.www;
        if (www !== null) options2.permissiveWwwAutolinks = www;
        const email = each.email;
        if (email !== null) options2.permissiveEmailAutolinks = email;
      }
      const headings = options.headings;
      if (headings !== null && headings.kind === HeadingsKind.All) {
        const all = headings.value;
        options2.headingIds ||= all;
        options2.autolinkHeadings ||= all;
      } else if (headings !== null && headings.kind === HeadingsKind.Each) {
        const each = headings.value;
        const ids = each.ids;
        if (ids !== null) options2.headingIds = ids;
        const autolink = each.autolink;
        if (autolink !== null) options2.autolinkHeadings = autolink;
      }
      const value = options.tables;
      if (value !== null) options2.tables = value;
      const strikethrough = options.strikethrough;
      if (strikethrough !== null) options2.strikethrough = strikethrough;
      const tasklists = options.tasklists;
      if (tasklists !== null) options2.tasklists = tasklists;
      const hardSoftBreaks = options.hardSoftBreaks;
      const wikiLinks = options.wikiLinks;
      if (wikiLinks !== null) options2.wikiLinks = wikiLinks;
      const underline = options.underline;
      const latexMath = options.latexMath;
      if (latexMath !== null) options2.latexMath = latexMath;
      const collapseWhitespace = options.collapseWhitespace;
      if (collapseWhitespace !== null) options2.collapseWhitespace = collapseWhitespace;
      const permissiveAtxHeaders = options.permissiveAtxHeaders;
      if (permissiveAtxHeaders !== null) options2.permissiveAtxHeaders = permissiveAtxHeaders;
      const noIndentedCodeBlocks = options.noIndentedCodeBlocks;
      if (noIndentedCodeBlocks !== null) options2.noIndentedCodeBlocks = noIndentedCodeBlocks;
      const noHtmlBlocks = options.noHtmlBlocks;
      if (noHtmlBlocks !== null) options2.noHtmlBlocks = noHtmlBlocks;
      const noHtmlSpans = options.noHtmlSpans;
      if (noHtmlSpans !== null) options2.noHtmlSpans = noHtmlSpans;
      const tagFilter = options.tagFilter;
      if (tagFilter !== null) options2.tagFilter = tagFilter;
    }
    const children = renderAst(input, components, options2, markedArgs, reactVersion);
    const fragment = JSValue.taken(callInternal("JSReactElement__createFragment", [u8Given(reactVersion), children.given()]));
    markedArgumentBufferAppend(markedArgs, fragment);
    return fragment;
  });
}

function renderAst(
  inputValue: JSValue,
  components: Pinned<ComponentOverrides> | null,
  options: Pinned<Options>,
  markedArgs: Pinned<Vec<JSValue>>,
  reactVersion: u8 | null,
): JSValue {
  if (jsValueIsEmptyOrUndefinedOrNull(inputValue))
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected a string or buffer to render"));
  const buffer = fromJsStable(inputValue);
  if (buffer === null) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Expected a string or buffer to render"));
  try {
    const pinned = pin(buffer);
    try {
      const input = pinned !== null ? pinned.buffer.slice() : stringOrBufferSlice(buffer);
      const r = ParseRenderer.init(input, markedArgs, options.headingIds, reactVersion);
      if (components !== null) r.extractComponents(components);
      const result = renderWithRenderer(input, options, r.renderer());
      if (result instanceof ThrownParserParserError) {
        const err = result.error;
        throw new ThrownJsError(parserErrToJs(err, input.length));
      }
      return r.getResult();
    } finally {
      if (pinned !== null) pinned.drop();
    }
  } finally {
    dropStringOrBuffer(buffer);
  }
}

/**
 * Renderer that builds an object AST from markdown.
 *
 * In plain mode (`react_version == None`), each element becomes:
 * `{ type: "tagName", props: { ...metadata, children: [...] } }`
 *
 * In React mode (`react_version != None`), each element becomes a valid React element
 * created via a cached JSC Structure with putDirectOffset:
 * `{ $$typeof: Symbol.for('react.element'), type: "tagName", key: null, ref: null, props: { ...metadata, children: [...] } }`
 *
 * Uses HTML tag names (h1-h6, p, blockquote, a, em, strong, etc.).
 * Text content is plain JS strings in children arrays.
 */
class ParseRenderer implements Value {
  constructor(
    readonly markedArgs: Pinned<Vec<JSValue>>,
    readonly stack: Inline<Pinned<Vec<ParseStackEntry>>>,
    readonly stackCheck: StackCheck,
    readonly srcText: Bytes,
    readonly headingTracker: Inline<Pinned<HeadingIdTracker>>,
    readonly components: Inline<Pinned<Components>>,
    readonly reactVersion: u8 | null,
  ) {}

  enterBlock(this: Pinned<ParseRenderer>, blockType: BlockType, data: u32, flags: u32): true | ThrownParserParserError {
    try {
      this.enterBlockImpl(blockType, data, flags);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      return new ThrownParserParserError(jsToParserErr(e.error));
    }
    return true;
  }

  leaveBlock(this: Pinned<ParseRenderer>, blockType: BlockType, data: u32): true | ThrownParserParserError {
    try {
      this.leaveBlockImpl(blockType, data);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      return new ThrownParserParserError(jsToParserErr(e.error));
    }
    return true;
  }

  enterSpan(this: Pinned<ParseRenderer>, spanType: SpanType, detail: Pinned<SpanDetail>): true | ThrownParserParserError {
    try {
      this.enterSpanImpl(spanType, detail);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      return new ThrownParserParserError(jsToParserErr(e.error));
    }
    return true;
  }

  leaveSpan(this: Pinned<ParseRenderer>, spanType: SpanType): true | ThrownParserParserError {
    try {
      this.leaveSpanImpl(spanType);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      return new ThrownParserParserError(jsToParserErr(e.error));
    }
    return true;
  }

  text(this: Pinned<ParseRenderer>, textType: TextType, content: Bytes): true | ThrownParserParserError {
    try {
      this.textImpl(textType, content);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      return new ThrownParserParserError(jsToParserErr(e.error));
    }
    return true;
  }

  static init(srcText: Bytes, markedArgs: Pinned<Vec<JSValue>>, headingIds: boolean, reactVersion: u8 | null): Pinned<ParseRenderer> {
    const self_ = pinned(
      new ParseRenderer(
        markedArgs,
        new Vec<ParseStackEntry>(),
        init(),
        srcText,
        /* headingTracker */ HeadingIdTracker.init(headingIds),
        Components.default().moved(),
        reactVersion,
      ),
    );
    // Root entry — its children array becomes the return value
    let rootArray: JSValue;
    try {
      rootArray = jsValueCreateEmptyArray(0);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      givenUp();
    }
    markedArgumentBufferAppend(self_.markedArgs, rootArray);
    self_.stack.push(new ParseStackEntry(/* children */ rootArray, /* data */ 0, /* flags */ 0, /* href */ NOTHING, /* title */ NOTHING));
    return self_;
  }

  /**
   * Any non-boolean value (function, class, string, etc.) keyed by an HTML tag name is stored
   * and used as the `type` field instead of the default string tag name.
   */
  extractComponents(this: Pinned<ParseRenderer>, components: Pinned<ComponentOverrides>): void {
    const h1 = components.h1;
    if (h1 !== null) {
      if (!h1.isBoolean()) {
        this.components.h1 = h1;
        markedArgumentBufferAppend(this.markedArgs, h1);
      }
    }
    const h2 = components.h2;
    if (h2 !== null) {
      if (!h2.isBoolean()) {
        this.components.h2 = h2;
        markedArgumentBufferAppend(this.markedArgs, h2);
      }
    }
    const h3 = components.h3;
    if (h3 !== null) {
      if (!h3.isBoolean()) {
        this.components.h3 = h3;
        markedArgumentBufferAppend(this.markedArgs, h3);
      }
    }
    const h4 = components.h4;
    if (h4 !== null) {
      if (!h4.isBoolean()) {
        this.components.h4 = h4;
        markedArgumentBufferAppend(this.markedArgs, h4);
      }
    }
    const h5 = components.h5;
    if (h5 !== null) {
      if (!h5.isBoolean()) {
        this.components.h5 = h5;
        markedArgumentBufferAppend(this.markedArgs, h5);
      }
    }
    const h6 = components.h6;
    if (h6 !== null) {
      if (!h6.isBoolean()) {
        this.components.h6 = h6;
        markedArgumentBufferAppend(this.markedArgs, h6);
      }
    }
    const p = components.p;
    if (p !== null) {
      if (!p.isBoolean()) {
        this.components.p = p;
        markedArgumentBufferAppend(this.markedArgs, p);
      }
    }
    const blockquote = components.blockquote;
    if (blockquote !== null) {
      if (!blockquote.isBoolean()) {
        this.components.blockquote = blockquote;
        markedArgumentBufferAppend(this.markedArgs, blockquote);
      }
    }
    const ul = components.ul;
    if (ul !== null) {
      if (!ul.isBoolean()) {
        this.components.ul = ul;
        markedArgumentBufferAppend(this.markedArgs, ul);
      }
    }
    const ol = components.ol;
    if (ol !== null) {
      if (!ol.isBoolean()) {
        this.components.ol = ol;
        markedArgumentBufferAppend(this.markedArgs, ol);
      }
    }
    const li = components.li;
    if (li !== null) {
      if (!li.isBoolean()) {
        this.components.li = li;
        markedArgumentBufferAppend(this.markedArgs, li);
      }
    }
    const pre = components.pre;
    if (pre !== null) {
      if (!pre.isBoolean()) {
        this.components.pre = pre;
        markedArgumentBufferAppend(this.markedArgs, pre);
      }
    }
    const hr = components.hr;
    if (hr !== null) {
      if (!hr.isBoolean()) {
        this.components.hr = hr;
        markedArgumentBufferAppend(this.markedArgs, hr);
      }
    }
    const html = components.html;
    if (html !== null) {
      if (!html.isBoolean()) {
        this.components.html = html;
        markedArgumentBufferAppend(this.markedArgs, html);
      }
    }
    const table = components.table;
    if (table !== null) {
      if (!table.isBoolean()) {
        this.components.table = table;
        markedArgumentBufferAppend(this.markedArgs, table);
      }
    }
    const thead = components.thead;
    if (thead !== null) {
      if (!thead.isBoolean()) {
        this.components.thead = thead;
        markedArgumentBufferAppend(this.markedArgs, thead);
      }
    }
    const tbody = components.tbody;
    if (tbody !== null) {
      if (!tbody.isBoolean()) {
        this.components.tbody = tbody;
        markedArgumentBufferAppend(this.markedArgs, tbody);
      }
    }
    const tr = components.tr;
    if (tr !== null) {
      if (!tr.isBoolean()) {
        this.components.tr = tr;
        markedArgumentBufferAppend(this.markedArgs, tr);
      }
    }
    const th = components.th;
    if (th !== null) {
      if (!th.isBoolean()) {
        this.components.th = th;
        markedArgumentBufferAppend(this.markedArgs, th);
      }
    }
    const td = components.td;
    if (td !== null) {
      if (!td.isBoolean()) {
        this.components.td = td;
        markedArgumentBufferAppend(this.markedArgs, td);
      }
    }
    const em = components.em;
    if (em !== null) {
      if (!em.isBoolean()) {
        this.components.em = em;
        markedArgumentBufferAppend(this.markedArgs, em);
      }
    }
    const strong = components.strong;
    if (strong !== null) {
      if (!strong.isBoolean()) {
        this.components.strong = strong;
        markedArgumentBufferAppend(this.markedArgs, strong);
      }
    }
    const a = components.a;
    if (a !== null) {
      if (!a.isBoolean()) {
        this.components.a = a;
        markedArgumentBufferAppend(this.markedArgs, a);
      }
    }
    const img = components.img;
    if (img !== null) {
      if (!img.isBoolean()) {
        this.components.img = img;
        markedArgumentBufferAppend(this.markedArgs, img);
      }
    }
    const code = components.code;
    if (code !== null) {
      if (!code.isBoolean()) {
        this.components.code = code;
        markedArgumentBufferAppend(this.markedArgs, code);
      }
    }
    const del = components.del;
    if (del !== null) {
      if (!del.isBoolean()) {
        this.components.del = del;
        markedArgumentBufferAppend(this.markedArgs, del);
      }
    }
    const math = components.math;
    if (math !== null) {
      if (!math.isBoolean()) {
        this.components.math = math;
        markedArgumentBufferAppend(this.markedArgs, math);
      }
    }
    const u = components.u;
    if (u !== null) {
      if (!u.isBoolean()) {
        this.components.u = u;
        markedArgumentBufferAppend(this.markedArgs, u);
      }
    }
    const br = components.br;
    if (br !== null) {
      if (!br.isBoolean()) {
        this.components.br = br;
        markedArgumentBufferAppend(this.markedArgs, br);
      }
    }
  }

  getBlockComponent(this: Pinned<ParseRenderer>, blockType: BlockType, data: u32): JSValue {
    switch (blockType) {
      case BlockType.H:
        switch (data) {
          case 1:
            return this.components.h1;
          case 2:
            return this.components.h2;
          case 3:
            return this.components.h3;
          case 4:
            return this.components.h4;
          case 5:
            return this.components.h5;
          default:
            return this.components.h6;
        }
        break;
      case BlockType.P:
        return this.components.p;
      case BlockType.Quote:
        return this.components.blockquote;
      case BlockType.Ul:
        return this.components.ul;
      case BlockType.Ol:
        return this.components.ol;
      case BlockType.Li:
        return this.components.li;
      case BlockType.Code:
        return this.components.pre;
      case BlockType.Hr:
        return this.components.hr;
      case BlockType.Html:
        return this.components.html;
      case BlockType.Table:
        return this.components.table;
      case BlockType.Thead:
        return this.components.thead;
      case BlockType.Tbody:
        return this.components.tbody;
      case BlockType.Tr:
        return this.components.tr;
      case BlockType.Th:
        return this.components.th;
      case BlockType.Td:
        return this.components.td;
      default:
        return JSVALUE_ZERO;
    }
  }

  getSpanComponent(this: Pinned<ParseRenderer>, spanType: SpanType): JSValue {
    switch (spanType) {
      case SpanType.Em:
        return this.components.em;
      case SpanType.Strong:
        return this.components.strong;
      case SpanType.A:
        return this.components.a;
      case SpanType.Img:
        return this.components.img;
      case SpanType.Code:
        return this.components.code;
      case SpanType.Del:
        return this.components.del;
      case SpanType.Latexmath:
      case SpanType.LatexmathDisplay:
        return this.components.math;
      case SpanType.Wikilink:
        return this.components.a;
      default:
        return this.components.u;
    }
  }

  renderer(this: Pinned<ParseRenderer>): Pinned<Renderer> {
    return new Renderer(new ParseRendererAsRendererImpl(this));
  }

  getResult(this: Pinned<ParseRenderer>): JSValue {
    "use inline";
    if (this.stack.length === 0) return JSVALUE_UNDEFINED;
    return this.stack.room[0].children;
  }

  /**
   * Creates an element node. In React mode, uses the C++ fast path with
   * a cached Structure and putDirectOffset. In plain mode, creates a
   * simple `{ type, props }` object.
   */
  createElement(this: Pinned<ParseRenderer>, typeVal: JSValue, props: JSValue): JSValue {
    const version = this.reactVersion;
    if (version !== null) {
      const obj = JSValue.taken(callInternal("JSReactElement__create", [u8Given(version), typeVal.given(), props.given()]));
      markedArgumentBufferAppend(this.markedArgs, obj);
      return obj;
    }
    const obj = jsValueCreateEmptyObject(2);
    markedArgumentBufferAppend(this.markedArgs, obj);
    jsValuePut<Bytes>(obj, letters("type"), typeVal);
    jsValuePut<Bytes>(obj, letters("props"), props);
    return obj;
  }

  enterBlockImpl(this: Pinned<ParseRenderer>, blockType: BlockType, data: u32, flags: u32): void {
    if (!isSafeToRecurse(this.stackCheck)) throw new ThrownJsError(jsGlobalObjectThrowStackOverflow());
    if (blockType === BlockType.Doc) return;
    if ((blockType as BlockType) === BlockType.H) this.headingTracker.enterHeading();
    const array = jsValueCreateEmptyArray(0);
    markedArgumentBufferAppend(this.markedArgs, array);
    this.stack.push(new ParseStackEntry(/* children */ array, data, flags, /* href */ NOTHING, /* title */ NOTHING));
  }

  leaveBlockImpl(this: Pinned<ParseRenderer>, blockType: BlockType, given: u32): void {
    if (!isSafeToRecurse(this.stackCheck)) throw new ThrownJsError(jsGlobalObjectThrowStackOverflow());
    if (blockType === BlockType.Doc) return;
    if (this.stack.length <= 1) return;
    const entry = (this.stack.length > 0 ? this.stack.pop() : null)!;
    // Determine HTML tag index for cached string
    const tagIndex = getBlockTypeTag(blockType, entry.data);
    // For headings, compute slug before counting props
    // Note: own the slug bytes — leave_heading() borrows the tracker mutably,
    // and we need self again below for get_block_component().
    let slug: Pinned<Buf> | null;
    if ((blockType as BlockType) === BlockType.H) {
      const leaveHeading = this.headingTracker.leaveHeading();
      slug = leaveHeading !== null ? Buf.of(leaveHeading) : null;
    } else {
      slug = null;
    }
    // Count props fields
    // children
    let propsCount: usize = (blockType as BlockType) === BlockType.Hr ? 0 : 1;
    switch (blockType) {
      case BlockType.H:
        if (slug !== null) propsCount++;
        break;
      case BlockType.Ol:
        // start
        propsCount++;
        break;
      case BlockType.Li: {
        const taskMark = entry.data & 255;
        if (taskMark !== 0) propsCount++;
        break;
      }
      case BlockType.Code:
        if ((entry.flags & BLOCK_FENCED_CODE) !== 0) {
          const lang = extractLanguage(this.srcText, entry.data);
          if (lang.length !== 0) propsCount++;
        }
        break;
      case BlockType.Th:
      case BlockType.Td: {
        const alignment = alignmentFromData(entry.data);
        if (alignment !== Align.Default) propsCount++;
        break;
      }
    }
    // Build React element — use component override as type if set
    const component = this.getBlockComponent(blockType, entry.data);
    const typeVal = !component.isEmpty() ? component : getCachedTagString(tagIndex);
    const props = jsValueCreateEmptyObject(propsCount);
    markedArgumentBufferAppend(this.markedArgs, props);
    // Set metadata props
    switch (blockType) {
      case BlockType.H:
        if (slug !== null) jsValuePut<Bytes>(props, letters("id"), createUtf8ForJs(slug.bytes()));
        break;
      case BlockType.Ol:
        jsValuePut<Bytes>(props, letters("start"), JSValue.jsNumber(entry.data));
        break;
      case BlockType.Li: {
        const taskMark = entry.data & 255;
        if (taskMark !== 0) jsValuePut<Bytes>(props, letters("checked"), jsValueFromBoolean(isTaskChecked(taskMark)));
        break;
      }
      case BlockType.Code:
        if ((entry.flags & BLOCK_FENCED_CODE) !== 0) {
          const lang = extractLanguage(this.srcText, entry.data);
          if (lang.length !== 0) jsValuePut<Bytes>(props, letters("language"), createUtf8ForJs(lang));
        }
        break;
      case BlockType.Th:
      case BlockType.Td: {
        const alignment = alignmentFromData(entry.data);
        const alignStr = alignmentName(alignment);
        if (alignStr !== null) jsValuePut<Bytes>(props, letters("align"), stringToJs(CoreString.static(alignStr)));
        break;
      }
    }
    // Set children (skip for void elements)
    if ((blockType as BlockType) !== BlockType.Hr) jsValuePut<Bytes>(props, letters("children"), entry.children);
    const obj = this.createElement(typeVal, props);
    // Push to parent's children array
    if (this.stack.length > 0) {
      const parent = this.stack.room[this.stack.length - 1];
      jsArrayPush(parent.children, obj);
    }
    if ((blockType as BlockType) === BlockType.H) this.headingTracker.clearAfterHeading();
  }

  enterSpanImpl(this: Pinned<ParseRenderer>, given: SpanType, detail: Pinned<SpanDetail>): void {
    if (!isSafeToRecurse(this.stackCheck)) throw new ThrownJsError(jsGlobalObjectThrowStackOverflow());
    const array = jsValueCreateEmptyArray(0);
    markedArgumentBufferAppend(this.markedArgs, array);
    this.stack.push(new ParseStackEntry(/* children */ array, /* data */ 0, /* flags */ 0, kept(detail.href), kept(detail.title)));
  }

  leaveSpanImpl(this: Pinned<ParseRenderer>, spanType: SpanType): void {
    if (!isSafeToRecurse(this.stackCheck)) throw new ThrownJsError(jsGlobalObjectThrowStackOverflow());
    if (this.stack.length <= 1) return;
    const entry = (this.stack.length > 0 ? this.stack.pop() : null)!;
    const tagIndex = getSpanTypeTag(spanType);
    // Count props fields: always children (or alt for img) + metadata
    // children (or alt for img)
    let propsCount: usize = 1;
    switch (spanType) {
      case SpanType.A:
        // href
        propsCount++;
        if (entry.title.length !== 0) propsCount++;
        break;
      case SpanType.Img:
        // src
        propsCount++;
        if (entry.title.length !== 0) propsCount++;
        break;
      case SpanType.Wikilink:
        // target
        // display
        propsCount++;
        break;
      case SpanType.LatexmathDisplay:
        propsCount++;
        break;
    }
    // Build React element: { $$typeof, type, key, ref, props }
    const component = this.getSpanComponent(spanType);
    const typeVal = !component.isEmpty() ? component : getCachedTagString(tagIndex);
    const props = jsValueCreateEmptyObject(propsCount);
    markedArgumentBufferAppend(this.markedArgs, props);
    // Set metadata props
    switch (spanType) {
      case SpanType.A:
        jsValuePut<Bytes>(props, letters("href"), createUtf8ForJs(entry.href));
        if (entry.title.length !== 0) jsValuePut<Bytes>(props, letters("title"), createUtf8ForJs(entry.title));
        break;
      case SpanType.Img:
        jsValuePut<Bytes>(props, letters("src"), createUtf8ForJs(entry.href));
        if (entry.title.length !== 0) jsValuePut<Bytes>(props, letters("title"), createUtf8ForJs(entry.title));
        break;
      case SpanType.Wikilink:
        jsValuePut<Bytes>(props, letters("target"), createUtf8ForJs(entry.href));
        break;
      case SpanType.LatexmathDisplay:
        jsValuePut<Bytes>(props, letters("display"), JSVALUE_TRUE);
        break;
    }
    if (spanType === SpanType.Img) {
      // img is a void element — convert children to alt prop
      const len = int(jsValueGetLength(entry.children) & 0xffffffffn);
      if (len === 1) {
        const child = jsValueGetIndex(entry.children, 0);
        if (jsValueIsString(child)) jsValuePut<Bytes>(props, letters("alt"), child);
      } else if (len > 1) {
        // Multiple children — concatenate string parts
        const altBuf = pinned(new Buf());
        for (let i = 0; i < len; i++) {
          const child = jsValueGetIndex(entry.children, i);
          if (jsValueIsString(child)) {
            const str = jsValueToUtf8(child);
            altBuf.add(utf8BytesSlice(str));
          }
        }
        if (altBuf.length !== 0) jsValuePut<Bytes>(props, letters("alt"), createUtf8ForJs(altBuf.bytes()));
      }
    } else {
      jsValuePut<Bytes>(props, letters("children"), entry.children);
    }
    const obj = this.createElement(typeVal, props);
    // Push to parent's children array
    if (this.stack.length > 0) {
      const parent = this.stack.room[this.stack.length - 1];
      jsArrayPush(parent.children, obj);
    }
  }

  textImpl(this: Pinned<ParseRenderer>, textType: TextType, content: Bytes): void {
    if (!isSafeToRecurse(this.stackCheck)) throw new ThrownJsError(jsGlobalObjectThrowStackOverflow());
    // Track plain text for slug generation when inside a heading
    this.headingTracker.trackText(textType, content);
    if (this.stack.length === 0) return;
    if (this.stack.length === 0) unreachable();
    const parentChildren = this.stack.room[this.stack.length - 1].children;
    switch (textType) {
      case TextType.Br: {
        const brComponent = this.components.br;
        const brType = !brComponent.isEmpty() ? brComponent : getCachedTagString(TagIndex.Br);
        const emptyProps = jsValueCreateEmptyObject(0);
        markedArgumentBufferAppend(this.markedArgs, emptyProps);
        const obj = this.createElement(brType, emptyProps);
        jsArrayPush(parentChildren, obj);
        break;
      }
      case TextType.Softbr: {
        const str = stringToJs(CoreString.staticString("\n"));
        markedArgumentBufferAppend(this.markedArgs, str);
        jsArrayPush(parentChildren, str);
        break;
      }
      case TextType.NullChar: {
        const str = createUtf8ForJs(letters("\xef\xbf\xbd"));
        markedArgumentBufferAppend(this.markedArgs, str);
        jsArrayPush(parentChildren, str);
        break;
      }
      case TextType.Entity: {
        const buf = zeros(8);
        const decoded = decodeEntityToUtf8(content, buf) ?? content;
        const str = createUtf8ForJs(decoded);
        markedArgumentBufferAppend(this.markedArgs, str);
        jsArrayPush(parentChildren, str);
        break;
      }
      default: {
        const str = createUtf8ForJs(content);
        markedArgumentBufferAppend(this.markedArgs, str);
        jsArrayPush(parentChildren, str);
      }
    }
  }
}

/**
 * Component overrides keyed by HTML tag name.
 * When set, the value replaces the string tag name in the `type` field.
 */
class Components implements Value {
  constructor(
    public h1: JSValue,
    public h2: JSValue,
    public h3: JSValue,
    public h4: JSValue,
    public h5: JSValue,
    public h6: JSValue,
    public p: JSValue,
    public blockquote: JSValue,
    public ul: JSValue,
    public ol: JSValue,
    public li: JSValue,
    public pre: JSValue,
    public hr: JSValue,
    public html: JSValue,
    public table: JSValue,
    public thead: JSValue,
    public tbody: JSValue,
    public tr: JSValue,
    public th: JSValue,
    public td: JSValue,
    public em: JSValue,
    public strong: JSValue,
    public a: JSValue,
    public img: JSValue,
    public code: JSValue,
    public del: JSValue,
    public math: JSValue,
    public u: JSValue,
    public br: JSValue,
  ) {}

  moved(): Components {
    return new Components(
      this.h1,
      this.h2,
      this.h3,
      this.h4,
      this.h5,
      this.h6,
      this.p,
      this.blockquote,
      this.ul,
      this.ol,
      this.li,
      this.pre,
      this.hr,
      this.html,
      this.table,
      this.thead,
      this.tbody,
      this.tr,
      this.th,
      this.td,
      this.em,
      this.strong,
      this.a,
      this.img,
      this.code,
      this.del,
      this.math,
      this.u,
      this.br,
    );
  }

  static default(): Pinned<Components> {
    return new Components(
      /* h1 */ JSValue.default(),
      /* h2 */ JSValue.default(),
      /* h3 */ JSValue.default(),
      /* h4 */ JSValue.default(),
      /* h5 */ JSValue.default(),
      /* h6 */ JSValue.default(),
      /* p */ JSValue.default(),
      /* blockquote */ JSValue.default(),
      JSValue.default(),
      /* ol */ JSValue.default(),
      /* li */ JSValue.default(),
      /* pre */ JSValue.default(),
      /* hr */ JSValue.default(),
      /* html */ JSValue.default(),
      /* table */ JSValue.default(),
      /* thead */ JSValue.default(),
      /* tbody */ JSValue.default(),
      /* tr */ JSValue.default(),
      /* th */ JSValue.default(),
      /* td */ JSValue.default(),
      /* em */ JSValue.default(),
      /* strong */ JSValue.default(),
      JSValue.default(),
      /* img */ JSValue.default(),
      /* code */ JSValue.default(),
      /* del */ JSValue.default(),
      /* math */ JSValue.default(),
      JSValue.default(),
      /* br */ JSValue.default(),
    );
  }
}

class ParseStackEntry implements Value {
  constructor(
    readonly children: JSValue,
    readonly data: u32,
    readonly flags: u32,
    readonly href: Bytes,
    readonly title: Bytes,
  ) {}
}

/**
 * Renderer that calls JavaScript callbacks for each markdown element.
 * Only an element with a callback buffers its children; the rest write to the enclosing buffer.
 */
class JsCallbackRenderer implements Value {
  constructor(
    readonly srcText: Bytes,
    readonly stack: Inline<Pinned<Vec<Pinned<CallbackStackEntry>>>>,
    /** Indices into `stack` of the entries that collect output, innermost last. */
    readonly collecting: Inline<Pinned<Vec<usize>>>,
    /** Number of ul/ol entries on `stack`. */
    public listDepth: u32,
    readonly callbacks: Inline<Pinned<Callbacks>>,
    readonly headingTracker: Inline<Pinned<HeadingIdTracker>>,
    readonly stackCheck: StackCheck,
  ) {}

  enterBlock(this: Pinned<JsCallbackRenderer>, blockType: BlockType, data: u32, flags: u32): true | ThrownParserParserError {
    try {
      this.enterBlockImpl(blockType, data, flags);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      return new ThrownParserParserError(jsToParserErr(e.error));
    }
    return true;
  }

  leaveBlock(this: Pinned<JsCallbackRenderer>, blockType: BlockType, data: u32): true | ThrownParserParserError {
    try {
      this.leaveBlockImpl(blockType, data);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      return new ThrownParserParserError(jsToParserErr(e.error));
    }
    return true;
  }

  enterSpan(this: Pinned<JsCallbackRenderer>, spanType: SpanType, detail: Pinned<SpanDetail>): true | ThrownParserParserError {
    try {
      this.enterSpanImpl(spanType, detail);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      return new ThrownParserParserError(jsToParserErr(e.error));
    }
    return true;
  }

  leaveSpan(this: Pinned<JsCallbackRenderer>, spanType: SpanType): true | ThrownParserParserError {
    try {
      this.leaveSpanImpl(spanType);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      return new ThrownParserParserError(jsToParserErr(e.error));
    }
    return true;
  }

  text(this: Pinned<JsCallbackRenderer>, textType: TextType, content: Bytes): true | ThrownParserParserError {
    try {
      this.textImpl(textType, content);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      return new ThrownParserParserError(jsToParserErr(e.error));
    }
    return true;
  }

  static init(srcText: Bytes, headingIds: boolean): Pinned<JsCallbackRenderer> {
    const self_ = pinned(
      new JsCallbackRenderer(
        srcText,
        new Vec<Pinned<CallbackStackEntry>>(),
        /* collecting */ new Vec<usize>(),
        /* listDepth */ 0,
        Callbacks.default().moved(),
        /* headingTracker */ HeadingIdTracker.init(headingIds),
        init(),
      ),
    );
    self_.pushEntry(CallbackStackEntry.default(), true);
    return self_;
  }

  extractCallbacks(this: Pinned<JsCallbackRenderer>, callbacks: Pinned<RenderCallbacks>): void {
    const callback = callbacks.heading;
    if (callback !== null) this.callbacks.heading = callback;
    const callbacksCallback = callbacks.paragraph;
    if (callbacksCallback !== null) this.callbacks.paragraph = callbacksCallback;
    const callback2 = callbacks.blockquote;
    if (callback2 !== null) this.callbacks.blockquote = callback2;
    const callback3 = callbacks.code;
    if (callback3 !== null) this.callbacks.code = callback3;
    const callback4 = callbacks.list;
    if (callback4 !== null) this.callbacks.list = callback4;
    const callback5 = callbacks.listItem;
    if (callback5 !== null) this.callbacks.listItem = callback5;
    const callback6 = callbacks.hr;
    if (callback6 !== null) this.callbacks.hr = callback6;
    const callback7 = callbacks.table;
    if (callback7 !== null) this.callbacks.table = callback7;
    const callback8 = callbacks.thead;
    if (callback8 !== null) this.callbacks.thead = callback8;
    const callback10 = callbacks.tbody;
    if (callback10 !== null) this.callbacks.tbody = callback10;
    const callback11 = callbacks.tr;
    if (callback11 !== null) this.callbacks.tr = callback11;
    const callback12 = callbacks.th;
    if (callback12 !== null) this.callbacks.th = callback12;
    const callback13 = callbacks.td;
    if (callback13 !== null) this.callbacks.td = callback13;
    const callback14 = callbacks.html;
    if (callback14 !== null) this.callbacks.html = callback14;
    const callback15 = callbacks.strong;
    if (callback15 !== null) this.callbacks.strong = callback15;
    const callback16 = callbacks.emphasis;
    if (callback16 !== null) this.callbacks.emphasis = callback16;
    const callback17 = callbacks.link;
    if (callback17 !== null) this.callbacks.link = callback17;
    const callback18 = callbacks.image;
    if (callback18 !== null) this.callbacks.image = callback18;
    const callback19 = callbacks.codespan;
    if (callback19 !== null) this.callbacks.codespan = callback19;
    const callback20 = callbacks.strikethrough;
    if (callback20 !== null) this.callbacks.strikethrough = callback20;
    const callback21 = callbacks.text;
    if (callback21 !== null) this.callbacks.text = callback21;
  }

  renderer(this: Pinned<JsCallbackRenderer>): Pinned<Renderer> {
    return new Renderer(new JsCallbackRendererAsRendererImpl(this));
  }

  pushEntry(this: Pinned<JsCallbackRenderer>, entry: Pinned<CallbackStackEntry>, collects: boolean): void {
    "use inline";
    if (collects) this.collecting.push(this.stack.length);
    const blockType = entry.blockType;
    if (blockType === BlockType.Ul || blockType === BlockType.Ol) this.listDepth = (this.listDepth + 1) >>> 0;
    this.stack.push(entry);
  }

  /** Never pops the root. */
  popEntry(this: Pinned<JsCallbackRenderer>): Pinned<CallbackStackEntry> | null {
    if (this.stack.length <= 1) return null;
    if (this.stack.length === 0) return null;
    const entry = this.stack.pop();
    if (this.collecting.length > 0 && this.collecting.room[this.collecting.length - 1] === this.stack.length)
      this.collecting.length > 0 ? this.collecting.pop() : null;
    const blockType = entry.blockType;
    if (blockType === BlockType.Ul || blockType === BlockType.Ol) this.listDepth = (this.listDepth - 1) >>> 0;
    return entry;
  }

  appendOutput(this: Pinned<JsCallbackRenderer>, data: Bytes): void {
    "use inline";
    if (this.collecting.length > 0) {
      const i = this.collecting.room[this.collecting.length - 1];
      this.stack.room[i].buffer.add(data);
    }
  }

  popAndCallback(this: Pinned<JsCallbackRenderer>, callback: JSValue, meta: JSValue | null): void {
    const entry = this.popEntry();
    if (entry === null) return;
    if (callback.isEmpty()) {
      // Empty unless the parser's enter/leave events were unbalanced (#39496).
      this.appendOutput(entry.buffer.bytes());
      // callback returned null/undefined → omit element
      return;
    }
    if (!isSafeToRecurse(this.stackCheck)) throw new ThrownJsError(jsGlobalObjectThrowStackOverflow());
    // Convert children to JS string
    const childrenJs = createUtf8ForJs(entry.buffer.bytes());
    // Call the JS callback
    const jsValue =
      meta !== null ? callback.withCall(JSVALUE_UNDEFINED, [childrenJs, meta]) : callback.withCall(JSVALUE_UNDEFINED, [childrenJs]);
    if (jsValue.isUndefinedOrNull()) return;
    const slice = jsValueToUtf8(jsValue);
    this.appendOutput(utf8BytesSlice(slice));
  }

  intoResult(this: Pinned<JsCallbackRenderer>): Buf {
    "use inline";
    const all = this.stack.all();
    const callbackStackEntrys = this.stack.all();
    return 0 < callbackStackEntrys.length ? callbackStackEntrys[0].buffer.moved() : new Buf();
  }

  enterBlockImpl(this: Pinned<JsCallbackRenderer>, blockType: BlockType, data: u32, flags: u32): void {
    if (!isSafeToRecurse(this.stackCheck)) throw new ThrownJsError(jsGlobalObjectThrowStackOverflow());
    if (blockType === BlockType.Doc) return;
    if ((blockType as BlockType) === BlockType.H) this.headingTracker.enterHeading();
    // For li: record its 0-based index within the parent list, then
    // increment the parent's counter so the next sibling gets index+1.
    let childIndex: u32 = 0;
    if ((blockType as BlockType) === BlockType.Li && this.stack.length !== 0) {
      const last = this.stack.length - 1;
      if (this.stack.length === 0) unreachable();
      const parent = this.stack.room[last];
      childIndex = parent.childIndex;
      parent.childIndex = (parent.childIndex + 1) >>> 0;
    }
    const collects = !this.getBlockCallback(blockType).isEmpty();
    this.pushEntry(
      new CallbackStackEntry(new Buf(), blockType, data, flags, childIndex, /* href */ NOTHING, /* title */ NOTHING),
      collects,
    );
  }

  leaveBlockImpl(this: Pinned<JsCallbackRenderer>, blockType: BlockType, given: u32): void {
    if (!isSafeToRecurse(this.stackCheck)) throw new ThrownJsError(jsGlobalObjectThrowStackOverflow());
    if (blockType === BlockType.Doc) return;
    const callback = this.getBlockCallback(blockType);
    let meta: JSValue | null;
    if (callback.isEmpty()) {
      if ((blockType as BlockType) === BlockType.H) this.headingTracker.leaveHeading();
      meta = null;
    } else {
      let x: [u32, u32];
      if (this.stack.length > 0) {
        const top = this.stack.room[this.stack.length - 1];
        x = [top.data, top.flags];
      } else {
        x = [0, 0];
      }
      const [data, flags] = x;
      meta = this.createBlockMeta(blockType, data, flags);
    }
    this.popAndCallback(callback, meta);
    if ((blockType as BlockType) === BlockType.H) this.headingTracker.clearAfterHeading();
  }

  enterSpanImpl(this: Pinned<JsCallbackRenderer>, spanType: SpanType, detail: Pinned<SpanDetail>): void {
    if (!isSafeToRecurse(this.stackCheck)) throw new ThrownJsError(jsGlobalObjectThrowStackOverflow());
    const collects = !this.getSpanCallback(spanType).isEmpty();
    const entry = collects
      ? pinned(
          new CallbackStackEntry(
            new Buf(),
            BlockType.Doc,
            /* data */ 0,
            /* flags */ 0,
            /* childIndex */ 0,
            kept(detail.href),
            kept(detail.title),
          ),
        )
      : CallbackStackEntry.default();
    this.pushEntry(entry, collects);
  }

  leaveSpanImpl(this: Pinned<JsCallbackRenderer>, spanType: SpanType): void {
    if (!isSafeToRecurse(this.stackCheck)) throw new ThrownJsError(jsGlobalObjectThrowStackOverflow());
    const callback = this.getSpanCallback(spanType);
    let meta: JSValue | null = null;
    if (this.stack.length > 0) {
      const top = this.stack.room[this.stack.length - 1];
      if (!callback.isEmpty()) meta = this.createSpanMeta(spanType, top.href, top.title);
    }
    this.popAndCallback(callback, meta);
  }

  textImpl(this: Pinned<JsCallbackRenderer>, textType: TextType, content: Bytes): void {
    if (!isSafeToRecurse(this.stackCheck)) throw new ThrownJsError(jsGlobalObjectThrowStackOverflow());
    // Track plain text for slug generation when inside a heading
    this.headingTracker.trackText(textType, content);
    switch (textType) {
      case TextType.NullChar:
        this.appendOutput(letters("\xef\xbf\xbd"));
        break;
      case TextType.Br:
        this.appendOutput(letters("\n"));
        break;
      case TextType.Softbr:
        this.appendOutput(letters("\n"));
        break;
      case TextType.Entity:
        this.decodeAndAppendEntity(content);
        break;
      default:
        if (!this.callbacks.text.isEmpty()) this.callTextCallback(content);
        else this.appendOutput(content);
    }
  }

  callTextCallback(this: Pinned<JsCallbackRenderer>, content: Bytes): void {
    if (!isSafeToRecurse(this.stackCheck)) throw new ThrownJsError(jsGlobalObjectThrowStackOverflow());
    const textJs = createUtf8ForJs(content);
    const jsValue = this.callbacks.text.withCall(JSVALUE_UNDEFINED, [textJs]);
    if (!jsValue.isUndefinedOrNull()) {
      const slice = jsValueToUtf8(jsValue);
      this.appendOutput(utf8BytesSlice(slice));
    }
  }

  decodeAndAppendEntity(this: Pinned<JsCallbackRenderer>, entityText: Bytes): void {
    "use inline";
    const buf = zeros(8);
    const decoded = decodeEntityToUtf8(entityText, buf) ?? entityText;
    this.appendTextOrRaw(decoded);
  }

  /** Append text through the text callback if one is set, otherwise raw append. */
  appendTextOrRaw(this: Pinned<JsCallbackRenderer>, content: Bytes): void {
    if (!this.callbacks.text.isEmpty()) {
      this.callTextCallback(content);
      return;
    }
    this.appendOutput(content);
  }

  getBlockCallback(this: Pinned<JsCallbackRenderer>, blockType: BlockType): JSValue {
    switch (blockType) {
      case BlockType.H:
        return this.callbacks.heading;
      case BlockType.P:
        return this.callbacks.paragraph;
      case BlockType.Quote:
        return this.callbacks.blockquote;
      case BlockType.Code:
        return this.callbacks.code;
      case BlockType.Ul:
      case BlockType.Ol:
        return this.callbacks.list;
      case BlockType.Li:
        return this.callbacks.listItem;
      case BlockType.Hr:
        return this.callbacks.hr;
      case BlockType.Table:
        return this.callbacks.table;
      case BlockType.Thead:
        return this.callbacks.thead;
      case BlockType.Tbody:
        return this.callbacks.tbody;
      case BlockType.Tr:
        return this.callbacks.tr;
      case BlockType.Th:
        return this.callbacks.th;
      case BlockType.Td:
        return this.callbacks.td;
      case BlockType.Html:
        return this.callbacks.html;
      default:
        return JSVALUE_ZERO;
    }
  }

  getSpanCallback(this: Pinned<JsCallbackRenderer>, spanType: SpanType): JSValue {
    switch (spanType) {
      case SpanType.Em:
        return this.callbacks.emphasis;
      case SpanType.Strong:
        return this.callbacks.strong;
      case SpanType.A:
        return this.callbacks.link;
      case SpanType.Img:
        return this.callbacks.image;
      case SpanType.Code:
        return this.callbacks.codespan;
      case SpanType.Del:
        return this.callbacks.strikethrough;
      default:
        return JSVALUE_ZERO;
    }
  }

  /**
   * Returns the parent ul/ol entry for the current li (top of stack).
   * Returns None if the stack shape is unexpected.
   */
  parentList(this: Pinned<JsCallbackRenderer>): Pinned<CallbackStackEntry> | null {
    const len = this.stack.length;
    if (len < 2) return null;
    const parent = this.stack.room[len - 2];
    if (parent.blockType === BlockType.Ul || (parent.blockType as BlockType) === BlockType.Ol) return parent;
    return null;
  }

  createBlockMeta(this: Pinned<JsCallbackRenderer>, blockType: BlockType, data: u32, flags: u32): JSValue | null {
    switch (blockType) {
      case BlockType.H: {
        const slug = this.headingTracker.leaveHeading();
        const fieldCount = slug !== null ? 2 : 1;
        const obj = jsValueCreateEmptyObject(fieldCount);
        jsValuePut<Bytes>(obj, letters("level"), JSValue.jsNumber(data));
        if (slug !== null) jsValuePut<Bytes>(obj, letters("id"), createUtf8ForJs(slug));
        return obj;
      }
      case BlockType.Ol:
        return JSValue.taken(
          callInternal("BunMarkdownMeta__createList", [
            boolGiven(true),
            JSValue.jsNumber(data).given(),
            u32Given(Math.max(this.listDepth - 1, 0)),
          ]),
        );
      case BlockType.Ul:
        return JSValue.taken(
          callInternal("BunMarkdownMeta__createList", [
            boolGiven(false),
            JSVALUE_UNDEFINED.given(),
            u32Given(Math.max(this.listDepth - 1, 0)),
          ]),
        );
      case BlockType.Code:
        if ((flags & BLOCK_FENCED_CODE) !== 0) {
          const lang = extractLanguage(this.srcText, data);
          if (lang.length !== 0) {
            const obj = jsValueCreateEmptyObject(1);
            jsValuePut<Bytes>(obj, letters("language"), createUtf8ForJs(lang));
            return obj;
          }
        }
        return null;
      case BlockType.Th:
      case BlockType.Td: {
        const alignment = alignmentFromData(data);
        const alignStr = alignmentName(alignment);
        const alignJs = alignStr !== null ? stringToJs(CoreString.static(alignStr)) : JSVALUE_UNDEFINED;
        return JSValue.taken(callInternal("BunMarkdownMeta__createCell", [alignJs.given()]));
      }
      case BlockType.Li: {
        // The li entry is still on top of the stack; parent ul/ol is at len-2.
        const len = this.stack.length;
        const itemIndex = len > 1 ? this.stack.room[len - 1].childIndex : 0;
        const parent = this.parentList();
        const isOrdered = parent !== null && parent.blockType === BlockType.Ol;
        // `listDepth` includes the immediate parent list; subtract it
        // so that items in a top-level list report depth 0.
        const depth = Math.max(this.listDepth - 1, 0);
        const taskMark = data & 255;
        const startJs = isOrdered ? JSValue.jsNumber(parent!.data as number) : JSVALUE_UNDEFINED;
        const checkedJs = taskMark !== 0 ? jsValueFromBoolean(isTaskChecked(taskMark)) : JSVALUE_UNDEFINED;
        return JSValue.taken(
          callInternal("BunMarkdownMeta__createListItem", [
            u32Given(itemIndex),
            u32Given(depth),
            boolGiven(isOrdered),
            startJs.given(),
            checkedJs.given(),
          ]),
        );
      }
      default:
        return null;
    }
  }

  createSpanMeta(this: Pinned<JsCallbackRenderer>, spanType: SpanType, href: Bytes, title: Bytes): JSValue | null {
    if (spanType === SpanType.A) {
      const href2 = createUtf8ForJs(href);
      const title2 = title.length !== 0 ? createUtf8ForJs(title) : JSVALUE_UNDEFINED;
      return JSValue.taken(callInternal("BunMarkdownMeta__createLink", [href2.given(), title2.given()]));
    }
    if (spanType === SpanType.Img) {
      // Image meta shares shape with link (src/href are both the first
      // field). We use a separate cached structure would require a
      // second slot, so just fall back to the generic path here —
      // images are rare enough that it doesn't matter.
      const obj = jsValueCreateEmptyObject(2);
      jsValuePut<Bytes>(obj, letters("src"), createUtf8ForJs(href));
      if (title.length !== 0) jsValuePut<Bytes>(obj, letters("title"), createUtf8ForJs(title));
      return obj;
    }
    return null;
  }
}

class Callbacks implements Value {
  constructor(
    public heading: JSValue,
    public paragraph: JSValue,
    public blockquote: JSValue,
    public code: JSValue,
    public list: JSValue,
    public listItem: JSValue,
    public hr: JSValue,
    public table: JSValue,
    public thead: JSValue,
    public tbody: JSValue,
    public tr: JSValue,
    public th: JSValue,
    public td: JSValue,
    public html: JSValue,
    public strong: JSValue,
    public emphasis: JSValue,
    public link: JSValue,
    public image: JSValue,
    public codespan: JSValue,
    public strikethrough: JSValue,
    public text: JSValue,
  ) {}

  moved(): Callbacks {
    return new Callbacks(
      this.heading,
      this.paragraph,
      this.blockquote,
      this.code,
      this.list,
      this.listItem,
      this.hr,
      this.table,
      this.thead,
      this.tbody,
      this.tr,
      this.th,
      this.td,
      this.html,
      this.strong,
      this.emphasis,
      this.link,
      this.image,
      this.codespan,
      this.strikethrough,
      this.text,
    );
  }

  static default(): Pinned<Callbacks> {
    "use inline";
    return new Callbacks(
      /* heading */ JSValue.default(),
      /* paragraph */ JSValue.default(),
      /* blockquote */ JSValue.default(),
      /* code */ JSValue.default(),
      /* list */ JSValue.default(),
      /* listItem */ JSValue.default(),
      /* hr */ JSValue.default(),
      /* table */ JSValue.default(),
      /* thead */ JSValue.default(),
      /* tbody */ JSValue.default(),
      /* tr */ JSValue.default(),
      /* th */ JSValue.default(),
      /* td */ JSValue.default(),
      /* html */ JSValue.default(),
      /* strong */ JSValue.default(),
      /* emphasis */ JSValue.default(),
      /* link */ JSValue.default(),
      /* image */ JSValue.default(),
      /* codespan */ JSValue.default(),
      /* strikethrough */ JSValue.default(),
      /* text */ JSValue.default(),
    );
  }
}

class CallbackStackEntry implements Value {
  constructor(
    readonly buffer: Inline<Pinned<Buf>>,
    readonly blockType: BlockType,
    readonly data: u32,
    readonly flags: u32,
    /**
     * For ul/ol: number of li children seen so far (next li's index).
     * For li: this item's 0-based index within its parent list.
     */
    public childIndex: u32,
    readonly href: Bytes,
    readonly title: Bytes,
  ) {}

  static default(): Pinned<CallbackStackEntry> {
    "use inline";
    return new CallbackStackEntry(
      new Buf(),
      BlockType.Doc,
      /* data */ 0,
      /* flags */ 0,
      /* childIndex */ 0,
      /* href */ NOTHING,
      /* title */ NOTHING,
    );
  }
}

/** Slice the language token out of a fenced-code info string. */
function extractLanguage(srcText: Bytes, infoBeg: u32): Bytes {
  let langEnd: u32 = infoBeg;
  while (langEnd < srcText.length) {
    const c = srcText[langEnd];
    if (c === ch(" ") || c === 9 || c === 10 || c === 13) break;
    langEnd = (langEnd + 1) >>> 0;
  }
  if (langEnd > infoBeg) return srcText.subarray(infoBeg, langEnd);
  return NOTHING;
}

/** Cached tag string indices — must match `BunMarkdownTagStrings.h`. */
const enum TagIndex {
  H1,
  H2,
  H3,
  H4,
  H5,
  H6,
  P,
  Blockquote,
  Ul,
  Ol,
  Li,
  Pre,
  Hr,
  Html,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  Div,
  Em,
  Strong,
  A,
  Img,
  Code,
  Del,
  Math,
  U,
  Br,
}

function getCachedTagString(tag: TagIndex): JSValue {
  "use inline";
  return JSValue.taken(callInternal("BunMarkdownTagStrings__getTagString", [u8Given(tag)]));
}

function getBlockTypeTag(blockType: BlockType, data: u32): TagIndex {
  switch (blockType) {
    case BlockType.H:
      switch (data) {
        case 1:
          return TagIndex.H1;
        case 2:
          return TagIndex.H2;
        case 3:
          return TagIndex.H3;
        case 4:
          return TagIndex.H4;
        case 5:
          return TagIndex.H5;
        default:
          return TagIndex.H6;
      }
      break;
    case BlockType.P:
      return TagIndex.P;
    case BlockType.Quote:
      return TagIndex.Blockquote;
    case BlockType.Ul:
      return TagIndex.Ul;
    case BlockType.Ol:
      return TagIndex.Ol;
    case BlockType.Li:
      return TagIndex.Li;
    case BlockType.Code:
      return TagIndex.Pre;
    case BlockType.Hr:
      return TagIndex.Hr;
    case BlockType.Html:
      return TagIndex.Html;
    case BlockType.Table:
      return TagIndex.Table;
    case BlockType.Thead:
      return TagIndex.Thead;
    case BlockType.Tbody:
      return TagIndex.Tbody;
    case BlockType.Tr:
      return TagIndex.Tr;
    case BlockType.Th:
      return TagIndex.Th;
    case BlockType.Td:
      return TagIndex.Td;
    default:
      return TagIndex.Div;
  }
}

function getSpanTypeTag(spanType: SpanType): TagIndex {
  return GET_SPAN_TYPE_TAG_TABLE[spanType];
}
