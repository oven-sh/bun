import ts from "typescript";

const isRead = /@|#__|bun-ignore|^\/\/[/#!]|^\/\*!/;

/** `text` without the comments that no build reads. Every token keeps its line and its column. Licence notices stay. */
export function withoutCommentText(file: string, text: string): string {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TS);
  const comment = /\/\/[^\n]*|\/\*[\s\S]*?\*\//g;
  let out = "";
  let copied = 0;
  const visit = (node: ts.Node) => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    const children = node.getChildren(source);
    if (children.length > 0 && node.kind !== ts.SyntaxKind.EndOfFileToken) return children.forEach(visit);
    const start = node.getStart(source);
    if (start < copied) return;
    const gap = text.slice(copied, start);
    const staysAsItIs = /copyright|licen[sc]e|\bMIT\b/i.test(gap) || /[^ \t\n]/.test(gap.replace(comment, ""));
    out += staysAsItIs
      ? gap
      : gap.replace(comment, it => (isRead.test(it) ? it : it.replace(/[^\n]/g, " "))).replace(/[ \t]+\n/g, "\n");
    out += text.slice(start, node.end);
    copied = node.end;
  };
  visit(source);
  return out;
}
