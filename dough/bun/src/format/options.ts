"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, cut, isAsciiDigit, isText, kept, startsWithText } from "../../rust/bytes.ts";
import { numberFract, numberIsFinite, u32OfFloat } from "../../rust/formatting.ts";
import { saturatingAddU32, saturatingMulU32 } from "../../rust/integers.ts";
import { Vec, pinned, roomy } from "../../rust/vec.ts";
import { ch, letters, rawEquals } from "dough";
import { jsStringToNumber } from "../bun-core/fmt.ts";
import { indexOfCharUsize, split } from "../bun-core/string/immutable.ts";
import { ThrownInvalidOption } from "../common/records.ts";
import { ifGroupBreaks, token } from "./ir/builders.ts";
import type { IrFormatterFormatter } from "./ir/formatter.ts";
import type { SortImports } from "./js/sort-imports/index.ts";
import { SortPackageJson } from "./json/sort-package-json.ts";
import type { Tailwind } from "./tailwind.ts";
import type { File } from "../lint/runner.ts";

export class FormatOptions implements Value {
  constructor(
    public indentStyle: IndentStyle,
    public indentWidth: IndentWidth,
    public lineEnding: LineEnding,
    public lineWidth: LineWidth,
    public quoteStyle: QuoteStyle,
    public jsxQuoteStyle: QuoteStyle,
    public quoteProperties: QuoteProperties,
    public trailingCommas: TrailingCommas,
    public semicolons: Semicolons,
    public arrowParentheses: ArrowParentheses,
    public bracketSpacing: boolean,
    public bracketSameLine: boolean,
    public attributePosition: AttributePosition,
    public expand: Expand,
    public experimentalOperatorPosition: OperatorPosition,
    public experimentalTernaries: boolean,
    public embeddedLanguageFormatting: EmbeddedLanguageFormatting,
    /** For YAML and Markdown. */
    public proseWrap: ProseWrap,
    /** For HTML and similar languages. */
    public htmlWhitespaceSensitivity: HtmlWhitespaceSensitivity,
    public vueIndentScriptAndStyle: boolean,
    /** For Svelte. */
    public svelte: SvelteOptions,
    /** The file name, if it isn't the one the file was parsed under: text from stdin. */
    public filepath: Bytes | null,
    /** Prettier's `parser`, if it isn't inferred from the file name: `json5`, `babel`, .. */
    public parser: Bytes | null,
    /** Only the text between the two is formatted. As in Prettier, they count UTF-16 code units. */
    public rangeStart: u32 | null,
    public rangeEnd: u32 | null,
    /** The cursor's position, in UTF-16 code units. Its new position is part of the result. */
    public cursorOffset: u32 | null,
    /** Puts `@format` in a comment at the top of the file. */
    public insertPragma: boolean,
    /** Only format a file with `@format` or `@prettier` in a comment at its top. */
    public requirePragma: boolean,
    /** Don't format a file with `@noformat` or `@noprettier` in a comment at its top. */
    public checkIgnorePragma: boolean,
    /**
     * The text is code in Markdown: Prettier's `parentParser`. A statement that's only JSX gets no semicolon. A line
     * break that's part of a text (in a template, in a comment) is written as `\r\n` to tell it apart from the others,
     * because Markdown indents what follows it differently.
     */
    readonly isInMarkdown: boolean,
    /**
     * The text is `<$>`, JSX from MDX, and `</$>`: Prettier's `rootMarker: "mdx"`. Only the part between the two is
     * printed.
     */
    readonly isMdxJsx: boolean,
    /**
     * The text is `import` and `export` declarations in MDX. Anything else in it is an error: Prettier's
     * `validateImportExport`.
     */
    readonly isMdxEsSyntax: boolean,
    /** Format HTML in JavaScript templates and in Markdown code blocks. */
    public embeddedHtml: boolean,
    /** How many JavaScript templates that are printed as HTML the text is nested in. */
    readonly htmlTemplateDepth: u32,
    /** The text is in a file whose name ends with `.html` or `.htm`, where the HTML5 doctype is printed in lowercase. */
    readonly isInHtmlFile: boolean,
    /** Formats the JavaScript and TypeScript in Markdown code blocks. Without it they're left as is. */
    public formatJavascript: ((a: Bytes, b: Bytes, c: Pinned<FormatOptions>, d: Pinned<Buf>) => boolean) | null,
    /** Parses the JavaScript and TypeScript in HTML. Without it they're left as is. */
    public parseJavascript: ((a: Code, b: (a: File) => void) => void) | null,
    /** Parses the expressions in a Svelte component. Without it there's no way to find where they end. */
    public parseParts: ((a: Bytes, b: (a: (a: Part, b: (a: File, b: u32) => void) => true | ThrownPartError) => void) => void) | null,
    /** The code's context, if it's in HTML. */
    readonly inHtml: InHtml,
    /** Which tool's output to match where the two differ. */
    public flavor: Flavor,
    /** How to sort a `package.json`'s keys, if at all: oxfmt's `sortPackageJson`, or `prettier-plugin-packagejson`. */
    public sortPackageJson: SortPackageJson | null,
    /** How to sort imports, if at all. */
    public sortImports: Pinned<SortImports> | null,
    /** oxfmt's `jsdoc`: how to format JSDoc comments, if at all. */
    public jsdoc: JsdocOptions | null,
    /** oxfmt's `sortTailwindcss`: how to sort Tailwind CSS classes, if at all. */
    public tailwind: Pinned<Tailwind> | null,
    /** Format TOML even in Prettier's flavor. Only the caller that detects file types reads this. */
    public toml: boolean,
    /** For tests: what to output instead of the formatted text. */
    readonly debugComments: DebugComments,
    /** The text is from `Scratch.reduced`. */
    readonly isReduced: boolean,
  ) {}

