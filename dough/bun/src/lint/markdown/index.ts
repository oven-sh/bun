"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isText } from "../../../rust/bytes.ts";
import { Ref, caught } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { ThrownVecU8 } from "../../common/records.ts";
import { MdastAsAny } from "../behind.ts";
import { type Comment, type JoinedComment, Language, Parsed, RejectionKind, SyntaxError, ThrownLanguagesRejection } from "../languages.ts";
import { Document, Mdast } from "./document.ts";
import { FencedCodeLanguage } from "./rules/fenced-code-language.ts";
import { FencedCodeMeta } from "./rules/fenced-code-meta.ts";
import { HeadingIncrement } from "./rules/heading-increment.ts";
import { NoBareUrls } from "./rules/no-bare-urls.ts";
import { NoDuplicateDefinitions } from "./rules/no-duplicate-definitions.ts";
import { NoDuplicateHeadings } from "./rules/no-duplicate-headings.ts";
import { NoEmptyDefinitions } from "./rules/no-empty-definitions.ts";
import { NoEmptyImages } from "./rules/no-empty-images.ts";
import { NoEmptyLinks } from "./rules/no-empty-links.ts";
import { NoHtml } from "./rules/no-html.ts";
import { NoInvalidLabelRefs } from "./rules/no-invalid-label-refs.ts";
import { NoMissingAtxHeadingSpace } from "./rules/no-missing-atx-heading-space.ts";
import { NoMissingLabelRefs } from "./rules/no-missing-label-refs.ts";
import { NoMissingLinkFragments } from "./rules/no-missing-link-fragments.ts";
import { NoMultipleH1 } from "./rules/no-multiple-h1.ts";
import { NoReferenceLikeUrls } from "./rules/no-reference-like-urls.ts";
import { NoReversedMediaSyntax } from "./rules/no-reversed-media-syntax.ts";
import { NoSpaceInEmphasis } from "./rules/no-space-in-emphasis.ts";
import { NoUnusedDefinitions } from "./rules/no-unused-definitions.ts";
import { RequireAltText } from "./rules/require-alt-text.ts";
import { TableColumnCount } from "./rules/table-column-count.ts";
import { ThrownVecLanguagesSyntaxError } from "../records.ts";
import { Kind, Meta, Plugin } from "../rule.ts";
import type { RuleEntry } from "../runner.ts";
import { RuleOf } from "../../model/lint/runner.ts";
import { LineBreaks } from "../source.ts";
import { numberToString } from "../utils/text.ts";
import { DynAny } from "../../model/core/any.ts";
import { type Json, JsonKind, jsonAsBool, jsonAsStr, jsonGet } from "../../sema/json.ts";

class LintMarkdownDialectAsAny extends DynAny {
  constructor(readonly it: Gc<Ref<Dialect>>) {
    super();
  }
}

export class MarkdownAsLanguage extends Language {
  plugin(): Plugin {
    return markdownPlugin();
  }

  names(): Lasting<string[]> {
    return markdownNames();
  }

  lineBreaks(): LineBreaks {
    return markdownLineBreaks();
  }

  configure(a: Bytes, b: Json): DynAny {
    return markdownConfigure(a, b);
  }

  parse(a: Bytes, b: DynAny): Parsed {
    return markdownParse(a, b);
  }
}

/** The `meta` of the rule `name`. Every rule has the type `problem`. Upstream's `meta` has no `languages`. */
export function meta(name: string): Meta {
  return Meta.withPlugin(Plugin.Markdown, name, Kind.Problem).withLanguages(["markdown/commonmark", "markdown/gfm"]).onInAnyLanguage();
}

/** Like `meta`, for a rule about GFM-only syntax. The docs show the first language in the list. */
export function metaForGfm(name: string): Meta {
  "use inline";
  return meta(name).withLanguages(["markdown/gfm", "markdown/commonmark"]);
}

/** `languageOptions.frontmatter` */
export const enum FrontMatter {
  /** `false` */
  None,
  Yaml,
  Toml,
  Json,
}

/** One of the plugin's languages, with its options. */
export class Dialect implements Value {
  constructor(
    /** True for `markdown/gfm`, false for `markdown/commonmark`. */
    readonly isGfm: boolean,
    readonly frontMatter: FrontMatter,
    readonly math: boolean,
  ) {}

  withFrontMatter(value: FrontMatter): Dialect {
    "use inline";
    return new Dialect(this.isGfm, value, this.math);
  }

  withMath(value: boolean): Dialect {
    "use inline";
    return new Dialect(this.isGfm, this.frontMatter, value);
  }

  static default(): Dialect {
    return new Dialect(false, FrontMatter.None, false);
  }

  /** `name` is the part of `language` after the `/`. `Err` has the message that `validateLanguageOptions` throws. */
  static new(name: Bytes, options: Json): Dialect {
    let dialect: Dialect = new Dialect(isText(name, "gfm"), FrontMatter.None, false);
    const value = jsonGet(options, letters("frontmatter"));
    if (value !== null) {
      const bool = jsonAsBool(value);
      const str = jsonAsStr(value);
      let frontMatter: FrontMatter;
      if (bool !== null && !bool) {
        frontMatter = FrontMatter.None;
      } else if (str !== null && isText(str, "yaml")) {
        frontMatter = FrontMatter.Yaml;
      } else if (str !== null && isText(str, "toml")) {
        frontMatter = FrontMatter.Toml;
      } else if (str !== null && isText(str, "json")) {
        frontMatter = FrontMatter.Json;
      } else {
        const rest = '` for frontmatter. Expected one of `false`, `"yaml"`, `"toml"`, or `"json"`.';
        const message = pinned(Buf.ofText("Invalid language option value `"));
        pushAsJsString(value, message);
        message.addText(rest);
        throw new ThrownVecU8(message);
      }
      dialect = dialect.withFrontMatter(frontMatter);
    }
    const value2 = jsonGet(options, letters("math"));
    if (value2 !== null) {
      const bool = jsonAsBool(value2);
      if (bool === null) {
        const rest = "` for math. Expected a boolean.";
        const message = pinned(Buf.ofText("Invalid language option value `"));
        pushAsJsString(value2, message);
        message.addText(rest);
        throw new ThrownVecU8(message);
      }
      dialect = dialect.withMath(bool);
    }
    return dialect;
  }
}

