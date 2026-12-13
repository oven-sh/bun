import ts from "typescript";

const comment = /\/\/[^\n]*|\/\*[\s\S]*?\*\//g;
const licenceNotice = /copyright|licen[sc]e|\bMIT\b/i;

/** The comments that mean something to the parser, the type checker or the compiler. */
const directives = [
  /@/, // @ts-ignore, @__PURE__, @license, and the types in JSDoc
  /#__/, // #__PURE__
  /bun-ignore/,
  /^\/\/\//, // /// <reference>
  /^\/\/#/, // //# sourceURL=
  /^\/[/*]!/, // //! and /*! are legal comments
];

/** The comment as spaces, unless it is a directive. */
const blank = (text: string) => (directives.some(it => it.test(text)) ? text : text.replace(/[^\n]/g, " "));

/** `text` without the comments that no build reads. Every token keeps its line and its column. Licence notices stay. */
export function withoutCommentText(file: string, text: string): string {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TS);
  let out = "";
  let copied = 0;
  const visit = (node: ts.Node) => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    const children = node.getChildren(source);
    if (children.length > 0 && node.kind !== ts.SyntaxKind.EndOfFileToken) return children.forEach(visit);
    const start = node.getStart(source);
    if (start < copied) return;
    const gap = text.slice(copied, start);
    const isBlankButForComments = /^[ \t\n]*$/.test(gap.replace(comment, ""));
    out +=
      isBlankButForComments && !licenceNotice.test(gap) ? gap.replace(comment, blank).replace(/[ \t]+\n/g, "\n") : gap;
    out += text.slice(start, node.end);
    copied = node.end;
  };
  visit(source);
  return out;
}
