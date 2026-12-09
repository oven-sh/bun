"use on demand";
"use among threads";
import { cut } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { pinned } from "../../../rust/vec.ts";
import { jsWhitespaceLen } from "../../bun-core/string/immutable/whitespace.ts";
import type { Name } from "../ast/name.ts";
import { nodeFile } from "../ast/node.ts";
import type { Node } from "../ast/walk.ts";
import { globalInComments } from "../linter/per-file.ts";
import type { File } from "../runner.ts";
import { markGlobalUsed, nodeScope } from "../semantic/index.ts";
import { VariableKindTag } from "../semantic/variable.ts";
import type { Span } from "../span.ts";
import { TokenKind, firstToken_SpanSpan, lastToken_SpanSpan, tokensAfter as tokensAfter2 } from "../tokens/index.ts";

/** `nodesOrTokensOverlap`. Two ranges that touch count as overlapping. */
function nodesOrTokensOverlap(first: Span, second: Span): boolean {
  "use inline";
  return (first.start <= second.start && first.end >= second.start) || (second.start <= first.start && second.end >= first.start);
}

/**
 * `isSpaceBetweenTokens`. Unlike `File.isSpaceBetween`, whitespace inside a `JSXText` between
 * the two counts. Known difference: this checks the raw text, while espree decodes the token's
 * `value`, so with espree upstream also counts an `&nbsp;` as whitespace.
 */
export function isSpaceBetweenTokens(file: File, first: Span, second: Span): boolean {
  if (nodesOrTokensOverlap(first, second)) return false;
  let startingNodeOrToken: Span;
  let endingNodeOrToken: Span;
  if (first.end <= second.start) {
    startingNodeOrToken = first;
    endingNodeOrToken = second;
  } else {
    startingNodeOrToken = second;
    endingNodeOrToken = first;
  }
  const firstToken2 = lastToken_SpanSpan(file, startingNodeOrToken);
  const firstToken3 = firstToken2 !== null ? firstToken2.span() : startingNodeOrToken;
  const finalToken = firstToken_SpanSpan(file, endingNodeOrToken);
  const finalToken2 = finalToken !== null ? finalToken.span() : endingNodeOrToken;
  let currentToken = firstToken3;
  const tokensAfter = pinned(tokensAfter2(file, firstToken3).withComments());
  while (!currentToken.equals(finalToken2)) {
    // Upstream throws at the end of the file.
    const nextToken = tokensAfter.next();
    if (nextToken === null) return false;
    const value = nextToken.value();
    if (currentToken.end !== nextToken.raw.start) return true;
    if (!nextToken.span().equals(finalToken2) && nextToken.raw.kind === TokenKind.JsxText) {
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, value.length]);
      const from = ref.value[0];
      const end = ref.value[1];
      if (anyFrom(from, end, i => jsWhitespaceLen(cut(value, i)) > 0)) return true;
    }
    currentToken = nextToken.span();
  }
  return false;
}

/** `markVariableAsUsed`, which is ESLint's `sourceCode.markVariableAsUsed(name, node)`. */
export function markVariableAsUsed(name: Name, node: Node): void {
  const variable = nodeScope(node).findVariable(name);
  const variableKind = variable !== null ? variable.kind : null;
  if (variableKind !== null && variableKind.kind === VariableKindTag.Declared) {
    variableKind.value.markUsed();
    // Nothing reads the used flag of the variable that a class declares for its name in its own scope.
    return;
  }
  if (variableKind !== null && (variableKind.kind === VariableKindTag.NameInClass || variableKind.kind === VariableKindTag.FileArguments))
    return;
  if (globalInComments(nodeFile(node), name.bytes()) !== null) markGlobalUsed(nodeFile(node), name.bytes());
}
