declare namespace HTMLRewriterTypes {
  interface HTMLRewriterElementContentHandlers {
    element?(element: Element): void | Promise<void>;
    comments?(comment: Comment): void | Promise<void>;
    text?(text: Text): void | Promise<void>;
  }

  interface HTMLRewriterDocumentContentHandlers {
    doctype?(doctype: Doctype): void | Promise<void>;
    comments?(comment: Comment): void | Promise<void>;
    text?(text: Text): void | Promise<void>;
    end?(end: DocumentEnd): void | Promise<void>;
  }

  interface Text {
    /** The text content */
    readonly text: string;
    /** Whether this chunk is the last piece of text in a text node */
    readonly lastInTextNode: boolean;
    /** Whether this chunk was removed */
    readonly removed: boolean;
    /** Insert content before this chunk */
    before(content: Content, options?: ContentOptions): Text;
    /** Insert content after this chunk */
    after(content: Content, options?: ContentOptions): Text;
    /** Replace this chunk with new content */
    replace(content: Content, options?: ContentOptions): Text;
    /** Remove this chunk */
    remove(): Text;
  }

  interface Doctype {
    /** The doctype name (e.g. "html" for <!DOCTYPE html>) */
    readonly name: string | null;
    /** The doctype public identifier */
    readonly publicId: string | null;
    /** The doctype system identifier */
    readonly systemId: string | null;
    /** Whether this doctype was removed */
    readonly removed: boolean;
    /** Remove this doctype */
    remove(): Doctype;
  }

  interface DocumentEnd {
    /** Append content at the end of the document */
    append(content: Content, options?: ContentOptions): DocumentEnd;
  }

  interface ContentOptions {
    /** Whether to parse the content as HTML */
    html?: boolean;
  }

  type Content = string;

  interface Comment {
    /** The comment text */
    text: string;
    /** Whether this comment was removed */
    readonly removed: boolean;
    /** Insert content before this comment */
    before(content: Content, options?: ContentOptions): Comment;
    /** Insert content after this comment */
    after(content: Content, options?: ContentOptions): Comment;
    /** Replace this comment with new content */
    replace(content: Content, options?: ContentOptions): Comment;
    /** Remove this comment */
    remove(): Comment;
  }

  interface Element {
    /**
     * The tag name in lowercase (e.g. "div", "span").
     *
     * An assignment renames the start tag and the end tag. Bun does not read
     * the contents again, so give the element a name whose contents an HTML
     * parser reads the same way. If you rename a `<script>`, `<style>`,
     * `<textarea>`, `<title>` or another element whose contents are text
     * to a name such as `div`, a browser reads the tags in that text as
     * markup. {@link removeAndKeepContent} lists these elements. If you
     * rename a `<div>` to `textarea`, a browser reads its child elements
     * as text.
     */
    tagName: string;
    /** Iterator for the element's attributes */
    readonly attributes: IterableIterator<[string, string]>;
    /** Whether this element was removed */
    readonly removed: boolean;
    /** Whether the element is explicitly self-closing, e.g. <foo /> */
    readonly selfClosing: boolean;
    /**
     * Whether the element can have inner content. `true` unless
     * - the element is an [HTML void element](https://html.spec.whatwg.org/multipage/syntax.html#void-elements)
     * - or it's self-closing in a foreign context (e.g. in SVG, MathML).
     */
    readonly canHaveContent: boolean;
    /** The element's namespace URI */
    readonly namespaceURI: string;
    /** Get an attribute value by name */
    getAttribute(name: string): string | null;
    /** Check if an attribute exists */
    hasAttribute(name: string): boolean;
    /** Set an attribute value */
    setAttribute(name: string, value: string): Element;
    /** Remove an attribute */
    removeAttribute(name: string): Element;
    /** Insert content before this element */
    before(content: Content, options?: ContentOptions): Element;
    /** Insert content after this element */
    after(content: Content, options?: ContentOptions): Element;
    /** Insert content at the start of this element */
    prepend(content: Content, options?: ContentOptions): Element;
    /** Insert content at the end of this element */
    append(content: Content, options?: ContentOptions): Element;
    /** Replace this element with new content */
    replace(content: Content, options?: ContentOptions): Element;
    /** Remove this element and its contents */
    remove(): Element;
    /**
     * Remove the start tag and the end tag of this element, and keep its
     * contents. Bun writes the contents as they are.
     *
     * HTMLRewriter reads the contents of these HTML elements as text, not as
     * markup: `<script>`, `<style>`, `<textarea>`, `<title>`, `<noscript>`,
     * `<iframe>`, `<xmp>`, `<noembed>`, `<noframes>` and `<plaintext>`. No
     * `element` handler runs for a tag in that text. After this call the
     * text is no longer inside the element, and a browser reads the tags in
     * it as markup: `<textarea><img src=x onerror=run()></textarea>` becomes
     * `<img src=x onerror=run()>`, and the browser calls `run()`.
     *
     * If your handler calls this method on every element that is not on an
     * allowlist, call {@link remove} on these ten elements in that handler.
     */
    removeAndKeepContent(): Element;
    /** Set the inner content of this element */
    setInnerContent(content: Content, options?: ContentOptions): Element;
    /** Add a handler for the end tag of this element */
    onEndTag(handler: (tag: EndTag) => void | Promise<void>): void;
  }