  moved(): FormatOptions {
    return new FormatOptions(
      this.indentStyle,
      this.indentWidth,
      this.lineEnding,
      this.lineWidth,
      this.quoteStyle,
      this.jsxQuoteStyle,
      this.quoteProperties,
      this.trailingCommas,
      this.semicolons,
      this.arrowParentheses,
      this.bracketSpacing,
      this.bracketSameLine,
      this.attributePosition,
      this.expand,
      this.experimentalOperatorPosition,
      this.experimentalTernaries,
      this.embeddedLanguageFormatting,
      this.proseWrap,
      this.htmlWhitespaceSensitivity,
      this.vueIndentScriptAndStyle,
      this.svelte,
      this.filepath,
      this.parser,
      this.rangeStart,
      this.rangeEnd,
      this.cursorOffset,
      this.insertPragma,
      this.requirePragma,
      this.checkIgnorePragma,
      this.isInMarkdown,
      this.isMdxJsx,
      this.isMdxEsSyntax,
      this.embeddedHtml,
      this.htmlTemplateDepth,
      this.isInHtmlFile,
      this.formatJavascript,
      this.parseJavascript,
      this.parseParts,
      this.inHtml,
      this.flavor,
      this.sortPackageJson,
      this.sortImports,
      this.jsdoc,
      this.tailwind,
      this.toml,
      this.debugComments,
      this.isReduced,
    );
  }

  clone(this: Pinned<FormatOptions>): FormatOptions {
    const filepath = this.filepath;
    const parser = this.parser;
    return new FormatOptions(
      this.indentStyle,
      this.indentWidth,
      this.lineEnding,
      this.lineWidth,
      this.quoteStyle,
      this.jsxQuoteStyle,
      this.quoteProperties,
      this.trailingCommas,
      this.semicolons,
      this.arrowParentheses,
      this.bracketSpacing,
      this.bracketSameLine,
      this.attributePosition,
      this.expand,
      this.experimentalOperatorPosition,
      this.experimentalTernaries,
      this.embeddedLanguageFormatting,
      this.proseWrap,
      this.htmlWhitespaceSensitivity,
      this.vueIndentScriptAndStyle,
      this.svelte,
      filepath !== null ? kept(filepath) : null,
      parser !== null ? kept(parser) : null,
      this.rangeStart,
      this.rangeEnd,
      this.cursorOffset,
      this.insertPragma,
      this.requirePragma,
      this.checkIgnorePragma,
      this.isInMarkdown,
      this.isMdxJsx,
      this.isMdxEsSyntax,
      this.embeddedHtml,
      this.htmlTemplateDepth,
      this.isInHtmlFile,
      this.formatJavascript,
      this.parseJavascript,
      this.parseParts,
      this.inHtml,
      this.flavor,
      this.sortPackageJson,
      this.sortImports,
      this.jsdoc,
      this.tailwind,
      this.toml,
      this.debugComments,
      this.isReduced,
    );
  }

  static default(): FormatOptions {
    "use inline";
    return new FormatOptions(
      IndentStyle.Space,
      indentWidthDefault(),
      LineEnding.Lf,
      lineWidthDefault(),
      QuoteStyle.Double,
      QuoteStyle.Double,
      QuoteProperties.AsNeeded,
      TrailingCommas.All,
      Semicolons.Always,
      ArrowParentheses.Always,
      bracketSpacingDefault(),
      /* bracketSameLine */ false,
      AttributePosition.Auto,
      Expand.Auto,
      OperatorPosition.End,
      /* experimentalTernaries */ false,
      EmbeddedLanguageFormatting.Auto,
      ProseWrap.Preserve,
      HtmlWhitespaceSensitivity.Css,
      /* vueIndentScriptAndStyle */ false,
      SvelteOptions.default(),
      /* filepath */ null,
      /* parser */ null,
      /* rangeStart */ null,
      /* rangeEnd */ null,
      /* cursorOffset */ null,
      /* insertPragma */ false,
      /* requirePragma */ false,
      /* checkIgnorePragma */ false,
      /* isInMarkdown */ false,
      /* isMdxJsx */ false,
      /* isMdxEsSyntax */ false,
      /* embeddedHtml */ false,
      /* htmlTemplateDepth */ 0,
      /* isInHtmlFile */ false,
      /* formatJavascript */ null,
      /* parseJavascript */ null,
      /* parseParts */ null,
      InHtml.default(),
      Flavor.Prettier,
      /* sortPackageJson */ null,
      /* sortImports */ null,
      /* jsdoc */ null,
      /* tailwind */ null,
      /* toml */ false,
      DebugComments.Off,
      /* isReduced */ false,
    );
  }

