// Gives the literals, classes and constructor functions of a program one more field, which holds an object. A layout needs such a field to be
// slim, and few stored programs have one. The optimizations that they test then meet slim objects.
import ts from "typescript";

export function withLinks(text: string, extension: "ts" | "js"): string | undefined {
  // The text of a function that is evaluated again would not find the link.
  if (/\beval\b|\bFunction\(|^\/\/ @bun/m.test(text)) return;
  const file = ts.createSourceFile(`main.${extension}`, text, ts.ScriptTarget.Latest, true);
  const insertions: [position: number, text: string][] = [];
  const isDirective = (node: ts.Statement) => ts.isExpressionStatement(node) && ts.isStringLiteral(node.expression);
  const partsOfPatterns = [ts.isPropertyAssignment, ts.isObjectLiteralExpression, ts.isArrayLiteralExpression, ts.isSpreadElement]; // prettier-ignore
  const isPattern = (node: ts.Node): boolean => {
    const { parent } = node;
    if (ts.isBinaryExpression(parent))
      return parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && parent.left === node;
    if (ts.isForOfStatement(parent) || ts.isForInStatement(parent)) return parent.initializer === node;
    return partsOfPatterns.some(is => is(parent)) && isPattern(parent);
  };
  const isForBuiltin = ({ parent }: ts.Node) =>
    (ts.isCallExpression(parent) || ts.isNewExpression(parent)) &&
    /^(Object|Reflect|Proxy|Bun|import)\b/.test(parent.expression.getText());
  const visit = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node) && node.properties.length && !isPattern(node) && !isForBuiltin(node)) {
      insertions.push([node.properties.at(-1)!.end, ", givenLink"]);
    } else if (
      ts.isClassLike(node) &&
      !node.heritageClauses?.some(({ token }) => token === ts.SyntaxKind.ExtendsKeyword)
    ) {
      insertions.push([node.members.pos, " givenLink = givenLink;"]);
    } else if (ts.isFunctionDeclaration(node) && /^[A-Z]/.test(node.name?.text ?? "")) {
      const first = node.body?.statements.find(statement => /^this\.\w+ = /.test(statement.getText()));
      if (first) insertions.push([first.getStart(), "this.givenLink = givenLink; "]);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  if (!insertions.length) return;
  insertions.push([file.statements.find(node => !isDirective(node))!.getStart(), "const givenLink = { linked: 1 };\n"]);
  for (const [position, inserted] of insertions.sort((a, b) => b[0] - a[0]))
    text = text.slice(0, position) + inserted + text.slice(position);
  return (extension === "ts" ? "// @ts-nocheck\n" : "") + text;
}
