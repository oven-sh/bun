"use on demand";
"use among threads";
import { Buf, concat } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear } from "../../rust/bytes.ts";
import { failureOf, unreachable } from "../../rust/core.ts";
import { formatted } from "../../rust/formatting.ts";
import { Vec, pinned, roomy } from "../../rust/vec.ts";
import { ch, letters } from "dough";
import { SELECTOR_CAP, TAG_HANDLERS, ThrownBundlerErrorError, elementEntry, lolErr } from "../ahead.ts";
import { indexDefault } from "../ast/base.ts";
import { ImportRecord, Tag, internalBitFlagsDefault } from "../ast/import-record.ts";
import { type ImportKind, LOC_EMPTY, type Log, RANGE_NONE, type Source } from "../ast/index.ts";
import { astAllocVecFromSlice_U8 } from "../bun-alloc/index.ts";
import { replaceChar } from "../bun-core/index.ts";
import { immutableLastIndexOfChar, indexOfAny } from "../bun-core/string/immutable.ts";
import type { HTMLLoader } from "./linker-context/generate-compile-result-for-html-chunk.ts";
import { ThrownBoxDynError } from "../common/records.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import type { Element } from "../model/lol-html/rewritable-units/element.ts";
import { HtmlRewriter, ThrownRewritingError, rewritingErrorFmt } from "../model/lol-html/rewriter.ts";
import { type DocumentContentHandlers, type ElementContentHandlers, Settings } from "../model/lol-html/rewriter/settings.ts";
import type { Compound } from "../model/lol-html/selectors-vm/parser.ts";
import { Path, dirnameOrRoot, isAbsolute, volume } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import type { BackRef } from "../ptr/index.ts";
import { FileSystem } from "../resolver/index.ts";
import { existsZ } from "../sys/index.ts";

function getValueOfOutputSink(outputSink: OutputSink): BackRef<Pinned<OutputBuffer>, Pinned<OutputBuffer>> {
  switch (outputSink.kind) {
    case OutputSinkKind.Buffer:
      return outputSink.value;
    default:
      unreachable();
  }
}

/**
 * The single `lol_html::OutputSink` type every Bun `HtmlRewriter` is built
 * with (here and in `HTMLRewriter`), so lol_html's rewriter/tokenizer
 * machinery is instantiated once rather than once per sink closure type.
 */
export const enum OutputSinkKind {
  /**
   * `HTMLRewriter`'s response pipe: every chunk is appended to its staging
   * buffer (statically dispatched — this is the throughput-sensitive user).
   * The pipe owns the rewriter that owns this sink, so the back-reference
   * invariant holds structurally.
   */
  Buffer,
  /** The bundler's HTML scanner. */
  Callback,
}
export type OutputSink =
  | { readonly kind: OutputSinkKind.Buffer; readonly value: BackRef<Pinned<OutputBuffer>, Pinned<OutputBuffer>> }
  | { readonly kind: OutputSinkKind.Callback; readonly value: (a: Bytes) => void };

class OutputBuffer implements Value {
  constructor(
    readonly bytes: Inline<Pinned<Buf>>,
    /** There was no memory for a chunk. What was held and what follows is dropped. */
    public isIncomplete: boolean,
  ) {}

  append(this: Pinned<OutputBuffer>, chunk: Bytes): void {
    "use inline";
    const bytes = this.bytes;
    if (chunk.length <= bytes.room.length - bytes.length || this.grow(bytes, chunk.length)) bytes.add(chunk);
  }

  grow(this: Pinned<OutputBuffer>, bytes: Pinned<Buf>, additional: usize): boolean {
    "use cold";
    let isIncomplete = this.isIncomplete;
    if (!isIncomplete) {
      bytes.reserve(additional);
      isIncomplete = false;
    }
    if (isIncomplete) {
      bytes.become(new Buf());
      this.isIncomplete = true;
    }
    return !this.isIncomplete;
  }
}

export function outputSinkHandleChunk(self: OutputSink, chunk: Bytes): OutputSink {
  "use inline";
  if (self.kind === OutputSinkKind.Buffer) {
    getValueOfOutputSink(self).get<Pinned<OutputBuffer>>().append(chunk);
    return self;
  }
  const callback = self.value;
  outputSinkCall(callback, chunk);
  return self;
}

function outputSinkCall(callback: (a: Bytes) => void, chunk: Bytes): void {
  "use cold";
  callback(chunk);
}

export class HTMLScanner implements Value {
  constructor(
    readonly importRecords: Inline<Pinned<Vec<Pinned<ImportRecord>>>>,
    readonly log: Log,
    readonly source: Pinned<Source>,
  ) {}

  static init(log: Log, source: Pinned<Source>): HTMLScanner {
    return new HTMLScanner(new Vec<Pinned<ImportRecord>>(), log, source);
  }