  /** Sets the option that Prettier calls `name`. `value` is raw JSON, except that a string has no quotes. */
  set(this: Pinned<FormatOptions>, name: Bytes, value: Bytes): true | ThrownInvalidOption {
    const number = (max: u32): u32 | ThrownInvalidOption => {
      let n: u32 = 0;
      for (const digit of value) {
        if (!isAsciiDigit(digit)) return new ThrownInvalidOption(true);
        n = saturatingAddU32(saturatingMulU32(n, 10), (digit - ch("0")) & 255);
      }
      if (value.length === 0 || n > max) return new ThrownInvalidOption(true);
      return n;
    };
    if (isText(name, "printWidth")) {
      // The cast clamps a negative width to 0 and a huge one to the maximum.
      // Prettier fails when it repeats a space a negative number of times.
      const it = jsStringToNumber(value);
      if (!rawEquals(it, it) || (numberIsFinite(+it) && numberFract(+it) !== 0)) return new ThrownInvalidOption(true);
      this.lineWidth = u32OfFloat(it);
    } else if (isText(name, "tabWidth")) {
      const it = jsStringToNumber(value);
      if (!rawEquals(it, it) || (numberIsFinite(+it) && numberFract(+it) !== 0)) return new ThrownInvalidOption(true);
      if (it < 0) return new ThrownInvalidOption(true);
      this.indentWidth = u32OfFloat(it);
    } else if (isText(name, "useTabs")) {
      let holds: boolean;
      if (isText(value, "true")) {
        holds = true;
      } else if (isText(value, "false")) {
        holds = false;
      } else {
        // What Prettier accepts as an integer: `Number(value)` of the command line argument, including `Infinity`.
        return new ThrownInvalidOption(true);
      }
      this.indentStyle = holds ? IndentStyle.Tab : IndentStyle.Space;
    } else if (isText(name, "endOfLine")) {
      let lineEnding: LineEnding;
      if (isText(value, "lf")) lineEnding = LineEnding.Lf;
      else if (isText(value, "crlf")) lineEnding = LineEnding.Crlf;
      else if (isText(value, "cr")) lineEnding = LineEnding.Cr;
      else if (isText(value, "auto")) lineEnding = LineEnding.Auto;
      else return new ThrownInvalidOption(true);
      this.lineEnding = lineEnding;
    } else if (isText(name, "semi")) {
      let holds: boolean;
      if (isText(value, "true")) holds = true;
      else if (isText(value, "false")) holds = false;
      else return new ThrownInvalidOption(true);
      this.semicolons = holds ? Semicolons.Always : Semicolons.AsNeeded;
    } else if (isText(name, "singleQuote")) {
      let holds: boolean;
      if (isText(value, "true")) holds = true;
      else if (isText(value, "false")) holds = false;
      else return new ThrownInvalidOption(true);
      this.quoteStyle = holds ? QuoteStyle.Single : QuoteStyle.Double;
    } else if (isText(name, "jsxSingleQuote")) {
      let holds: boolean;
      if (isText(value, "true")) holds = true;
      else if (isText(value, "false")) holds = false;
      else return new ThrownInvalidOption(true);
      this.jsxQuoteStyle = holds ? QuoteStyle.Single : QuoteStyle.Double;
    } else if (isText(name, "quoteProps")) {
      let quoteProperties: QuoteProperties;
      if (isText(value, "as-needed")) quoteProperties = QuoteProperties.AsNeeded;
      else if (isText(value, "preserve")) quoteProperties = QuoteProperties.Preserve;
      else if (isText(value, "consistent")) quoteProperties = QuoteProperties.Consistent;
      else return new ThrownInvalidOption(true);
      this.quoteProperties = quoteProperties;
    } else if (isText(name, "trailingComma")) {
      let trailingCommas: TrailingCommas;
      if (isText(value, "all")) trailingCommas = TrailingCommas.All;
      else if (isText(value, "es5")) trailingCommas = TrailingCommas.Es5;
      else if (isText(value, "none")) trailingCommas = TrailingCommas.None;
      else return new ThrownInvalidOption(true);
      this.trailingCommas = trailingCommas;
    } else if (isText(name, "bracketSpacing")) {
      // Its name before 2.4. Setting either of the two is enough.
      let holds: boolean;
      if (isText(value, "true")) holds = true;
      else if (isText(value, "false")) holds = false;
      else return new ThrownInvalidOption(true);
      this.bracketSpacing = holds;
    } else if (isText(name, "bracketSameLine")) {
      let holds: boolean;
      if (isText(value, "true")) holds = true;
      else if (isText(value, "false")) holds = false;
      else return new ThrownInvalidOption(true);
      this.bracketSameLine = holds;
    } else if (isText(name, "jsxBracketSameLine")) {
      let holds: boolean;
      if (isText(value, "true")) holds = true;
      else if (isText(value, "false")) holds = false;
      else return new ThrownInvalidOption(true);
      this.bracketSameLine = holds || this.bracketSameLine;
    } else if (isText(name, "arrowParens")) {
      let arrowParentheses: ArrowParentheses;
      if (isText(value, "always")) arrowParentheses = ArrowParentheses.Always;
      else if (isText(value, "avoid")) arrowParentheses = ArrowParentheses.AsNeeded;
      else return new ThrownInvalidOption(true);
      this.arrowParentheses = arrowParentheses;
    } else if (isText(name, "objectWrap")) {
      let expand: Expand;
      if (isText(value, "preserve")) expand = Expand.Auto;
      else if (isText(value, "collapse")) expand = Expand.Never;
      else return new ThrownInvalidOption(true);
      this.expand = expand;
    } else if (isText(name, "singleAttributePerLine")) {
      let holds: boolean;
      if (isText(value, "true")) holds = true;
      else if (isText(value, "false")) holds = false;
      else return new ThrownInvalidOption(true);
      this.attributePosition = holds ? AttributePosition.Multiline : AttributePosition.Auto;
    } else if (isText(name, "experimentalOperatorPosition")) {
      let operatorPosition: OperatorPosition;
      if (isText(value, "start")) operatorPosition = OperatorPosition.Start;
      else if (isText(value, "end")) operatorPosition = OperatorPosition.End;
      else return new ThrownInvalidOption(true);
      this.experimentalOperatorPosition = operatorPosition;
    } else if (isText(name, "experimentalTernaries")) {
      let holds: boolean;
      if (isText(value, "true")) holds = true;
      else if (isText(value, "false")) holds = false;
      else return new ThrownInvalidOption(true);
      this.experimentalTernaries = holds;
    } else if (isText(name, "embeddedLanguageFormatting")) {
      let embeddedLanguageFormatting: EmbeddedLanguageFormatting;
      if (isText(value, "auto")) embeddedLanguageFormatting = EmbeddedLanguageFormatting.Auto;
      else if (isText(value, "off")) embeddedLanguageFormatting = EmbeddedLanguageFormatting.Off;
      else return new ThrownInvalidOption(true);
      this.embeddedLanguageFormatting = embeddedLanguageFormatting;
    } else if (isText(name, "proseWrap")) {
      let proseWrap: ProseWrap;
      if (isText(value, "always")) proseWrap = ProseWrap.Always;
      else if (isText(value, "never")) proseWrap = ProseWrap.Never;
      else if (isText(value, "preserve")) proseWrap = ProseWrap.Preserve;
      else return new ThrownInvalidOption(true);
      this.proseWrap = proseWrap;
    } else if (isText(name, "htmlWhitespaceSensitivity")) {
      let htmlWhitespaceSensitivity: HtmlWhitespaceSensitivity;
      if (isText(value, "css")) htmlWhitespaceSensitivity = HtmlWhitespaceSensitivity.Css;
      else if (isText(value, "strict")) htmlWhitespaceSensitivity = HtmlWhitespaceSensitivity.Strict;
      else if (isText(value, "ignore")) htmlWhitespaceSensitivity = HtmlWhitespaceSensitivity.Ignore;
      else return new ThrownInvalidOption(true);
      this.htmlWhitespaceSensitivity = htmlWhitespaceSensitivity;
    } else if (isText(name, "vueIndentScriptAndStyle")) {
      let holds: boolean;
      if (isText(value, "true")) holds = true;
      else if (isText(value, "false")) holds = false;
      else return new ThrownInvalidOption(true);
      this.vueIndentScriptAndStyle = holds;
    } else if (isText(name, "svelteSortOrder") || isText(name, "svelte.sortOrder")) {
      let sveltePart: [SveltePart, SveltePart, SveltePart, SveltePart] | null;
      if (isText(value, "none")) {
        sveltePart = null;
      } else {
        const order2 = sveltePartOrder(value);
        if (order2 === null) return new ThrownInvalidOption(true);
        sveltePart = order2;
      }
      this.svelte = this.svelte.withSortOrder(sveltePart);
    } else if (isText(name, "svelteAllowShorthand") || isText(name, "svelte.allowShorthand")) {
      let holds: boolean;
      if (isText(value, "true")) holds = true;
      else if (isText(value, "false")) holds = false;
      else return new ThrownInvalidOption(true);
      this.svelte = this.svelte.withAllowsShorthand(holds);
    } else if (isText(name, "svelteIndentScriptAndStyle") || isText(name, "svelte.indentScriptAndStyle")) {
      let holds: boolean;
      if (isText(value, "true")) holds = true;
      else if (isText(value, "false")) holds = false;
      else return new ThrownInvalidOption(true);
      this.svelte = this.svelte.withIndentsScriptAndStyle(holds);
    } else if (isText(name, "filepath")) {
      this.filepath = kept(value);
    } else if (isText(name, "parser")) {
      this.parser = kept(value);
    } else if (isText(name, "rangeStart")) {
      const rangeStart = number(0xffffffff);
      if (rangeStart instanceof ThrownInvalidOption) return rangeStart;
      this.rangeStart = rangeStart;
    } else if (isText(name, "rangeEnd")) {
      // `Infinity` is the default.
      // -1 is the default.
      let e: ThrownInvalidOption;
      const number2 = number(0xffffffff);
      let rangeEnd: u32 | null;
      if (number2 instanceof ThrownInvalidOption) {
        e = number2;
        rangeEnd = null;
      } else {
        rangeEnd = number2;
      }
      this.rangeEnd = rangeEnd;
    } else if (isText(name, "cursorOffset")) {
      const number2 = number(0xffffffff);
      const cursorOffset = number2 instanceof ThrownInvalidOption ? null : number2;
      this.cursorOffset = cursorOffset;
    } else if (isText(name, "insertPragma")) {
      // oxfmt's option: `true`, `false` or `{ "sortScripts": true }`.
      let holds: boolean;
      if (isText(value, "true")) holds = true;
      else if (isText(value, "false")) holds = false;
      else return new ThrownInvalidOption(true);
      this.insertPragma = holds;
    } else if (isText(name, "requirePragma")) {
      let holds: boolean;
      if (isText(value, "true")) holds = true;
      else if (isText(value, "false")) holds = false;
      else return new ThrownInvalidOption(true);
      this.requirePragma = holds;
    } else if (isText(name, "checkIgnorePragma")) {
      let holds: boolean;
      if (isText(value, "true")) holds = true;
      else if (isText(value, "false")) holds = false;
      else return new ThrownInvalidOption(true);
      this.checkIgnorePragma = holds;
    } else if (isText(name, "sortPackageJson")) {
      let holds: boolean;
      if (isText(value, "true")) holds = true;
      else if (isText(value, "false")) holds = false;
      else return new ThrownInvalidOption(true);
      this.sortPackageJson = holds ? SortPackageJson.default() : null;
    } else if (isText(name, "sortPackageJson.sortScripts")) {
      let holds: boolean;
      if (isText(value, "true")) holds = true;
      else if (isText(value, "false")) holds = false;
      else return new ThrownInvalidOption(true);
      if (this.sortPackageJson === null) this.sortPackageJson = SortPackageJson.default();
      this.sortPackageJson = this.sortPackageJson.withSortScripts(holds);
    } else if (isText(name, "jsdoc")) {
      // oxfmt's option: `true`, `false` or an object, whose properties arrive as `jsdoc.<name>`.
      let text = isText(value, "{}");
      if (!text) {
        if (isText(value, "true")) text = true;
        else if (isText(value, "false")) text = false;
        else return new ThrownInvalidOption(true);
      }
      this.jsdoc = text ? JsdocOptions.default() : null;
    } else if (startsWithText(name, "jsdoc.")) {
      if (this.jsdoc === null) this.jsdoc = JsdocOptions.default();
      const x = cut(name, 6);
      if (isText(x, "capitalizeDescriptions")) {
        let holds: boolean;
        if (isText(value, "true")) holds = true;
        else if (isText(value, "false")) holds = false;
        else return new ThrownInvalidOption(true);
        this.jsdoc = this.jsdoc.withCapitalizeDescriptions(holds);
      } else if (isText(x, "commentLineStrategy")) {
        let commentLineStrategy: CommentLineStrategy;
        if (isText(value, "singleLine")) commentLineStrategy = CommentLineStrategy.SingleLine;
        else if (isText(value, "multiline")) commentLineStrategy = CommentLineStrategy.Multiline;
        else if (isText(value, "keep")) commentLineStrategy = CommentLineStrategy.Keep;
        else return new ThrownInvalidOption(true);
        this.jsdoc = this.jsdoc.withCommentLineStrategy(commentLineStrategy);
      } else if (isText(x, "separateTagGroups")) {
        let holds: boolean;
        if (isText(value, "true")) holds = true;
        else if (isText(value, "false")) holds = false;
        else return new ThrownInvalidOption(true);
        this.jsdoc = this.jsdoc.withSeparateTagGroups(holds);
      } else if (isText(x, "separateReturnsFromParam")) {
        let holds: boolean;
        if (isText(value, "true")) holds = true;
        else if (isText(value, "false")) holds = false;
        else return new ThrownInvalidOption(true);
        this.jsdoc = this.jsdoc.withSeparateReturnsFromParam(holds);
      } else if (isText(x, "bracketSpacing")) {
        let holds: boolean;
        if (isText(value, "true")) holds = true;
        else if (isText(value, "false")) holds = false;
        else return new ThrownInvalidOption(true);
        this.jsdoc = this.jsdoc.withBracketSpacing(holds);
      } else if (isText(x, "descriptionWithDot")) {
        let holds: boolean;
        if (isText(value, "true")) holds = true;
        else if (isText(value, "false")) holds = false;
        else return new ThrownInvalidOption(true);
        this.jsdoc = this.jsdoc.withDescriptionWithDot(holds);
      } else if (isText(x, "addDefaultToDescription")) {
        let holds: boolean;
        if (isText(value, "true")) holds = true;
        else if (isText(value, "false")) holds = false;
        else return new ThrownInvalidOption(true);
        this.jsdoc = this.jsdoc.withAddDefaultToDescription(holds);
      } else if (isText(x, "preferCodeFences")) {
        let holds: boolean;
        if (isText(value, "true")) holds = true;
        else if (isText(value, "false")) holds = false;
        else return new ThrownInvalidOption(true);
        this.jsdoc = this.jsdoc.withPreferCodeFences(holds);
      } else if (isText(x, "lineWrappingStyle")) {
        let lineWrappingStyle: LineWrappingStyle;
        if (isText(value, "greedy")) lineWrappingStyle = LineWrappingStyle.Greedy;
        else if (isText(value, "balance")) lineWrappingStyle = LineWrappingStyle.Balance;
        else return new ThrownInvalidOption(true);
        this.jsdoc = this.jsdoc.withLineWrappingStyle(lineWrappingStyle);
      } else if (isText(x, "descriptionTag")) {
        let holds: boolean;
        if (isText(value, "true")) holds = true;
        else if (isText(value, "false")) holds = false;
        else return new ThrownInvalidOption(true);
        this.jsdoc = this.jsdoc.withDescriptionTag(holds);
      } else if (isText(x, "keepUnparsableExampleIndent")) {
        let holds: boolean;
        if (isText(value, "true")) holds = true;
        else if (isText(value, "false")) holds = false;
        else return new ThrownInvalidOption(true);
        this.jsdoc = this.jsdoc.withKeepUnparsableExampleIndent(holds);
      } else {
        return new ThrownInvalidOption(true);
      }
    } else if (isText(name, "flavor")) {
      // Not a Prettier option. The kind of configuration file decides.
      let flavor: Flavor;
      if (isText(value, "prettier")) flavor = Flavor.Prettier;
      else if (isText(value, "oxfmt")) flavor = Flavor.Oxfmt;
      else return new ThrownInvalidOption(true);
      this.flavor = flavor;
    } else {
      return new ThrownInvalidOption(true);
    }
    return true;
  }
}

