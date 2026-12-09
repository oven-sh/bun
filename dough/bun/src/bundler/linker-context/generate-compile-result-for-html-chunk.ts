"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { failureOf, unfailing, unreachable } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { int, latin1, letters } from "dough";
import { indexIsInvalid, indexIsValid } from "../../ast/base.ts";
import { FLAGS_IS_EXTERNAL_WITHOUT_SIDE_EFFECTS, type ImportRecord } from "../../ast/import-record.ts";
import { ImportKind } from "../../ast/index.ts";
import { Loader, loaderIsCss, loaderIsJavascriptLike } from "../../ast/loader.ts";
import { handleOom_VecU32AllocError } from "../../bun-core/global.ts";
import { indexOf } from "../../bun-core/string/immutable.ts";
import { type CompileResult, CompileResultKind } from "../bundle-v2.ts";
import { multiArrayListItemsImportRecords, multiArrayListItemsUrlForCss } from "../bundled-ast.ts";
import { Chunk } from "../chunk.ts";
import { ThrownBundlerErrorError } from "../error.ts";
import { multiArrayListItemsLoader, multiArrayListItemsSource, multiArrayListItemsUniqueKeyForAdditionalFile } from "../graph.ts";
import { htmlProcessorRun } from "../htmlscanner.ts";
import type { LinkerContext } from "../linker-context.ts";
import { compileModeIsStandaloneHtml } from "../options.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import type { Element } from "../../model/lol-html/rewritable-units/element.ts";
import { ContentType } from "../../model/lol-html/rewritable-units/mutations.ts";
import { ThrownAttributeNameError } from "../../model/lol-html/rewritable-units/tokens/attributes.ts";
import type { EndTag } from "../../model/lol-html/rewritable-units/tokens/end-tag.ts";

export class HTMLLoader {
  constructor(
    readonly linker: LinkerContext,
    readonly importRecords: Lasting<Pinned<ImportRecord>[]>,
    public currentImportRecordIndex: u32,
    /** This task's HTML chunk, an element of `chunks`. */
    readonly chunk: Pinned<Chunk>,
    readonly chunks: Lasting<Pinned<Chunk>[]>,
    readonly compileToStandaloneHtml: boolean,
    readonly output: Inline<Pinned<Buf>>,
    readonly endTagIndices: Inline<Pinned<EndTagIndices>>,
    public addedHeadTags: boolean,
    public addedBodyScript: boolean,
  ) {}

  onWriteHtml(bytes: Bytes): void {
    this.output.add(bytes);
  }

  onHtmlParseError(err: Bytes): void {
    unreachable();
  }

  onTag(element: Pinned<Element>, path: Bytes, urlAttribute: Bytes, kind: ImportKind): void {
    if (this.currentImportRecordIndex >= this.importRecords.length) unreachable();
    const importRecord = this.importRecords[this.currentImportRecordIndex];
    this.currentImportRecordIndex = (this.currentImportRecordIndex + 1) >>> 0;
    const parseGraph = this.linker.bundle.graph;
    const uniqueKeyForAdditionalFiles = indexIsValid(importRecord.sourceIndex)
      ? multiArrayListItemsUniqueKeyForAdditionalFile(parseGraph.inputFiles)[importRecord.sourceIndex]
      : NOTHING;
    const loader = indexIsValid(importRecord.sourceIndex)
      ? multiArrayListItemsLoader(parseGraph.inputFiles)[importRecord.sourceIndex]
      : Loader.File;
    if ((importRecord.flags & FLAGS_IS_EXTERNAL_WITHOUT_SIDE_EFFECTS) !== 0) return;
    if (this.linker.devServer !== null) {
      if (uniqueKeyForAdditionalFiles.length !== 0) setAttribute(element, urlAttribute, uniqueKeyForAdditionalFiles);
      else if (importRecord.path.isDisabled || loaderIsJavascriptLike(loader) || loaderIsCss(loader)) element.remove();
      else setAttribute(element, urlAttribute, importRecord.path.pretty);
      return;
    }
    if (indexIsInvalid(importRecord.sourceIndex)) return;
    if (loaderIsJavascriptLike(loader) || loaderIsCss(loader)) {
      // Remove the original non-external tags
      element.remove();
      return;
    }
    if (this.compileToStandaloneHtml && indexIsValid(importRecord.sourceIndex)) {
      // In standalone HTML mode, inline assets as data: URIs
      const urlForCss = multiArrayListItemsUrlForCss(parseGraph.ast)[importRecord.sourceIndex];
      if (urlForCss.length !== 0) {
        setAttribute(element, urlAttribute, urlForCss);
        return;
      }
    }
    if (uniqueKeyForAdditionalFiles.length !== 0) {
      // Replace the external href/src with the unique key so that we later will rewrite it to the final URL or pathname
      setAttribute(element, urlAttribute, uniqueKeyForAdditionalFiles);
    }
  }

