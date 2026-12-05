import * as b from "../../codegen/bindgen-lib.ts";
import { Autolinks } from "./MarkdownObject.bind.ts";

export default b.module({ rustPath: "crate::api::mdx_object" });

const flag = b.bool.loose.optional;

export const CompileOptions = b.dictionary(
  {
    autolinks: Autolinks.optional,
    tables: flag,
    strikethrough: flag,
    tasklists: flag,
    hardSoftBreaks: { type: flag, altNames: ["hard_soft_breaks"] },
    wikiLinks: { type: flag, altNames: ["wiki_links"] },
    underline: flag,
    latexMath: { type: flag, altNames: ["latex_math"] },
    collapseWhitespace: { type: flag, altNames: ["collapse_whitespace"] },
    permissiveAtxHeaders: { type: flag, altNames: ["permissive_atx_headers"] },
    noIndentedCodeBlocks: { type: flag, altNames: ["no_indented_code_blocks"] },
    noHtmlBlocks: { type: flag, altNames: ["no_html_blocks"] },
    noHtmlSpans: { type: flag, altNames: ["no_html_spans"] },
    jsxImportSource: b.string.loose.utf8.emptyStringAsNull,
  },
  { allowArray: true },
);

export const mdx = b.namespace({
  compile: {
    args: {
      input: b.bytes({ from: ["string", "buffer"], shared: "copied", held: "handle" }),
      options: CompileOptions.otherAsNull,
    },
    returns: b.string.utf8,
    expected: { input: "Expected a string or buffer to compile" },
    capability: "js",
    throws: true,
  },
});