export const enum DebugComments {
  Off,
  /** Every comment and the node that owns it. */
  Owners,
  /** The comments that no printer printed, which is a bug. */
  Unprinted,
}

/** Code to parse. */
export class Code implements Value {
  constructor(
    /** A file name that tells if it's JavaScript or TypeScript. */
    readonly path: Bytes,
    readonly text: Bytes,
    readonly isScript: boolean,
  ) {}
}

/** The kind of a `Part`. */
export const enum Goal {
  /** An expression, including commas. */
  Expression,
  /** A `let`, `const` or `var`. */
  Declaration,
  Type,
}

/** Code in a text, whose end only a parser can find. More text can follow it, in any language. */
export class Part implements Value {
  constructor(
    readonly goal: Goal,
    /** Its start in the text. */
    readonly from: u32,
    /** The end of the text that the parser sees. */
    readonly until: u32,
    readonly isTypescript: boolean,
  ) {}
}

/** Why a `Part` can't be parsed. */
export class PartError implements Value {
  constructor(
    /** The position of the first error in the text. */
    readonly at: u32,
    readonly isNestedTooDeeply: boolean,
  ) {}
}

/**
 * The context Prettier passes to the formatter for code in HTML: the options whose names start with `__`, and the
 * parsers for less than a whole program.
 */