  onHeadTag(element: Pinned<Element>): boolean {
    "use inline";
    return this.registerEndTagHandler(element, htmlLoaderEndHeadTagHandler);
  }

  onHtmlTag(element: Pinned<Element>): boolean {
    return this.registerEndTagHandler(element, htmlLoaderEndHtmlTagHandler);
  }

  onBodyTag(element: Pinned<Element>): boolean {
    "use inline";
    return this.registerEndTagHandler(element, htmlLoaderEndBodyTagHandler);
  }

  /**
   * Arranges for `handler(self, endTag)` to run when `element`'s end tag
   * is reached. Returns `true` (stop the rewriter) if `element` cannot
   * have an end tag.
   */
  registerEndTagHandler(element: Pinned<Element>, handler: (a: unknown, b: Pinned<EndTag>) => void): boolean {
    const handlers: Pinned<Vec<(a: Pinned<EndTag>) => void>> | null = element.endTagHandlers();
    if (handlers === null) return true;
    // `self` points at the `HTMLLoader` that `HTMLProcessor::run` holds
    // for the whole rewriting pass, so the erased pointer is still live
    // when lol-html invokes `handler` at the end tag.
    handlers.push(end => {
      handler(this, end);
    });
    return false;
  }

  /** This is called for head, body, and html; whichever ends up coming first. */
  addHeadTags(endTag: Pinned<EndTag>): void {
    if (this.addedHeadTags) return;
    this.addedHeadTags = true;
    const tags = pinned(this.getHeadTags());
    for (const tag of tags.all()) endTag.before(tag, ContentType.Html);
  }

  /** Insert inline script before </body> so DOM elements are available. */
  addBodyTags(endTag: Pinned<EndTag>): void {
    if (this.addedBodyScript) return;
    this.addedBodyScript = true;
    const script = this.standaloneBodyScript();
    if (script !== null) endTag.before(script, ContentType.Html);
  }

  /**
   * The inline `<script type="module">…</script>` holding this HTML
   * chunk's JavaScript chunk, if it has one.
   */
  standaloneBodyScript(): string | null {
    const jsChunk = this.chunk.getJsChunkForHtml(this.chunks);
    if (jsChunk === null) return null;
    return `<script type="module">${asUtf8(jsChunk.uniqueKey)}</script>`;
  }