/** `` `${value}` `` */
function pushAsJsString(value: Json, out: Pinned<Buf>): void {
  switch (value.kind) {
    case JsonKind.Null:
      out.addShort(0x6c6c756en, 4);
      return;
    case JsonKind.Bool:
      out.add(value.value ? letters("true") : letters("false"));
      return;
    case JsonKind.Number:
      out.add(numberToString(value.value).bytes());
      return;
    case JsonKind.String:
      out.add(value.value.bytes());
      return;
    case JsonKind.Array: {
      const all = value.value.all();
      for (let index = 0; index < all.length; index++) {
        const item = all[index];
        if (index > 0) out.push(ch(","));
        if (item.kind !== JsonKind.Null) pushAsJsString(item, out);
      }
      return;
    }
    case JsonKind.Object:
      out.addText("[object Object]");
      return;
  }
}

function markdownPlugin(): Plugin {
  return Plugin.Markdown;
}

function markdownNames(): Lasting<string[]> {
  return ["commonmark", "gfm"];
}

function markdownLineBreaks(): LineBreaks {
  return LineBreaks.Newlines;
}

function markdownConfigure(name: Bytes, options: Json): DynAny {
  const dialect = caught(() => Dialect.new(name, options), ThrownVecU8);
  if (!(dialect instanceof ThrownVecU8)) return new LintMarkdownDialectAsAny(boxed(dialect));
  const message = dialect.error;
  throw new ThrownLanguagesRejection({ kind: RejectionKind.Invalid, value: message });
}

function markdownParse(text: Bytes, configured: DynAny): Parsed {
  const dialect = configured instanceof LintMarkdownDialectAsAny ? configured.it.value : null;
  // Any text is valid Markdown, so the parser's size and depth limits are the only way to fail.
  const mdast = Mdast.parse(text, dialect ?? Dialect.default());
  if (mdast === null)
    throw new ThrownVecLanguagesSyntaxError(vecOf([new SyntaxError(Buf.ofText("The file is too large or nested too deeply."), 1, 1)]));
  const [comments, joined]: [Pinned<Vec<Comment>>, Pinned<Records<JoinedComment>>] = Document.new(mdast, text).comments();
  return new Parsed(new MdastAsAny(mdast), comments, joined);
}

/** Sorted by name. */
export const RULES: Lasting<RuleEntry[]> = [
  new RuleOf<typeof FencedCodeLanguage, Pinned<Document>>(FencedCodeLanguage),
  new RuleOf<typeof FencedCodeMeta, Pinned<Document>>(FencedCodeMeta),
  new RuleOf<typeof HeadingIncrement, Pinned<Document>>(HeadingIncrement, HeadingIncrement.validate),
  new RuleOf<typeof NoBareUrls, Pinned<Document>>(NoBareUrls),
  new RuleOf<typeof NoDuplicateDefinitions, Pinned<Document>>(NoDuplicateDefinitions),
  new RuleOf<typeof NoDuplicateHeadings, Pinned<Document>>(NoDuplicateHeadings),
  new RuleOf<typeof NoEmptyDefinitions, Pinned<Document>>(NoEmptyDefinitions),
  new RuleOf<typeof NoEmptyImages, Pinned<Document>>(NoEmptyImages),
  new RuleOf<typeof NoEmptyLinks, Pinned<Document>>(NoEmptyLinks),
  new RuleOf<typeof NoHtml, Pinned<Document>, Pinned<NoHtml>>(NoHtml),
  new RuleOf<typeof NoInvalidLabelRefs, Pinned<Document>>(NoInvalidLabelRefs),
  new RuleOf<typeof NoMissingAtxHeadingSpace, Pinned<Document>>(NoMissingAtxHeadingSpace),
  new RuleOf<typeof NoMissingLabelRefs, Pinned<Document>>(NoMissingLabelRefs),
  new RuleOf<typeof NoMissingLinkFragments, Pinned<Document>>(NoMissingLinkFragments, NoMissingLinkFragments.validate),
  new RuleOf<typeof NoMultipleH1, Pinned<Document>>(NoMultipleH1, NoMultipleH1.validate),
  new RuleOf<typeof NoReferenceLikeUrls, Pinned<Document>>(NoReferenceLikeUrls),
  new RuleOf<typeof NoReversedMediaSyntax, Pinned<Document>>(NoReversedMediaSyntax),
  new RuleOf<typeof NoSpaceInEmphasis, Pinned<Document>>(NoSpaceInEmphasis),
  new RuleOf<typeof NoUnusedDefinitions, Pinned<Document>>(NoUnusedDefinitions),
  new RuleOf<typeof RequireAltText, Pinned<Document>>(RequireAltText),
  new RuleOf<typeof TableColumnCount, Pinned<Document>>(TableColumnCount),
];

// From src/lint/markdown/lib.rs:
// The `markdown/commonmark` and `markdown/gfm` languages and the rules of `@eslint/markdown` 8.0.3. Each rule is a
// port of the upstream rule with the same name, and has the same options, messages and report locations.
// - https://github.com/eslint/markdown (Copyright OpenJS Foundation and other contributors, MIT License)