export class InHtml implements Value {
  constructor(
    readonly root: HtmlRoot,
    /** `__isInHtmlAttribute`: the code is between double quotes. */
    readonly isInAttribute: boolean,
    /** `__isInHtmlInterpolation`: `}}` follows the code. */
    readonly isInInterpolation: boolean,
    /** `__isHtmlInlineEventHandler` */
    readonly isInlineEventHandler: boolean,
    /** `__isHTMLStyleAttribute` */
    readonly isStyleAttribute: boolean,
    /** `singleQuote`, which `quoteStyle` doesn't reflect in an attribute. */
    readonly quoteStyle: QuoteStyle,
    /** `singleQuote: true`, regardless of the options: what `prettier-plugin-svelte` asks for between double quotes. */
    readonly hasSingleQuotes: boolean,
    /** The parser is `babel-ts`: TypeScript in Babel's tree. */
    readonly hasBabelTree: boolean,
  ) {}

  static default(): InHtml {
    "use inline";
    return new InHtml(
      HtmlRoot.None,
      /* isInAttribute */ false,
      /* isInInterpolation */ false,
      /* isInlineEventHandler */ false,
      /* isStyleAttribute */ false,
      QuoteStyle.Double,
      /* hasSingleQuotes */ false,
      /* hasBabelTree */ false,
    );
  }
}

/** The kind of code. */
export const enum HtmlRoot {
  /** It isn't in HTML. */
  None,
  /** `babel`, `typescript`, `css`, .. */
  Program,
  /** `__js_expression`, `__ts_expression` */
  JsExpression,
  /** `__vue_expression`, `__vue_ts_expression`: `a | b` is a filter. */
  VueExpression,
  /** `__vue_event_binding`, `__vue_ts_event_binding` */
  VueEventBinding,
  /** `__ng_action` */
  NgAction,
  /** `__ng_binding` */
  NgBinding,
  /** `__ng_directive` */
  NgDirective,
  /** `__ng_interpolation` */
  NgInterpolation,
  /** `svelteExpressionParser`, `svelteTSExpressionParser`: the root is a `File` whose `program` is an expression, or a function. */
  SvelteExpression,
  /** `svelteStatementParser`, `svelteTSStatementParser`: the same with a statement, which loses its `;`. */
  SvelteStatement,
}

