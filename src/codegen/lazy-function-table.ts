// Finds the top-level functions and methods of a bundled internal module so that InternalModuleRegistry.cpp can fill JSC's
// SourceProviderCache before the module is parsed. The parser then skips their bodies until they are called.

type TokenKind =
  | "identifier"
  | "keyword"
  | "punctuator"
  | "number"
  | "string"
  | "regexp"
  | "template"
  | "templateHead"
  | "templateMiddle"
  | "templateTail";

interface Token {
  kind: TokenKind;
  start: number;
  end: number;
  text: string;
}

interface Name {
  start: number;
  length: number;
}

/** Mirrors `LazyFunctionKind` in InternalModuleRegistry.cpp. */
export const LazyFunctionKind = { Function: 0, Method: 1, BaseConstructor: 2, DerivedConstructor: 3 } as const;
type LazyFunctionKind = (typeof LazyFunctionKind)[keyof typeof LazyFunctionKind];

export interface LazyFunction {
  parametersStart: number;
  closeBrace: number;
  parameterCount: number;
  kind: LazyFunctionKind;
  containsTaggedTemplate: boolean;
  containsSuper: boolean;
  /** An async function that awaits: JSC shows the frame of its body in place of its own. */
  awaits: boolean;
  /** It stands for every lazy function in capturing the variables of the module. */
  ownsCapturedNames: boolean;
  /** It stands for every lazy method of its class in capturing the name of that class. JSC captures all private names. */
  capturedClassName: Name | null;
}

export interface LazyFunctionTable {
  capturedNames: Name[];
  functions: LazyFunction[];
}

