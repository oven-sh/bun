// Input of the REPL can replace these.
const RegExpPrototypeExec = RegExp.prototype.exec;
const RegExpPrototypeSymbolReplace: (this: RegExp, string: string, replaceValue: string) => string =
  RegExp.prototype[Symbol.replace];
const StringPrototypeReplaceAll: (this: string, searchValue: string, replacer: () => string) => string =
  String.prototype.replaceAll;

const syntaxErrorMessages: [v8: string, jsc: RegExp][] = [
  ["Cannot use import statement outside a module", /^.*import call expects .*$/s],
  ["Unexpected token 'export'", /^.*export declarations? .*$/is],
  ["Missing initializer in const declaration", /^.*const declared variable .* must have an initializer.*$/s],
  ["Unexpected end of input", /^Unexpected end of script.*$/s],
  ["Unexpected identifier $1", /^Unexpected identifier ('.+?')(?:\. .*)?$/s],
  ["Unexpected identifier '$1'", /^Unexpected private name (\S+?)(?:\. .*)?$/s],
  ["Unexpected token $1", /^Unexpected (?:token|keyword) ('.+?')(?:\. .*)?$/s],
  ["Unexpected number", /^Unexpected number '.*$/s],
  ["Unexpected string", /^Unexpected string literal .*$/s],
  ["Unexpected strict mode reserved word", /^Unexpected use of reserved word '.+?' in strict mode.*$/s],
  ["Unexpected reserved word", /^Unexpected use of reserved word .*$/s],
  [
    "Invalid or unexpected token",
    /^(?:Unexpected EOF|Invalid character|Unrecognized token|No identifiers allowed directly after numeric).*$/s,
  ],
  ["Invalid regular expression: missing /", /^Unterminated regular expression literal .*$/s],
  ["Illegal return statement", /^Return statements are only valid inside functions.*$/s],
  ["Illegal break statement", /^'break' is only valid inside .*$/s],
  ["Illegal continue statement: no surrounding iteration statement", /^'continue' is only valid inside .*$/s],
  ["Undefined label $1", /^Cannot use the undeclared label ('.+').*$/s],
  [
    "Identifier $1 has already been declared",
    /^(?:Cannot declare .* (?:twice|that shadows .* variable)|Can't create duplicate variable.*?):? ('.+?').*$/s,
  ],
  [
    "Duplicate parameter name not allowed in this context",
    /^Cannot declare a parameter named .* already been declared.*$/s,
  ],
  [
    "Unexpected eval or arguments in strict mode",
    /^Cannot (?:modify|declare|name) .*'(?:eval|arguments)' in strict mode.*$/s,
  ],
  ["Delete of an unqualified identifier in strict mode.", /^Cannot delete unqualified property .*$/s],
  ["Strict mode code may not include a with statement", /^'with' statements are not valid in strict mode.*$/s],
  ["Octal literals are not allowed in strict mode.", /^Decimal integer literals with a leading zero .*$/s],
  [
    "In strict mode code, functions can only be declared at top level or inside a block.",
    /^Function declarations are only allowed inside blocks? .* in strict mode.*$/s,
  ],
  [
    "Invalid left-hand side expression in prefix operation",
    /^(?:The prefix-(?:in|de)crement|Prefix (?:\+\+|--)) operator .*$/s,
  ],
  ["Invalid left-hand side expression in postfix operation", /^Postfix (?:\+\+|--) operator applied to value .*$/s],
  ["Invalid left-hand side in assignment", /^Left (?:hand )?side of (?:assignment|operator '.+?') .*$/s],
];

/** Words a syntax error of JSC the way V8 does. */
function rewordSyntaxError(error: Error) {
  const { message, stack } = error;
  if (typeof message !== "string") return;
  for (let i = 0; i < syntaxErrorMessages.length; i++) {
    const { 0: v8, 1: jsc } = syntaxErrorMessages[i];
    if (RegExpPrototypeExec.$call(jsc, message) === null) continue;
    const reworded = RegExpPrototypeSymbolReplace.$call(jsc, message, v8);
    error.message = reworded;
    error.stack =
      stack && StringPrototypeReplaceAll.$call(stack, `SyntaxError: ${message}`, () => `SyntaxError: ${reworded}`);
    return;
  }
}

const missingCommonJSGlobalPattern = new RegExp("^(require|module|exports|__filename|__dirname) is not defined$");

/** What the message becomes if `error` is a module's use of a global of CommonJS. */
function getModuleScopeErrorMessage(error: unknown) {
  if (!(error instanceof ReferenceError && missingCommonJSGlobalPattern.test(error.message))) return undefined;
  const { message } = error;
  return `${message} in ES module scope${message.startsWith("require ") ? ", you can use import instead" : ""}`;
}

function explainMissingCommonJSGlobal(error: any) {
  const scopedMessage = getModuleScopeErrorMessage(error);
  if (scopedMessage === undefined) return;
  const { message, stack } = error;
  Reflect.set(error, "message", scopedMessage);
  if (typeof stack === "string") Reflect.set(error, "stack", stack.replace(message, scopedMessage));
}

function compiles(source: string, compile: (source: string) => unknown) {
  try {
    compile(source);
    return true;
  } catch {
    return false;
  }
}

function declares(source: string, name: string, compile: (source: string) => unknown) {
  return source.includes(name) && !compiles(`${source}\n;let ${name}`, compile);
}

/** Whether `eval(source)` runs the source in the scope of the call: only the original function does. */
function hasDirectEval() {
  try {
    // oxlint-disable-next-line no-eval
    const evaluate = globalThis.eval;
    return (
      evaluate.name === "eval" &&
      Function.prototype.toString.$call(evaluate).endsWith("{ [native code] }") &&
      !$isProxyObject(evaluate) &&
      // oxlint-disable-next-line no-new-func
      new Function("local", 'return eval("local")')(evaluate) === evaluate
    );
  } catch {
    return false;
  }
}

/** For a script that runs in the global scope. Node.js has none of these globals, so the names are the script's to declare. */
function compileShadowingBunGlobals<Script>(source: string, name: string, compile: (source: string) => Script) {
  const script = compile(source);
  for (const global of ["onmessage", "onerror"]) {
    if (declares(source, global, compile)) delete globalThis[global];
  }
  if (!declares(source, "Bun", compile)) return script;
  // Built-in modules read the global `Bun`. A `var` of the name stores to the parameter of a catch clause; a function can't.
  if (!hasDirectEval()) {
    const directive = compiles(`${source}\n;with ({});`, compile) ? "" : '"use strict"; ';
    const block = source.startsWith("#!") ? "//" + source.slice(2) : source;
    try {
      return compile(`${directive}try { throw undefined; } catch (Bun) {{ ${block}\n}}`);
    } catch {
      // A `var` and a function of one name are allowed in a script and not in a block. A function has no completion value.
      return compile(`(() => { ${block}\n})()`);
    }
  }
  const evaluate = `eval(${JSON.stringify(`${source}\n//# sourceURL=${name.replaceAll(" ", "%20")}`)})`;
  return compile(
    new RegExp("\\bfunction[\\s*]+Bun\\b").test(source)
      ? `(() => ${evaluate})()`
      : `try { throw undefined; } catch (Bun) { ${evaluate}; }`,
  );
}

export default {
  compileShadowingBunGlobals,
  explainMissingCommonJSGlobal,
  getModuleScopeErrorMessage,
  rewordSyntaxError,
};