  createImportRecord(this: Pinned<HTMLScanner>, written: Bytes, kind: ImportKind): void {
    // In the path of a URL `\` is a separator.
    const end = indexOfAny(written, letters("?#")) ?? written.length;
    const urlPath = written.subarray(0, end);
    const rest = written.subarray(end);
    const index = indexOfAny(urlPath, letters(":/\\"));
    const hasScheme = index !== null && urlPath[index] === ch(":");
    const char = replaceChar(urlPath, ch("\\"), ch("/"));
    const withSlashes: Cow<Bytes, Pinned<Buf>> = char.kind === CowKind.Owned && !hasScheme && volume(written).length === 0
      ? { kind: CowKind.Owned, value: pinned(concat(char.value.bytes(), rest)) }
      : { kind: CowKind.Borrowed, value: written };
    const inputPath = cowDeref_U8s(withSlashes);
    let resolved: Pinned<GenericPath<Pinned<HeapBackend>>>;
    // In HTML, sometimes people do /src/index.js
    // In that case, we don't want to use the absolute filesystem path, we want to use the path relative to the project root
    let pathToUse: Bytes;
    if (inputPath.length > 1 && inputPath[0] === ch("/")) {
      resolved = GenericPath.resolve([FileSystem.get().topLevelDir(), inputPath.subarray(1)]);
      resolved.copyTrailingSepFrom(inputPath);
      pathToUse = resolved.asSlice();
    } else if (written.length > 2 && written[0] !== ch(".") && written[1] !== ch("/")) {
      // Check if imports to (e.g) "App.tsx" are actually relative imoprts w/o the "./"
      const indexOfDot = immutableLastIndexOfChar(inputPath, ch("."));
      if (indexOfDot === null) {
        pathToUse = inputPath;
      } else {
        const ext = inputPath.subarray(indexOfDot);
        if (ext.length > 4) {
          pathToUse = inputPath;
        } else {
          // /foo/bar/index.html -> /foo/bar
          const dirname = dirnameOrRoot(this.source.path.text);
          if (!isAbsolute(dirname)) {
            pathToUse = inputPath;
          } else {
            resolved = GenericPath.resolve([dirname, inputPath]);
            resolved.copyTrailingSepFrom(inputPath);
            if (existsZ(resolved.asSlice())) pathToUse = resolved.asSlice();
            else pathToUse = inputPath;
          }
        }
      }
    } else {
      pathToUse = inputPath;
    }
    const buffer = pinned(astAllocVecFromSlice_U8(pathToUse));
    const owned = buffer.bytes();
    const record = pinned(
      new ImportRecord(
        RANGE_NONE,
        Path.init(owned),
        kind,
        Tag.None,
        /* loader */ null,
        /* sourceIndex */ indexDefault(),
        /* originalPath */ NOTHING,
        internalBitFlagsDefault(),
      ),
    );
    this.importRecords.push(record);
  }

  onHtmlParseError(this: Pinned<HTMLScanner>, message: Bytes): void {
    "use inline";
    // Vec/Box allocations abort on OOM; just call. `IntoText for
    // Vec<u8>` → `Cow::Owned`, so the Log owns and drops the copy.
    this.log.addError<Pinned<Buf>>(this.source, LOC_EMPTY, Buf.of(message));
  }

  onTag(this: Pinned<HTMLScanner>, element: Pinned<Element>, path: Bytes, urlAttribute: Bytes, kind: ImportKind): void {
    "use inline";
    failureOf(() => this.createImportRecord(path, kind), ThrownBundlerErrorError);
  }

  scan(this: Pinned<HTMLScanner>, input: Bytes): void {
    htmlProcessorRun_HTMLScannerFalse(this, input);
  }

  htmlProcessorHandlerOnTag(this: Pinned<HTMLScanner>, element: Pinned<Element>, path: Bytes, urlAttribute: Bytes, kind: ImportKind): void {
    "use inline";
    this.onTag(element, path, urlAttribute, kind);
  }

  onHtmlParseErrorBytes(this: Pinned<HTMLScanner>, message: Bytes): void {
    "use inline";
    this.onHtmlParseError(message);
  }
}
export class TagHandler implements Value {
  constructor(
    /** CSS selector to match elements */
    readonly selector: string,
    /** The attribute to extract the URL from */
    readonly urlAttribute: string,
    /** The kind of import to create */
    readonly kind: ImportKind,
  ) {}

  static new(selector: string, urlAttribute: string, kind: ImportKind): TagHandler {
    return new TagHandler(selector, urlAttribute, kind);
  }
}

