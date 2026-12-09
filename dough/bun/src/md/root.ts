"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import {
  ThrownParserParserError,
  renderToHtml as mdParserRenderToHtml,
  renderWithRenderer as mdParserRenderWithRenderer,
} from "./parser.ts";
import { type Extensions, Flags, type Renderer } from "./types.ts";

export class RenderOptions implements Value {
  constructor(
    readonly tagFilter: boolean,
    readonly headingIds: boolean,
    readonly autolinkHeadings: boolean,
  ) {}
}

export class Options implements Value {
  constructor(
    public tables: boolean,
    public strikethrough: boolean,
    public tasklists: boolean,
    public permissiveAutolinks: boolean,
    public permissiveUrlAutolinks: boolean,
    public permissiveWwwAutolinks: boolean,
    public permissiveEmailAutolinks: boolean,
    public wikiLinks: boolean,
    public latexMath: boolean,
    public collapseWhitespace: boolean,
    public permissiveAtxHeaders: boolean,
    public noIndentedCodeBlocks: boolean,
    public noHtmlBlocks: boolean,
    public noHtmlSpans: boolean,
    /**
     * GFM tag filter: replaces `<` with `&lt;` for disallowed HTML tags
     * (title, textarea, style, xmp, iframe, noembed, noframes, script, plaintext).
     */
    public tagFilter: boolean,
    public headingIds: boolean,
    public autolinkHeadings: boolean,
    /**
     * GFM: `[^label]: ..` is the definition of a footnote. Only for consumers
     * that look at `BLOCK_FOOTNOTE`.
     */
    public footnotes: boolean,
    /** `$$` is a fence, like three backticks. */
    public mathBlocks: boolean,
    /**
     * `:::name` starts a container that `:::` ends. Only for consumers that
     * look at `BLOCK_DIRECTIVE`.
     */
    public directives: boolean,
    /** Strikethrough takes two tildes. */
    public noSingleTilde: boolean,
    /** See `compat.rs`. */
    public micromark: boolean,
    /** See `compat.rs`: what a parser that follows micromark need not do. */
    public micromarkToTheLetter: boolean,
    public mdx: boolean,
  ) {}

  copy(): Options {
    return new Options(
      this.tables,
      this.strikethrough,
      this.tasklists,
      this.permissiveAutolinks,
      this.permissiveUrlAutolinks,
      this.permissiveWwwAutolinks,
      this.permissiveEmailAutolinks,
      this.wikiLinks,
      this.latexMath,
      this.collapseWhitespace,
      this.permissiveAtxHeaders,
      this.noIndentedCodeBlocks,
      this.noHtmlBlocks,
      this.noHtmlSpans,
      this.tagFilter,
      this.headingIds,
      this.autolinkHeadings,
      this.footnotes,
      this.mathBlocks,
      this.directives,
      this.noSingleTilde,
      this.micromark,
      this.micromarkToTheLetter,
      this.mdx,
    );
  }

  static default(): Options {
    "use inline";
    return new Options(
      /* tables */ true,
      /* strikethrough */ true,
      /* tasklists */ true,
      /* permissiveAutolinks */ false,
      /* permissiveUrlAutolinks */ false,
      /* permissiveWwwAutolinks */ false,
      /* permissiveEmailAutolinks */ false,
      /* wikiLinks */ false,
      /* latexMath */ false,
      /* collapseWhitespace */ false,
      /* permissiveAtxHeaders */ false,
      /* noIndentedCodeBlocks */ false,
      /* noHtmlBlocks */ false,
      /* noHtmlSpans */ false,
      /* tagFilter */ false,
      /* headingIds */ false,
      /* autolinkHeadings */ false,
      /* footnotes */ false,
      /* mathBlocks */ false,
      /* directives */ false,
      /* noSingleTilde */ false,
      /* micromark */ false,
      /* micromarkToTheLetter */ false,
      /* mdx */ false,
    );
  }

  toFlags(this: Pinned<Options>): Pinned<Flags> {
    return new Flags(
      this.collapseWhitespace,
      this.permissiveAtxHeaders,
      this.permissiveUrlAutolinks || this.permissiveAutolinks,
      this.permissiveWwwAutolinks || this.permissiveAutolinks,
      this.permissiveEmailAutolinks || this.permissiveAutolinks,
      this.noIndentedCodeBlocks,
      this.noHtmlBlocks,
      this.noHtmlSpans,
      this.tables,
      this.strikethrough,
      this.tasklists,
      this.latexMath,
      this.wikiLinks,
      this.footnotes,
      this.mathBlocks,
      this.directives,
      this.noSingleTilde,
      this.micromark,
      this.micromarkToTheLetter,
      this.mdx,
    );
  }

  toRenderOptions(this: Pinned<Options>): RenderOptions {
    return new RenderOptions(this.tagFilter, this.headingIds, this.autolinkHeadings);
  }
}

export const OPTIONS_TERMINAL: Pinned<Options> = new Options(
  /* tables */ true,
  /* strikethrough */ true,
  /* tasklists */ true,
  /* permissiveAutolinks */ false,
  /* permissiveUrlAutolinks */ true,
  /* permissiveWwwAutolinks */ true,
  /* permissiveEmailAutolinks */ true,
  /* wikiLinks */ true,
  /* latexMath */ true,
  /* collapseWhitespace */ false,
  /* permissiveAtxHeaders */ false,
  /* noIndentedCodeBlocks */ false,
  /* noHtmlBlocks */ false,
  /* noHtmlSpans */ false,
  /* tagFilter */ false,
  /* headingIds */ false,
  /* autolinkHeadings */ false,
  /* footnotes */ false,
  /* mathBlocks */ false,
  /* directives */ false,
  /* noSingleTilde */ false,
  /* micromark */ false,
  /* micromarkToTheLetter */ false,
  /* mdx */ false,
);

export function renderToHtml(text: Bytes): Bytes | ThrownParserParserError {
  const result = renderToHtmlWithOptions(text, Options.default());
  if (result instanceof ThrownParserParserError) return result;
  return result;
}

export function renderToHtmlWithOptions(text: Bytes, options: Pinned<Options>): Bytes | ThrownParserParserError {
  "use inline";
  const result = mdParserRenderToHtml(text, options.toFlags(), options.toRenderOptions());
  if (result instanceof ThrownParserParserError) return result;
  return result;
}

/** Parse and render using a custom renderer implementation. */
export function renderWithRenderer(text: Bytes, options: Pinned<Options>, renderer: Pinned<Renderer>): true | ThrownParserParserError {
  "use inline";
  return mdParserRenderWithRenderer(text, options.toFlags(), options.toRenderOptions(), renderer, null);
}

/** The same with syntax of the consumer's own. */
export function renderWithExtensions(
  text: Bytes,
  options: Pinned<Options>,
  renderer: Pinned<Renderer>,
  extensions: Extensions,
): true | ThrownParserParserError {
  "use inline";
  return mdParserRenderWithRenderer(text, options.toFlags(), options.toRenderOptions(), renderer, extensions);
}