const keywords = new Set(
  "break case catch class const continue debugger default delete do else export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with".split(
    " ",
  ),
);
const keywordsBeforeExpression = new Set(
  "case delete do else in instanceof new return throw typeof void yield await of".split(" "),
);
const keywordsBeforeParenthesizedCondition = new Set(["if", "while", "for", "with"]);
const punctuators = [
  ">>>=",
  "...",
  "===",
  "!==",
  "**=",
  "<<=",
  ">>=",
  ">>>",
  "&&=",
  "||=",
  "??=",
  "=>",
  "==",
  "!=",
  "<=",
  ">=",
  "&&",
  "||",
  "??",
  "?.",
  "++",
  "--",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "&=",
  "|=",
  "^=",
  "<<",
  ">>",
  "**",
];
const identifierStart = /[A-Za-z_$@#]/;
const identifierPart = /[A-Za-z0-9_$@]/;
const numberPattern = /0[xXbBoO][0-9a-fA-F_]+n?|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?n?/y;

function isPropertyName(tokens: Token[], index: number) {
  const previous = tokens[index - 1]?.text;
  return previous === "." || previous === "?.";
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const brackets: { text: string; regexpAllowedAfterClose: boolean }[] = [];
  let regexpAllowedAfterLastClose = false;
  let i = 0;

  const push = (kind: TokenKind, start: number, end: number) => {
    tokens.push({ kind, start, end, text: source.slice(start, end) });
  };

  const regexpAllowed = () => {
    const previous = tokens[tokens.length - 1];
    if (!previous) return true;
    switch (previous.kind) {
      case "identifier":
      case "keyword":
        return keywordsBeforeExpression.has(previous.text) && !isPropertyName(tokens, tokens.length - 1);
      case "punctuator":
        if (previous.text === ")") return regexpAllowedAfterLastClose;
        return previous.text !== "]" && previous.text !== "}" && previous.text !== "++" && previous.text !== "--";
      case "templateHead":
      case "templateMiddle":
        return true;
      default:
        return false;
    }
  };

  const scanTemplateCharacters = (start: number, opensWith: "`" | "}") => {
    let j = start + 1;
    for (;;) {
      if (j >= source.length) throw new Error(`unterminated template at ${start}`);
      const c = source[j];
      if (c === "\\") j += 2;
      else if (c === "`") {
        push(opensWith === "`" ? "template" : "templateTail", start, j + 1);
        return j + 1;
      } else if (c === "$" && source[j + 1] === "{") {
        push(opensWith === "`" ? "templateHead" : "templateMiddle", start, j + 2);
        brackets.push({ text: "${", regexpAllowedAfterClose: false });
        return j + 2;
      } else j++;
    }
  };

  while (i < source.length) {
    const c = source[i];
    if (c === " " || c === "\n" || c === "\t" || c === "\r") {
      i++;
    } else if (c === "/" && source[i + 1] === "/") {
      const end = source.indexOf("\n", i);
      i = end < 0 ? source.length : end;
    } else if (c === "/" && source[i + 1] === "*") {
      i = source.indexOf("*/", i + 2) + 2;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (source[j] !== c) j += source[j] === "\\" ? 2 : 1;
      push("string", i, j + 1);
      i = j + 1;
    } else if (c === "`") {
      i = scanTemplateCharacters(i, "`");
    } else if (c === "}" && brackets[brackets.length - 1]?.text === "${") {
      brackets.pop();
      i = scanTemplateCharacters(i, "}");
    } else if (c === "/" && regexpAllowed()) {
      let j = i + 1;
      let inClass = false;
      for (; inClass || source[j] !== "/"; j++) {
        if (source[j] === "\n" || j >= source.length) throw new Error(`unterminated regular expression at ${i}`);
        if (source[j] === "\\") j++;
        else if (source[j] === "[") inClass = true;
        else if (source[j] === "]") inClass = false;
      }
      j++;
      while (identifierPart.test(source[j])) j++;
      push("regexp", i, j);
      i = j;
    } else if (identifierStart.test(c)) {
      let j = i + 1;
      while (j < source.length && identifierPart.test(source[j])) j++;
      const text = source.slice(i, j);
      push(keywords.has(text) ? "keyword" : "identifier", i, j);
      i = j;
    } else if ((c >= "0" && c <= "9") || (c === "." && source[i + 1] >= "0" && source[i + 1] <= "9")) {
      numberPattern.lastIndex = i;
      const match = numberPattern.exec(source);
      if (!match) throw new Error(`bad number at ${i}`);
      push("number", i, i + match[0].length);
      i += match[0].length;
    } else {
      const text = punctuators.find(p => source.startsWith(p, i)) ?? c;
      if (text === "(" || text === "[" || text === "{") {
        const previous = tokens[tokens.length - 1];
        brackets.push({
          text,
          regexpAllowedAfterClose:
            text === "(" && previous?.kind === "keyword" && keywordsBeforeParenthesizedCondition.has(previous.text),
        });
      } else if (text === ")" || text === "]" || text === "}") {
        const open = brackets.pop();
        if (!open || open.text !== { ")": "(", "]": "[", "}": "{" }[text])
          throw new Error(`unbalanced ${text} at ${i}`);
        regexpAllowedAfterLastClose = open.regexpAllowedAfterClose;
      }
      push("punctuator", i, i + text.length);
      i += text.length;
    }
  }
  if (brackets.length) throw new Error("unbalanced brackets at the end of the source");
  return tokens;
}

function opensBracket(token: Token) {
  return token.kind === "templateHead" || (token.kind === "punctuator" && "([{".includes(token.text));
}

function closesBracket(token: Token) {
  return token.kind === "templateTail" || (token.kind === "punctuator" && ")]}".includes(token.text));
}

function matchBrackets(tokens: Token[]): Int32Array {
  const match = new Int32Array(tokens.length).fill(-1);
  const stack: number[] = [];
  tokens.forEach((token, index) => {
    if (opensBracket(token)) stack.push(index);
    else if (closesBracket(token)) {
      const open = stack.pop()!;
      match[open] = index;
      match[index] = open;
    }
  });
  return match;
}

function isVariableReference(tokens: Token[], index: number) {
  const token = tokens[index];
  if (token.kind !== "identifier" || token.text[0] === "@" || token.text[0] === "#") return false;
  if (token.text === "arguments" || token.text === "eval") return false;
  return !isPropertyName(tokens, index);
}

function countParameters(tokens: Token[], match: Int32Array, open: number) {
  const close = match[open];
  let count = 0;
  let index = open + 1;
  while (index < close) {
    if (tokens[index].text === "...") return count;
    for (; index < close && tokens[index].text !== ","; index++) {
      if (tokens[index].text === "=") return count;
      if (opensBracket(tokens[index])) index = match[index];
    }
    count++;
    index++;
  }
  return count;
}

const modulePrefix = '(function (){"use strict";';
const tokensBeforeObjectLiteral = new Set("= ( , [ : ? || && ?? ||= &&= ??= ... return var let const".split(" "));
const tokensAfterMemberName = new Set("( = ; , : }".split(" "));

export function findLazyFunctions(source: string): LazyFunctionTable | null {
  if (!source.startsWith(modulePrefix)) return null;
  const tokens = tokenize(source);
  const match = matchBrackets(tokens);
  const bodyOpen = 4;
  if (tokens[bodyOpen].text !== "{" || match[bodyOpen] !== tokens.length - 2)
    throw new Error("unexpected module wrapper");

  /** `hiddenName` is bound between the function and the module: the name of the function expression or of the class. */
  const functions: (LazyFunction & { hiddenName: string | null; prefix: string; privateNames: Set<string> })[] = [];
  const namesOutside = new Map<string, number>();
  const namesInside = new Set<string>();

  const isPunctuator = (index: number, text: string) =>
    tokens[index].kind === "punctuator" && tokens[index].text === text;

  function recordOuterReferences(first: number, last: number) {
    for (let index = first; index <= last; index++)
      if (isVariableReference(tokens, index) && !namesOutside.has(tokens[index].text))
        namesOutside.set(tokens[index].text, tokens[index].start);
  }

  function findArrowExpressionEnd(arrow: number) {
    let end = arrow + 1;
    while (!closesBracket(tokens[end]) && tokens[end].text !== "," && tokens[end].text !== ";")
      end = opensBracket(tokens[end]) ? match[end] + 1 : end + 1;
    return end;
  }

  function awaitsOutsideInnerFunctions(open: number) {
    for (let index = open; index < match[open]; index++) {
      if (tokens[index].kind !== "identifier" || isPropertyName(tokens, index)) continue;
      if (tokens[index].text === "await") return true;
      if (tokens[index].text !== "async" || /^[:,;=.)\]}]/.test(tokens[index + 1].text)) continue;
      while (!isPunctuator(index, "{") && !isPunctuator(index, "=>"))
        index = opensBracket(tokens[index]) ? match[index] + 1 : index + 1;
      if (isPunctuator(index, "=>") && isPunctuator(index + 1, "{")) index++;
      index = isPunctuator(index, "{") ? match[index] : findArrowExpressionEnd(index);
    }
    return false;
  }

  /** The index of the brace that closes the function. */
  function visitFunction(
    parametersOpen: number,
    kind: LazyFunctionKind,
    prefix: string,
    hiddenName: string | null,
    isInArrowFunction = false,
  ) {
    if (tokens[parametersOpen].text !== "(") throw new Error(`expected parameters at ${tokens[parametersOpen].start}`);
    const open = match[parametersOpen] + 1;
    if (tokens[open].text !== "{") throw new Error(`expected a body at ${tokens[open].start}`);
    const close = match[open];
    if (isInArrowFunction || tokens[close].start - tokens[parametersOpen].start <= 16) {
      recordOuterReferences(parametersOpen, close);
      return close;
    }

    let containsTaggedTemplate = false;
    let containsSuper = false;
    const privateNames = new Set<string>();
    for (let inner = parametersOpen; inner <= close; inner++) {
      const { kind, text } = tokens[inner];
      if (isVariableReference(tokens, inner)) namesInside.add(text);
      else if (kind === "identifier" && text[0] === "#") privateNames.add(text);
      else if (kind === "keyword" && text === "super") containsSuper = true;
      else if (kind === "template" || kind === "templateHead") {
        const before = tokens[inner - 1];
        if (
          (before.kind === "identifier" &&
            (!keywordsBeforeExpression.has(before.text) || isPropertyName(tokens, inner - 1))) ||
          before.kind === "template" ||
          before.kind === "templateTail" ||
          before.text === ")" ||
          before.text === "]" ||
          before.text === "this" ||
          before.text === "super"
        )
          containsTaggedTemplate = true;
      }
    }
    functions.push({
      parametersStart: tokens[parametersOpen].start,
      closeBrace: tokens[close].start,
      parameterCount: countParameters(tokens, match, parametersOpen),
      kind,
      containsTaggedTemplate,
      containsSuper: containsSuper && kind !== LazyFunctionKind.Function,
      awaits: prefix === "async " && awaitsOutsideInnerFunctions(open),
      ownsCapturedNames: false,
      capturedClassName: null,
      hiddenName,
      prefix,
      privateNames,
    });
    return close;
  }

  /** Reads `async`, `*`, `get`, `set` and the name of a member of a class or of an object literal. */
  function readMemberHead(index: number) {
    const isModifier = (text: string) =>
      tokens[index].kind === "identifier" &&
      tokens[index].text === text &&
      !tokensAfterMemberName.has(tokens[index + 1].text);
    let prefix = "";
    if (isModifier("async")) ((prefix = "async "), index++);
    if (isPunctuator(index, "*")) ((prefix += "*"), index++);
    if (!prefix && (isModifier("get") || isModifier("set"))) index++;
    const name = index;
    if (isPunctuator(index, "[")) recordOuterReferences(index, (index = match[index]));
    return { prefix, name, next: index + 1 };
  }

  function findMemberEnd(index: number, close: number, separator: string) {
    while (index < close && !isPunctuator(index, separator))
      index = opensBracket(tokens[index]) ? match[index] + 1 : index + 1;
    return index;
  }

  function visitObjectLiteral(open: number) {
    const close = match[open];
    for (let index = open + 1; index < close; index++) {
      if (isPunctuator(index, "...")) {
        visitCode(index, (index = findMemberEnd(index, close, ",")));
        continue;
      }
      const { prefix, name, next } = readMemberHead(index);
      if (isPunctuator(next, "(")) {
        index = visitFunction(next, LazyFunctionKind.Method, prefix, null) + 1;
        continue;
      }
      index = findMemberEnd(next, close, ",");
      visitCode(isPunctuator(next, ":") ? next : name, index);
    }
  }

  function visitClass(keyword: number, open: number) {
    const close = match[open];
    const className = tokens[keyword + 1].kind === "identifier" ? tokens[keyword + 1] : null;
    const isDerived = tokens[keyword + (className ? 2 : 1)].text === "extends";
    const first = functions.length;
    recordOuterReferences(keyword, open);
    for (let index = open + 1; index < close; index++) {
      if (isPunctuator(index, ";")) continue;
      const isStatic = tokens[index].text === "static" && !tokensAfterMemberName.has(tokens[index + 1].text);
      if (isStatic) index++;
      if (isStatic && isPunctuator(index, "{")) {
        recordOuterReferences(index, (index = match[index]));
        continue;
      }
      const { prefix, name, next } = readMemberHead(index);
      if (!isPunctuator(next, "(")) {
        recordOuterReferences(next, (index = findMemberEnd(next, close, ";")));
        continue;
      }
      const isConstructor = !isStatic && /^["']?constructor["']?$/.test(tokens[name].text);
      const kind = !isConstructor
        ? LazyFunctionKind.Method
        : isDerived
          ? LazyFunctionKind.DerivedConstructor
          : LazyFunctionKind.BaseConstructor;
      index = visitFunction(next, kind, prefix, className?.text ?? null);
    }
    if (!className || first === functions.length) return;
    for (let index = open; index < close; index++) {
      if (tokens[index].text === className.text && isVariableReference(tokens, index)) {
        functions[first].capturedClassName = { start: className.start, length: className.text.length };
        return;
      }
    }
  }

  function visitCode(first: number, end: number) {
    let arrowBodyEnd = -1;
    for (let index = first; index < end; index++) {
      const token = tokens[index];

      if (isPunctuator(index, "=>") && tokens[index + 1].text !== "{")
        arrowBodyEnd = Math.max(arrowBodyEnd, findArrowExpressionEnd(index));
      const isInArrowFunction = index <= arrowBodyEnd;

      if (isPunctuator(index, "(")) {
        const isLoopHead = tokens[index - 1].text === "for" || tokens[index - 1].text === "await";
        const isArrowParameters = tokens[match[index] + 1].text === "=>";
        if (isLoopHead || isArrowParameters) {
          recordOuterReferences(index, (index = match[index]));
          continue;
        }
      }

      const isClassKeyword = token.kind === "keyword" && token.text === "class" && !isPropertyName(tokens, index);
      if (isPunctuator(index, "{") || token.kind === "templateHead" || isClassKeyword) {
        let open = index;
        while (tokens[open].text !== "{" && tokens[open].kind !== "templateHead")
          open = opensBracket(tokens[open]) ? match[open] + 1 : open + 1;
        if (isInArrowFunction || tokens[open].kind === "templateHead") recordOuterReferences(index, match[open]);
        else if (isClassKeyword) visitClass(index, open);
        else if (tokensBeforeObjectLiteral.has(tokens[index - 1].text)) visitObjectLiteral(open);
        else recordOuterReferences(index, match[open]);
        index = match[open];
        continue;
      }

      if (token.kind === "keyword" && token.text === "function" && !isPropertyName(tokens, index)) {
        let cursor = index + 1;
        const isGenerator = tokens[cursor].text === "*";
        if (isGenerator) cursor++;
        const isAsync = tokens[index - 1].kind === "identifier" && tokens[index - 1].text === "async";
        const name = tokens[cursor].text === "(" ? null : tokens[cursor++];
        const previous = tokens[index - (isAsync ? 2 : 1)];
        const isDeclaration =
          previous.text === ";" || previous.text === "}" || previous.text === "{" || previous.kind === "string";
        if (name && isDeclaration) recordOuterReferences(cursor - 1, cursor - 1);
        index = visitFunction(
          cursor,
          LazyFunctionKind.Function,
          (isAsync ? "async " : "") + (isGenerator ? "*" : ""),
          name && !isDeclaration ? name.text : null,
          isInArrowFunction,
        );
        continue;
      }

      recordOuterReferences(index, index);
    }
  }

  visitCode(bodyOpen + 1, match[bodyOpen]);

  if (!functions.length) return null;
  const captured = [...namesOutside].filter(([name]) => namesInside.has(name));
  const isHidden = (fn: (typeof functions)[number]) => captured.some(([name]) => name === fn.hiddenName);
  const owner = functions.find(fn => !isHidden(fn)) ?? functions[0];
  owner.ownsCapturedNames = true;
  if (isHidden(owner)) {
    const second = functions.find(fn => fn.hiddenName !== owner.hiddenName);
    if (second) second.ownsCapturedNames = true;
  }

  for (const fn of functions) {
    const text = source.slice(fn.parametersStart, fn.closeBrace + 1).replaceAll("@", "$");
    const isConstructor = fn.kind >= LazyFunctionKind.BaseConstructor;
    const fields = [...fn.privateNames].map(name => name + ";").join("");
    let parsed: Function;
    try {
      parsed = new Function(
        `return class extends Object { ${fields} ${isConstructor ? "constructor" : fn.prefix + "method"}${text} }`,
      )();
    } catch (error) {
      throw new Error(`lazy function at ${fn.parametersStart} does not parse on its own: ${error}`);
    }
    const { length } = isConstructor ? parsed : parsed.prototype.method;
    if (length !== fn.parameterCount)
      throw new Error(`lazy function at ${fn.parametersStart} has ${length} parameters, not ${fn.parameterCount}`);
  }

  return {
    capturedNames: captured.map(([name, start]) => ({ start, length: name.length })).sort((a, b) => a.start - b.start),
    functions: functions.map(({ hiddenName, prefix, privateNames, ...fn }) => fn),
  };
}

