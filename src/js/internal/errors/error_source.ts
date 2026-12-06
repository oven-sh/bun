// Ported from Node.js v26.12.1 lib/internal/errors/error_source.js
const kLineTerminator = new RegExp("\\r\\n|[\\n\\r\\u2028\\u2029]");
const kIdentifierPart = new RegExp("[\\p{ID_Continue}$]", "u");
const sourceOfCallTo: (
  fn: Function,
) =>
  | [
      url: string | undefined,
      isInFile: boolean,
      line: number,
      column: number,
      lineText: string,
      columnInLineText: number,
    ]
  | undefined = $newCppFunction("UtilInspect.cpp", "jsFunctionSourceOfCallTo", 1);

function isMemberAccessToken(label: string) {
  return label === "." || label === "?." || label === "[" || label === "]";
}

function isMemberNameToken(label: string) {
  return label === "name" || label === "string" || label === "num";
}

/**
 * The call expression at `startColumn`, with the member accesses that lead to it. After a parenthesis, as in `f()(x)`
 * and `(0, f)(x)`, it is the arguments alone, and a source map has no entry for them: `startColumn` may lie before.
 */
function getFirstExpression(code: string, startColumn: number, followsParenthesis: boolean) {
  let lastToken;
  let firstMemberAccessNameToken;
  let terminatingCol: number | undefined;
  let parenLvl = 0;
  for (const token of require("internal/repl/acorn").Parser.tokenizer(code, { ecmaVersion: "latest" })) {
    const { label } = token.type;
    if (token.start < startColumn) {
      if (label === ";") {
        firstMemberAccessNameToken = null;
        continue;
      }
      if (isMemberAccessToken(label)) {
        if (lastToken?.type.label === "name") firstMemberAccessNameToken ??= lastToken;
      } else if (!isMemberNameToken(label)) {
        firstMemberAccessNameToken = null;
      }
      lastToken = token;
      continue;
    }
    if (label === "(") {
      if (parenLvl++ === 0 && lastToken?.type.label === ")") {
        startColumn = token.start;
        firstMemberAccessNameToken = null;
        followsParenthesis = false;
      }
    } else if (label === ")") {
      if (parenLvl > 0 && --parenLvl === 0 && !followsParenthesis) {
        terminatingCol = token.start + 1;
        break;
      }
    } else if (label === ";") {
      terminatingCol = token.start;
      break;
    }
    lastToken = token;
  }
  return code.slice(firstMemberAccessNameToken?.start ?? startColumn, terminatingCol);
}

/** The text of the expression that called the running function `fn`. */
function getSourceExpressionOfCallTo(fn: Function): string | undefined {
  if (IS_COMPILED_AHEAD_OF_TIME) return;
  try {
    const { 0: url, 1: isInFile, 2: line, 3: column, 4: lineText, 5: columnInLineText } = sourceOfCallTo(fn)!;
    // The position may be that of the parenthesis.
    let start = columnInLineText - 1;
    while (start > 0 && kIdentifierPart.test(lineText[start - 1])) start--;
    const followsParenthesis = lineText[start] === "(" && lineText[start - 1] === ")";
    const source = url && require("internal/process/fatal_exception").readSource(url, isInFile);
    if (source)
      return getFirstExpression(source.split(kLineTerminator, line)[line - 1], column - 1, followsParenthesis);
    if (!isInFile) return getFirstExpression(lineText, start, followsParenthesis);
  } catch {}
}

export default { getSourceExpressionOfCallTo };