  getHeadTags(): Vec<string> {
    const array = pinned(roomy<string>(2));
    if (this.compileToStandaloneHtml) {
      // In standalone HTML mode, only put CSS in <head>; JS goes before </body>
      const cssChunk = this.chunk.getCssChunkForHtml(this.chunks);
      if (cssChunk !== null) {
        array.push(`<style>${asUtf8(cssChunk.uniqueKey)}</style>`);
      }
    } else {
      // Put CSS before JS to reduce chances of flash of unstyled content
      const cssChunk = this.chunk.getCssChunkForHtml(this.chunks);
      if (cssChunk !== null) {
        array.push(`<link rel="stylesheet" crossorigin href="${asUtf8(cssChunk.uniqueKey)}">`);
      }
      const jsChunkIndex = this.chunk.getJsChunkIndexForHtml(this.chunks);
      if (jsChunkIndex !== null) {
        // type="module" scripts do not block rendering, so it is okay to put them in head
        array.push(`<script type="module" crossorigin src="${asUtf8(this.chunks[jsChunkIndex].uniqueKey)}"></script>`);
        if (this.linker.modulePreload()) {
          const closure = pinned(handleOom_VecU32AllocError(Chunk.reachableChunks(this.chunks, jsChunkIndex >>> 0, [ImportKind.Stmt])));
          for (let i = 1; i < closure.length; i++) {
            const other = closure.room[i];
            array.push(`<link rel="modulepreload" crossorigin href="${asUtf8(this.chunks[other].uniqueKey)}">`);
          }
        }
      }
    }
    return array.moved();
  }
}

class EndTagIndices implements Value {
  constructor(
    public head: u32 | null,
    public body: u32 | null,
    public html: u32 | null,
  ) {}
}

/**
 * `Element.setAttribute` takes `&str`, so non-UTF-8 `name`/`value` bytes
 * fail the same way an invalid attribute name does.
 */
function setAttribute(element: Pinned<Element>, name: Bytes, value: Bytes): void {
  let ok: boolean;
  if (isUtf8(name) && isUtf8(value)) {
    const name2 = latin1(name);
    const value2 = latin1(value);
    ok = !(failureOf(() => element.setAttribute(name2, value2), ThrownAttributeNameError) instanceof ThrownAttributeNameError);
  } else {
    ok = false;
  }
  if (!ok) unreachable();
}

function htmlLoaderEndHeadTagHandler(opaqueThis: unknown, end: Pinned<EndTag>): void {
  "use inline";
  const this_ = (opaqueThis as HTMLLoader | null)!;
  if (this_.linker.devServer === null) this_.addHeadTags(end);
  else this_.endTagIndices.head = this_.output.length;
}

function htmlLoaderEndBodyTagHandler(opaqueThis: unknown, end: Pinned<EndTag>): void {
  "use inline";
  const this_ = (opaqueThis as HTMLLoader | null)!;
  if (this_.linker.devServer === null) {
    if (this_.compileToStandaloneHtml) {
      // In standalone mode, insert JS before </body> so DOM is available
      this_.addBodyTags(end);
    } else {
      this_.addHeadTags(end);
    }
  } else {
    this_.endTagIndices.body = this_.output.length;
  }
}

function htmlLoaderEndHtmlTagHandler(opaqueThis: unknown, end: Pinned<EndTag>): void {
  const this_ = (opaqueThis as HTMLLoader | null)!;
  if (this_.linker.devServer === null) {
    if (this_.compileToStandaloneHtml) {
      // Fallback: if no </body> was found, insert both CSS and JS before </html>
      this_.addHeadTags(end);
      this_.addBodyTags(end);
    } else {
      this_.addHeadTags(end);
    }
  } else {
    this_.endTagIndices.html = this_.output.length;
  }
}

/**
 * Rewrite the HTML with the following transforms:
 * 1. Remove all <script> and <link> tags which were not marked as
 *    external. This is defined by the source_index on the ImportRecord,
 *    when it's not Index.invalid then we update it accordingly. This will
 *    need to be a reference to the chunk or asset.
 * 2. For all other non-external URLs, update the "src" or "href"
 *    attribute to point to the asset's unique key. Later, when joining
 *    chunks, we will rewrite these to their final URL or pathname,
 *    including the public_path.
 * 3. If a JavaScript chunk exists, add a <script type="module" crossorigin> tag that contains
 *    the JavaScript for the entry point which uses the "src" attribute
 *    to point to the JavaScript chunk's unique key.
 * 4. If a CSS chunk exists, add a <link rel="stylesheet" href="..." crossorigin> tag that contains
 *    the CSS for the entry point which uses the "href" attribute to point to the
 *    CSS chunk's unique key.
 * 5. For each imported module or chunk within the JavaScript code, add
 *    a <link rel="modulepreload" href="..." crossorigin> tag that
 *    points to the module or chunk's unique key so that we tell the
 *    browser to preload the user's code.
 */