/** Prettier's `NGRoot`: the code is an Angular expression, where `a | b(c)` represents the pipe `a | b: c`. */
export function htmlRootIsAngular(self: HtmlRoot): boolean {
  "use inline";
  if (self === HtmlRoot.NgAction || self === HtmlRoot.NgBinding || self === HtmlRoot.NgDirective || self === HtmlRoot.NgInterpolation)
    return true;
  return false;
}

/** The parts of a Svelte component. */
export const enum SveltePart {
  Options,
  Scripts,
  Markup,
  Styles,
}

/** `options-scripts-markup-styles` and similar: each of the four once. */
function sveltePartOrder(value: Bytes): [SveltePart, SveltePart, SveltePart, SveltePart] | null {
  const order = pinned(roomy<SveltePart>(4));
  const iterator = split(value, letters("-"));
  for (let name = iterator.iteratorNext(); name !== null; name = iterator.iteratorNext()) {
    let part: SveltePart;
    if (isText(name, "options")) part = SveltePart.Options;
    else if (isText(name, "scripts")) part = SveltePart.Scripts;
    else if (isText(name, "markup")) part = SveltePart.Markup;
    else if (isText(name, "styles")) part = SveltePart.Styles;
    else return null;
    if (order.all().includes(part)) return null;
    order.push(part);
  }
  try {
    if (order.length !== 4) throw new ThrownVecSveltePart(order);
    return [order.room[0], order.room[1], order.room[2], order.room[3]];
  } catch (e) {
    if (!(e instanceof ThrownVecSveltePart)) throw e;
    return null;
  }
}

/** `prettier-plugin-svelte`'s options. They have shorter names in oxfmt's and `[fmt]`'s `svelte`. */
export class SvelteOptions implements Value {
  constructor(
    /** `svelteSortOrder`, `svelte.sortOrder`. `null` is `"none"`. */
    readonly sortOrder: [SveltePart, SveltePart, SveltePart, SveltePart] | null,
    /** `svelteAllowShorthand`, `svelte.allowShorthand` */
    readonly allowsShorthand: boolean,
    /** `svelteIndentScriptAndStyle`, `svelte.indentScriptAndStyle` */
    readonly indentsScriptAndStyle: boolean,
    /**
     * Format components, and Svelte code blocks in Markdown. For components only the caller that detects file types
     * reads this.
     */
    readonly isOn: boolean,
  ) {}

  withSortOrder(value: [SveltePart, SveltePart, SveltePart, SveltePart] | null): SvelteOptions {
    "use inline";
    return new SvelteOptions(/* sortOrder */ value, this.allowsShorthand, this.indentsScriptAndStyle, this.isOn);
  }

  withAllowsShorthand(value: boolean): SvelteOptions {
    "use inline";
    return new SvelteOptions(this.sortOrder, /* allowsShorthand */ value, this.indentsScriptAndStyle, this.isOn);
  }

  withIndentsScriptAndStyle(value: boolean): SvelteOptions {
    "use inline";
    return new SvelteOptions(this.sortOrder, this.allowsShorthand, /* indentsScriptAndStyle */ value, this.isOn);
  }

  withIsOn(value: boolean): SvelteOptions {
    "use inline";
    return new SvelteOptions(this.sortOrder, this.allowsShorthand, this.indentsScriptAndStyle, /* isOn */ value);
  }

  static default(): SvelteOptions {
    return new SvelteOptions(
      /* sortOrder */ [SveltePart.Options, SveltePart.Scripts, SveltePart.Markup, SveltePart.Styles],
      /* allowsShorthand */ true,
      /* indentsScriptAndStyle */ true,
      /* isOn */ false,
    );
  }
}

/** oxfmt's `jsdoc`, which has prettier-plugin-jsdoc's options. */
export class JsdocOptions implements Value {
  constructor(
    /** Capitalize the first letter of a description. */
    readonly capitalizeDescriptions: boolean,
    readonly commentLineStrategy: CommentLineStrategy,
    /** An empty line between tags of different kinds. */
    readonly separateTagGroups: boolean,
    /** An empty line between the last `@param` and `@returns`. */
    readonly separateReturnsFromParam: boolean,
    /** `{ string }` instead of `{string}`. */
    readonly bracketSpacing: boolean,
    /** End a description with a dot. */
    readonly descriptionWithDot: boolean,
    /** "Default is `value`" at the end of the description of `@param [name=value]`. */
    readonly addDefaultToDescription: boolean,
    /** Put code without a language between fences instead of indenting it. */
    readonly preferCodeFences: boolean,
    readonly lineWrappingStyle: LineWrappingStyle,
    /** Put the description after `@description`. */
    readonly descriptionTag: boolean,
    /** Keep the indentation of an `@example` that can't be parsed. */
    readonly keepUnparsableExampleIndent: boolean,
  ) {}

  withCapitalizeDescriptions(value: boolean): JsdocOptions {
    "use inline";
    return new JsdocOptions(
      /* capitalizeDescriptions */ value,
      this.commentLineStrategy,
      this.separateTagGroups,
      this.separateReturnsFromParam,
      this.bracketSpacing,
      this.descriptionWithDot,
      this.addDefaultToDescription,
      this.preferCodeFences,
      this.lineWrappingStyle,
      this.descriptionTag,
      this.keepUnparsableExampleIndent,
    );
  }

  withCommentLineStrategy(value: CommentLineStrategy): JsdocOptions {
    "use inline";
    return new JsdocOptions(
      this.capitalizeDescriptions,
      /* commentLineStrategy */ value,
      this.separateTagGroups,
      this.separateReturnsFromParam,
      this.bracketSpacing,
      this.descriptionWithDot,
      this.addDefaultToDescription,
      this.preferCodeFences,
      this.lineWrappingStyle,
      this.descriptionTag,
      this.keepUnparsableExampleIndent,
    );
  }

  withSeparateTagGroups(value: boolean): JsdocOptions {
    "use inline";
    return new JsdocOptions(
      this.capitalizeDescriptions,
      this.commentLineStrategy,
      /* separateTagGroups */ value,
      this.separateReturnsFromParam,
      this.bracketSpacing,
      this.descriptionWithDot,
      this.addDefaultToDescription,
      this.preferCodeFences,
      this.lineWrappingStyle,
      this.descriptionTag,
      this.keepUnparsableExampleIndent,
    );
  }