export function encodeLazyFunctionTable(table: LazyFunctionTable | null): number[] {
  const bytes: number[] = [];
  if (!table) return bytes;
  const writeVarint = (value: number) => {
    if (value < 0) throw new Error("negative value in the lazy function table");
    for (; value >= 0x80; value >>>= 7) bytes.push((value & 0x7f) | 0x80);
    bytes.push(value);
  };
  const writeNames = (names: Name[]) => {
    writeVarint(names.length);
    let previous = 0;
    for (const { start, length } of names) {
      writeVarint(start - previous);
      writeVarint(length);
      previous = start;
    }
  };
  writeNames(table.capturedNames);
  writeVarint(table.functions.length);
  let previous = 0;
  for (const fn of table.functions) {
    writeVarint(fn.parametersStart - previous);
    writeVarint(fn.closeBrace - fn.parametersStart);
    writeVarint(
      (fn.parameterCount << 7) |
        (fn.awaits ? 64 : 0) |
        (fn.kind << 4) |
        (fn.capturedClassName ? 8 : 0) |
        (fn.ownsCapturedNames ? 4 : 0) |
        (fn.containsSuper ? 2 : 0) |
        (fn.containsTaggedTemplate ? 1 : 0),
    );
    if (fn.capturedClassName) writeNames([fn.capturedClassName]);
    previous = fn.closeBrace;
  }
  return bytes;
}