export function generateCompileResultForHtmlChunk(c: LinkerContext, chunk: Pinned<Chunk>, chunks: Lasting<Pinned<Chunk>[]>): CompileResult {
  const parseGraph = c.bundle.graph;
  const sources = multiArrayListItemsSource(parseGraph.inputFiles);
  const importRecords = multiArrayListItemsImportRecords(c.graph.ast);
  const sourceIndex = int(chunk.entryPoint & 0xffffffffn);
  // HTML bundles for the dev server must outlive the bundle task (see
  // `DevServer.RouteBundle.HTML.bundledHtmlText`). The output is built in a
  // plain `Vec<u8>` and returned as an owned `Box<[u8]>` inside
  // `CompileResult.Html`, so it lives as long as whoever holds the
  // `CompileResult` — no arena-lifetime distinction needed.
  const compileToStandaloneHtml = compileModeIsStandaloneHtml(c.options.compileMode);
  const hasDevServer = c.devServer !== null;
  const contents = cowDeref_U8s(sources[sourceIndex].contents);
  const records = importRecords[sourceIndex].all();
  const htmlLoader = new HTMLLoader(
    /* linker */ c,
    records,
    /* currentImportRecordIndex */ 0,
    chunk,
    chunks,
    compileToStandaloneHtml,
    /* output */ new Buf(),
    new EndTagIndices(null, null, null),
    /* addedHeadTags */ false,
    /* addedBodyScript */ false,
  );
  unfailing(() => htmlProcessorRun(htmlLoader, contents), ThrownBundlerErrorError);
  // There are some cases where invalid HTML will make it so </head> is
  // never emitted, even if the literal text DOES appear. These cases are
  // along the lines of having a self-closing tag for a non-self closing
  // element. In this case, head_end_tag_index will be 0, and a simple
  // search through the page is done to find the "</head>"
  // See https://github.com/oven-sh/bun/issues/17554
  let scriptInjectionOffset: u32;
  if (hasDevServer) {
    const head = htmlLoader.endTagIndices.head;
    if (head !== null) {
      scriptInjectionOffset = head;
    } else {
      const head = indexOf(htmlLoader.output.bytes(), letters("</head>"));
      if (head !== null) {
        scriptInjectionOffset = head;
      } else {
        const body = htmlLoader.endTagIndices.body;
        if (body !== null) {
          scriptInjectionOffset = body;
        } else {
          const html = htmlLoader.endTagIndices.html;
          if (html !== null) {
            scriptInjectionOffset = html;
          } else {
            // inject at end of file.
            scriptInjectionOffset = htmlLoader.output.length;
          }
        }
      }
    }
  } else {
    if (!htmlLoader.addedHeadTags || !htmlLoader.addedBodyScript) {
      // Cold path: the document is missing all of the head, body, and html elements.
      if (!htmlLoader.addedHeadTags) {
        const tags = pinned(htmlLoader.getHeadTags());
        for (const tag of tags.all()) htmlLoader.output.addText(tag);
        htmlLoader.addedHeadTags = true;
      }
      if (!htmlLoader.addedBodyScript) {
        if (htmlLoader.compileToStandaloneHtml) {
          const script = htmlLoader.standaloneBodyScript();
          if (script !== null) htmlLoader.output.addText(script);
        }
        htmlLoader.addedBodyScript = true;
      }
    }
    // value is ignored
    scriptInjectionOffset = 0;
  }
  return { kind: CompileResultKind.Html, sourceIndex, code: htmlLoader.output.bytes(), scriptInjectionOffset };
}