  withSeparateReturnsFromParam(value: boolean): JsdocOptions {
    "use inline";
    return new JsdocOptions(
      this.capitalizeDescriptions,
      this.commentLineStrategy,
      this.separateTagGroups,
      /* separateReturnsFromParam */ value,
      this.bracketSpacing,
      this.descriptionWithDot,
      this.addDefaultToDescription,
      this.preferCodeFences,
      this.lineWrappingStyle,
      this.descriptionTag,
      this.keepUnparsableExampleIndent,
    );
  }

  withBracketSpacing(value: boolean): JsdocOptions {
    "use inline";
    return new JsdocOptions(
      this.capitalizeDescriptions,
      this.commentLineStrategy,
      this.separateTagGroups,
      this.separateReturnsFromParam,
      /* bracketSpacing */ value,
      this.descriptionWithDot,
      this.addDefaultToDescription,
      this.preferCodeFences,
      this.lineWrappingStyle,
      this.descriptionTag,
      this.keepUnparsableExampleIndent,
    );
  }

  withDescriptionWithDot(value: boolean): JsdocOptions {
    "use inline";
    return new JsdocOptions(
      this.capitalizeDescriptions,
      this.commentLineStrategy,
      this.separateTagGroups,
      this.separateReturnsFromParam,
      this.bracketSpacing,
      /* descriptionWithDot */ value,
      this.addDefaultToDescription,
      this.preferCodeFences,
      this.lineWrappingStyle,
      this.descriptionTag,
      this.keepUnparsableExampleIndent,
    );
  }

  withAddDefaultToDescription(value: boolean): JsdocOptions {
    "use inline";
    return new JsdocOptions(
      this.capitalizeDescriptions,
      this.commentLineStrategy,
      this.separateTagGroups,
      this.separateReturnsFromParam,
      this.bracketSpacing,
      this.descriptionWithDot,
      /* addDefaultToDescription */ value,
      this.preferCodeFences,
      this.lineWrappingStyle,
      this.descriptionTag,
      this.keepUnparsableExampleIndent,
    );
  }

  withPreferCodeFences(value: boolean): JsdocOptions {
    "use inline";
    return new JsdocOptions(
      this.capitalizeDescriptions,
      this.commentLineStrategy,
      this.separateTagGroups,
      this.separateReturnsFromParam,
      this.bracketSpacing,
      this.descriptionWithDot,
      this.addDefaultToDescription,
      /* preferCodeFences */ value,
      this.lineWrappingStyle,
      this.descriptionTag,
      this.keepUnparsableExampleIndent,
    );
  }

  withLineWrappingStyle(value: LineWrappingStyle): JsdocOptions {
    "use inline";
    return new JsdocOptions(
      this.capitalizeDescriptions,
      this.commentLineStrategy,
      this.separateTagGroups,
      this.separateReturnsFromParam,
      this.bracketSpacing,
      this.descriptionWithDot,
      this.addDefaultToDescription,
      this.preferCodeFences,
      /* lineWrappingStyle */ value,
      this.descriptionTag,
      this.keepUnparsableExampleIndent,
    );
  }

  withDescriptionTag(value: boolean): JsdocOptions {
    "use inline";
    return new JsdocOptions(
      this.capitalizeDescriptions,
      this.commentLineStrategy,
      this.separateTagGroups,
      this.separateReturnsFromParam,
      this.bracketSpacing,
      this.descriptionWithDot,
      this.addDefaultToDescription,
      this.preferCodeFences,
      this.lineWrappingStyle,
      /* descriptionTag */ value,
      this.keepUnparsableExampleIndent,
    );
  }

  withKeepUnparsableExampleIndent(value: boolean): JsdocOptions {
    "use inline";
    return new JsdocOptions(
      this.capitalizeDescriptions,
      this.commentLineStrategy,
      this.separateTagGroups,
      this.separateReturnsFromParam,
      this.bracketSpacing,
      this.descriptionWithDot,
      this.addDefaultToDescription,
      this.preferCodeFences,
      this.lineWrappingStyle,
      this.descriptionTag,
      /* keepUnparsableExampleIndent */ value,
    );
  }

  static default(): JsdocOptions {
    return new JsdocOptions(
      /* capitalizeDescriptions */ true,
      CommentLineStrategy.SingleLine,
      /* separateTagGroups */ false,
      /* separateReturnsFromParam */ false,
      /* bracketSpacing */ false,
      /* descriptionWithDot */ false,
      /* addDefaultToDescription */ true,
      /* preferCodeFences */ false,
      LineWrappingStyle.Greedy,
      /* descriptionTag */ false,
      /* keepUnparsableExampleIndent */ false,
    );
  }
}

/** When a JSDoc comment goes on one line. */
export const enum CommentLineStrategy {
  /** Whenever it can. */
  SingleLine,
  /** Never. */
  Multiline,
  /** If it already is. */
  Keep,
}

/** How descriptions in JSDoc comments are wrapped. */
export const enum LineWrappingStyle {
  /** As much on each line as fits. */
  Greedy,
  /** The lines stay as they are if they all fit. */
  Balance,
}

/** Which whitespace in HTML is significant. */
export const enum HtmlWhitespaceSensitivity {
  /** Decided by the default value of the CSS property `display`. */
  Css,
  /** All of it. */
  Strict,
  /** None of it. */
  Ignore,
}

/** How a paragraph is wrapped. */
export const enum ProseWrap {
  /** At the print width. */
  Always,
  /** Not at all. */
  Never,
  /** As in the source. */
  Preserve,
}

/**
 * oxfmt follows an older Prettier (3.8) in a few places, and has a few rules of its own. A project with an
 * `.oxfmtrc.json` gets no diff from switching.
 */
export const enum Flavor {
  Prettier,
  Oxfmt,
}

export function flavorIsOxfmt(self: Flavor): boolean {
  "use inline";
  if (self === Flavor.Oxfmt) return true;
  return false;
}

/**
 * True if a comment that contains only `text` means that the code after it is left as is. oxfmt also recognizes
 * Prettier's comment. Prettier only recognizes its own.
 */