export function htmlProcessorRun(this_: HTMLLoader, input: Bytes): void {
  // Every handler closure and the output sink capture this raw pointer
  // so one `&mut T` can service them all; `this` is not reborrowed
  // until the rewriter holding those closures is gone.
  const thisPtr: HTMLLoader | null = this_;
  const elementContentHandlers = pinned(
    roomy<[Cow<Pinned<Vec<Pinned<Vec<Compound>>>>, Pinned<Vec<Pinned<Vec<Compound>>>>>, Pinned<ElementContentHandlers>]>(SELECTOR_CAP),
  );
  for (const tagInfo of TAG_HANDLERS) {
    const onElement = (element: Pinned<Element>): void => {
      if (tagInfo.urlAttribute !== "" && element.hasAttribute(tagInfo.urlAttribute)) {
        const value = element.getAttribute(tagInfo.urlAttribute) ?? "";
        if (value !== "") thisPtr.onTag(element, bytesNear(value), bytesNear(tagInfo.urlAttribute), tagInfo.kind);
      }
    };
    elementContentHandlers.push(elementEntry(tagInfo.selector, onElement));
  }
  const all: Lasting<string[]> = ["body", "head", "html"];
  for (let which = 0; which < 3; which++) {
    const tag = all[which];
    const onElement = (element: Pinned<Element>): void => {
      const stop = which === 0 ? thisPtr.onBodyTag(element) : which === 1 ? thisPtr.onHeadTag(element) : thisPtr.onHtmlTag(element);
      // The exact text lol-html's C API attached to a
      // LOL_HTML_STOP directive (c-api/rewriter_builder.rs).
      if (stop) throw new ThrownBoxDynError("The rewriter has been stopped.");
    };
    elementContentHandlers.push(elementEntry(tag, onElement));
  }
  // lol_html only buffers the unparsed tail of each write, so the default preallocation is enough.
  const settings = new Settings(elementContentHandlers, new Vec<Pinned<DocumentContentHandlers>>());
  // lol-html signals end-of-document with one zero-length chunk; the
  // C-API sink routed that to a no-op `done()`, never to `onWriteHtml`.
  const outputSink: OutputSink = {
    kind: OutputSinkKind.Callback,
    value: (chunk: Bytes): void => {
      if (chunk.length !== 0) {
        thisPtr.onWriteHtml(chunk);
        return;
      }
    },
  };
  // The rewriter — the sole holder of `thisPtr`-derived aliases — is
  // consumed (or dropped on a failed `write`) inside this closure, so
  // reasserting the original `&mut T` borrow afterward is sound.
  let res: true | ThrownRewritingError;
  try {
    const rewriter = pinned(HtmlRewriter.new(settings, outputSink));
    rewriter.write(input);
    rewriter.end();
    res = true;
  } catch (e) {
    if (!(e instanceof ThrownRewritingError)) throw e;
    res = e;
  }
  if (res instanceof ThrownRewritingError) {
    const err = res.error;
    this_.onHtmlParseError(bytesNear(formatted(f => rewritingErrorFmt(err, f))));
  }
  try {
    if (res instanceof ThrownRewritingError) throw res;
  } catch (e) {
    if (!(e instanceof ThrownRewritingError)) throw e;
    throw new ThrownBundlerErrorError(lolErr(e.error));
  }
}

function htmlProcessorRun_HTMLScannerFalse(this_: Pinned<HTMLScanner>, input: Bytes): void {
  // Every handler closure and the output sink capture this raw pointer
  // so one `&mut T` can service them all; `this` is not reborrowed
  // until the rewriter holding those closures is gone.
  const thisPtr: Pinned<HTMLScanner> | null = this_;
  const elementContentHandlers = pinned(
    roomy<[Cow<Pinned<Vec<Pinned<Vec<Compound>>>>, Pinned<Vec<Pinned<Vec<Compound>>>>>, Pinned<ElementContentHandlers>]>(SELECTOR_CAP),
  );
  for (const tagInfo of TAG_HANDLERS) {
    const onElement = (element: Pinned<Element>): void => {
      if (tagInfo.urlAttribute !== "" && element.hasAttribute(tagInfo.urlAttribute)) {
        const value = element.getAttribute(tagInfo.urlAttribute) ?? "";
        if (value !== "") thisPtr.htmlProcessorHandlerOnTag(element, bytesNear(value), bytesNear(tagInfo.urlAttribute), tagInfo.kind);
      }
    };
    elementContentHandlers.push(elementEntry(tagInfo.selector, onElement));
  }
  // lol_html only buffers the unparsed tail of each write, so the default preallocation is enough.
  const settings = new Settings(elementContentHandlers, new Vec<Pinned<DocumentContentHandlers>>());
  // lol-html signals end-of-document with one zero-length chunk; the
  // C-API sink routed that to a no-op `done()`, never to `onWriteHtml`.
  const outputSink: OutputSink = {
    kind: OutputSinkKind.Callback,
    value: (chunk: Bytes): void => {
      if (chunk.length !== 0) return;
    },
  };
  // The rewriter — the sole holder of `thisPtr`-derived aliases — is
  // consumed (or dropped on a failed `write`) inside this closure, so
  // reasserting the original `&mut T` borrow afterward is sound.
  let res: true | ThrownRewritingError;
  try {
    const rewriter = pinned(HtmlRewriter.new(settings, outputSink));
    rewriter.write(input);
    rewriter.end();
    res = true;
  } catch (e) {
    if (!(e instanceof ThrownRewritingError)) throw e;
    res = e;
  }
  if (res instanceof ThrownRewritingError) {
    const err = res.error;
    this_.onHtmlParseErrorBytes(bytesNear(formatted(f => rewritingErrorFmt(err, f))));
  }
  try {
    if (res instanceof ThrownRewritingError) throw res;
  } catch (e) {
    if (!(e instanceof ThrownRewritingError)) throw e;
    throw new ThrownBundlerErrorError(lolErr(e.error));
  }
}