  interface EndTag {
    /** The tag name in lowercase */
    name: string;
    /** Insert content before this end tag */
    before(content: Content, options?: ContentOptions): EndTag;
    /** Insert content after this end tag */
    after(content: Content, options?: ContentOptions): EndTag;
    /** Remove this end tag */
    remove(): EndTag;
  }
}

/**
 * [HTMLRewriter](https://developers.cloudflare.com/workers/runtime-apis/html-rewriter?bun) is a fast API for transforming HTML.
 *
 * Bun's implementation is native, built on [lol-html](https://github.com/cloudflare/lol-html).
 *
 * Use it to rewrite URLs, add meta tags, remove elements, or add elements to the head.
 *
 * @example
 * ```ts
 * const rewriter = new HTMLRewriter().on('a[href]', {
 *   element(element: Element) {
 *     // Rewrite all the URLs to this youtube video
 *     element.setAttribute('href', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
 *   }
 * });
 * rewriter.transform(await fetch("https://remix.run"));
 * ```
 *
 * @category HTML Manipulation
 */
declare class HTMLRewriter {
  constructor();
  /**
   * Add handlers for elements matching a CSS selector
   * @param selector - A CSS selector (e.g. "div", "a[href]", ".class")
   * @param handlers - Handlers for matching elements, comments, and text nodes
   */
  on(selector: string, handlers: HTMLRewriterTypes.HTMLRewriterElementContentHandlers): HTMLRewriter;

  /**
   * Add handlers for document-level events
   * @param handlers - Handlers for the doctype, comments, text nodes, and the end of the document
   */
  onDocument(handlers: HTMLRewriterTypes.HTMLRewriterDocumentContentHandlers): HTMLRewriter;

  /**
   * Transform HTML content
   *
   * Returns immediately; the rewrite continues in the background. Reading
   * the returned response's body paces it — a streamed input (a file, a
   * `fetch()` response, a `ReadableStream`) is pulled through only as fast
   * as that body is consumed — and an unread body still runs every handler
   * and buffers the output. An error thrown by a content handler (or a
   * Promise it returns that rejects) rejects that body rather than throwing
   * from `transform()`.
   *
   * @param input - The HTML to transform
   * @returns A new {@link Response} with the transformed HTML
   */
  transform(input: Response): Response;
  /**
   * Transform HTML content
   *
   * @param input - The HTML string to transform
   * @returns The transformed HTML as a string
   * @throws {TypeError} If a content handler returns a Promise that needs the
   * event loop to turn (a timer, I/O, a `fetch`). The result has to be produced
   * synchronously, so pass a {@link Response} and await its body instead.
   */
  transform(input: string): string;
  /**
   * Transform HTML content
   *
   * Every {@link Bun.BufferSource} (a TypedArray, DataView, or ArrayBuffer)
   * produces an `ArrayBuffer`, not a `Response`.
   *
   * @param input - The HTML to transform as bytes
   * @returns A new {@link ArrayBuffer} with the transformed HTML
   * @throws {TypeError} If a content handler returns a Promise that needs the
   * event loop to turn. See {@link transform} for `string` inputs.
   */
  transform(input: Bun.BufferSource): ArrayBuffer;
}