export function flavorIsIgnoreComment(self: Flavor, text: Bytes): boolean {
  "use inline";
  return isText(text, "prettier-ignore") || (isText(text, "oxfmt-ignore") && flavorIsOxfmt(self));
}

export const enum IndentStyle {
  Tab,
  Space,
}

export function indentStyleIsTab(self: IndentStyle): boolean {
  "use inline";
  if (self === IndentStyle.Tab) return true;
  return false;
}

export function indentStyleIsSpace(self: IndentStyle): boolean {
  "use inline";
  if (self === IndentStyle.Space) return true;
  return false;
}

export const enum LineEnding {
  Lf,
  Crlf,
  Cr,
  /** The line ending of the file's first line. */
  Auto,
}

export function lineEndingAsBytes(self: LineEnding): Bytes {
  "use inline";
  switch (self) {
    case LineEnding.Lf:
    case LineEnding.Auto:
      return letters("\n");
    case LineEnding.Crlf:
      return letters("\r\n");
    default:
      return letters("\r");
  }
}

/** Prettier's `guessEndOfLine`: the first `\r` decides, even if lines before it end in `\n`. */
export function lineEndingResolve(self: LineEnding, text: Bytes): LineEnding {
  if (self !== LineEnding.Auto) return self;
  const at = indexOfCharUsize(text, 13);
  if (at !== null) {
    const at2 = at + 1;
    if (at2 < text.length && text[at2] === 10) return LineEnding.Crlf;
  }
  if (at !== null) return LineEnding.Cr;
  return LineEnding.Lf;
}

export type IndentWidth = u32;

export function indentWidthDefault(): IndentWidth {
  return 2;
}

type LineWidth = u32;

export function lineWidthDefault(): LineWidth {
  return 80;
}

export const enum QuoteStyle {
  Double,
  Single,
}

export function quoteStyleFromByte(byte: u8): QuoteStyle | null {
  "use inline";
  if (byte === ch('"')) return QuoteStyle.Double;
  if (byte === ch("'")) return QuoteStyle.Single;
  return null;
}

export function quoteStyleAsStr(self: QuoteStyle): string {
  "use inline";
  if (self === QuoteStyle.Double) return '"';
  return "'";
}

export function quoteStyleAsByte(self: QuoteStyle): u8 {
  "use inline";
  if (self === QuoteStyle.Double) return ch('"');
  return ch("'");
}

export function quoteStyleOther(self: QuoteStyle): QuoteStyle {
  "use inline";
  if (self === QuoteStyle.Double) return QuoteStyle.Single;
  return QuoteStyle.Double;
}

export function quoteStyleIsDouble(self: QuoteStyle): boolean {
  "use inline";
  if (self === QuoteStyle.Double) return true;
  return false;
}

export const enum QuoteProperties {
  AsNeeded,
  Preserve,
  Consistent,
}

export function quotePropertiesIsConsistent(self: QuoteProperties): boolean {
  "use inline";
  if (self === QuoteProperties.Consistent) return true;
  return false;
}

export const enum TrailingCommas {
  All,
  Es5,
  None,
}

function trailingCommasIsAll(self: TrailingCommas): boolean {
  "use inline";
  if (self === TrailingCommas.All) return true;
  return false;
}

export function trailingCommasIsNone(self: TrailingCommas): boolean {
  "use inline";
  if (self === TrailingCommas.None) return true;
  return false;
}

export const enum Semicolons {
  Always,
  AsNeeded,
}

export function semicolonsIsAsNeeded(self: Semicolons): boolean {
  "use inline";
  if (self === Semicolons.AsNeeded) return true;
  return false;
}

export function semicolonsIsAlways(self: Semicolons): boolean {
  "use inline";
  if (self === Semicolons.Always) return true;
  return false;
}

export const enum ArrowParentheses {
  Always,
  AsNeeded,
}

export function arrowParenthesesIsAsNeeded(self: ArrowParentheses): boolean {
  "use inline";
  if (self === ArrowParentheses.AsNeeded) return true;
  return false;
}

/** Where a trailing comma is printed if `trailingCommas` allows it: anywhere, or only where ES5 allows one. */
export const enum FormatTrailingCommas {
  All,
  /** After a call's last argument and a function's last parameter: like `All`, but Angular doesn't accept one there. */
  Arguments,
  ES5,
}

export const enum TrailingSeparator {
  /** Printed if the enclosing group breaks. */
  Allowed,
  /** A syntax error, after a rest element for example. */
  Disallowed,
  Mandatory,
  /** Omitted because of the options. */
  Omit,
}

export function formatTrailingCommasTrailingSeparator(self: FormatTrailingCommas, options: Pinned<FormatOptions>): TrailingSeparator {
  if (trailingCommasIsNone(options.trailingCommas)) return TrailingSeparator.Omit;
  switch (self) {
    case FormatTrailingCommas.All:
      if (!trailingCommasIsAll(options.trailingCommas)) return TrailingSeparator.Omit;
      return TrailingSeparator.Allowed;
    case FormatTrailingCommas.Arguments:
      if (!trailingCommasIsAll(options.trailingCommas)) return TrailingSeparator.Omit;
      if (htmlRootIsAngular(options.inHtml.root)) return TrailingSeparator.Omit;
      return TrailingSeparator.Allowed;
    default:
      return TrailingSeparator.Allowed;
  }
}

export function formatTrailingCommasFmt(self: FormatTrailingCommas, f: Pinned<IrFormatterFormatter>): void {
  if (formatTrailingCommasTrailingSeparator(self, f.options()) === TrailingSeparator.Allowed) ifGroupBreaks(token(",")).fmt(f);
}

export const enum AttributePosition {
  Auto,
  Multiline,
}

export const enum Expand {
  Auto,
  Never,
}

export function bracketSpacingDefault(): boolean {
  return true;
}

export const enum OperatorPosition {
  Start,
  End,
}

export function operatorPositionIsEnd(self: OperatorPosition): boolean {
  "use inline";
  if (self === OperatorPosition.End) return true;
  return false;
}

export const enum EmbeddedLanguageFormatting {
  Auto,
  Off,
}

export class ThrownPartError implements Value {
  constructor(readonly error: PartError) {}
}

class ThrownVecSveltePart {
  constructor(readonly error: Pinned<Vec<SveltePart>>) {}
}
