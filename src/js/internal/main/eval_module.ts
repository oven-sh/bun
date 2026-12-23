// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/process/execution.js
const { getOptionValue } = require("internal/options");
const { checkModuleSyntax, containsModuleSyntax, withV8Message, stripTypes } = require("internal/main/syntax");

function shouldUseModuleEntryPoint(name: string, body: string) {
  return (
    getOptionValue("--experimental-detect-module") &&
    getOptionValue("--input-type") === "" &&
    containsModuleSyntax(body, name)
  );
}

function isTypeScriptError(error: any) {
  return error.code === "ERR_INVALID_TYPESCRIPT_SYNTAX" || error.code === "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX";
}

function evalModule(source: string, print: boolean, mayBeTypeScript: boolean) {
  const path = Bun.main.slice(0, Bun.main.lastIndexOf("[")) + "[eval1]";
  if (print) throw $ERR_EVAL_ESM_CANNOT_PRINT("--print cannot be used with ESM input");
  const url = require("internal/modules/defaults").keyToURL(path);
  try {
    checkModuleSyntax(source, url);
  } catch (originalError: any) {
    if (!mayBeTypeScript) throw originalError;
    try {
      checkModuleSyntax((source = stripTypes(source)), url);
    } catch (tsError: any) {
      if (!isTypeScriptError(tsError)) throw tsError;
      originalError.stack = `${tsError.message}\n\n${originalError.stack}`;
      throw originalError;
    }
  }
  const { evaluateModule } = $cpp("ModuleHooks.cpp", "Bun::createEvaluateSourceBinding") as any;
  return evaluateModule(path, source).$then(undefined, (error: any) => {
    const scopedMessage = require("internal/util/syntax_error").getModuleScopeErrorMessage(error);
    if (scopedMessage !== undefined) {
      const { message, stack } = error;
      error.message = scopedMessage;
      error.stack = stack.replace(message, () => scopedMessage);
    }
    throw error;
  });
}

/** `undefined` for a module. */
function recoverFromSyntaxError(originalError, name: string, source: string, mayBeTypeScript: boolean, compileScript) {
  if (shouldUseModuleEntryPoint(name, source)) return;
  withV8Message(originalError);
  if (!mayBeTypeScript) throw originalError;
  try {
    const stripped = stripTypes(source);
    if (!shouldUseModuleEntryPoint(name, stripped)) return compileScript(stripped);
  } catch (tsError: any) {
    if (!isTypeScriptError(tsError)) throw withV8Message(tsError);
    const lines = originalError.stack.split("\n");
    lines.splice(3, 0, tsError.message);
    originalError.stack = lines.join("\n");
    throw originalError;
  }
}

export default { evalModule, recoverFromSyntaxError, stripTypes };
