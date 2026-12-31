import ts from "typescript";

const comment = /\/\/.*|\/\*[\s\S]*?\*\//g;
const licenceNotice = /copyright|licen[sc]e|\bMIT\b/i;

/** The comments that mean something to the parser, the type checker or the compiler. */
const directives = [
  /@/, // @ts-ignore, @__PURE__, @license, and the types in JSDoc
  /#__/, // #__PURE__
  /bun-ignore/,
  /^\/\/\//, // /// <reference>
  /^\/[/*]#/, // //# sourceURL=
  /^\/[/*]!/, // //! and /*! are legal comments
];

/** The comment as spaces, unless it is a directive. */
const blank = (text: string) => (directives.some(it => it.test(text)) ? text : text.replace(/./g, " "));

/** `text` with `rewrite` applied to the white space and comments between its tokens. */
function rewriteGaps(file: string, text: string, rewrite: (gap: string) => string): string {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true);
  // After a syntax error, what looks like a comment can be code.
  if ((source as ts.SourceFile & { parseDiagnostics: unknown[] }).parseDiagnostics.length > 0) return text;
  let out = "";
  let copied = 0;
  const visit = (node: ts.Node) => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    const children = node.getChildren(source);
    if (children.length > 0 && node.kind !== ts.SyntaxKind.EndOfFileToken) return children.forEach(visit);
    const start = node.getStart(source);
    if (start < copied) return;
    const gap = text.slice(copied, start);
    const isBlankButForComments = /^[ \t\r\n]*$/.test(gap.replace(comment, ""));
    out += isBlankButForComments ? rewrite(gap) : gap;
    out += text.slice(start, node.end);
    copied = node.end;
  };
  visit(source);
  return out;
}

/** `text` without comments, but for directives and licence notices. Every token keeps its line and its column. */
export function withoutCommentText(file: string, text: string): string {
  return rewriteGaps(file, text, gap =>
    licenceNotice.test(gap) ? gap : gap.replace(comment, blank).replace(/[ \t]+\n/g, "\n"),
  );
}

/**
 * A declaration file without comments and empty lines. Its JSDoc is full of `@`, and a build reads none of it: only the
 * directives behind three slashes. Copyright notices stay.
 */
export function declarationsWithoutComments(file: string, text: string): string {
  const drop = (it: string) => {
    if (it.startsWith("//")) return it.startsWith("///") ? it : "";
    return /copyright/i.test(it) ? it : it.includes("\n") ? "\n" : " ";
  };
  return rewriteGaps(file, text, gap => gap.replace(comment, drop))
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{2,}/g, "\n");
}
