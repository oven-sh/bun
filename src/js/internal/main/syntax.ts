const { getOptionValue } = require("internal/options");

// Mirrors `Goal` in src/jsc/bindings/NodeCommandLine.cpp.
const enum Goal {
  FunctionBody,
  CommonJS,
  Module,
}

let checkSyntaxNatively: (source: string, name: string, goal: Goal) => void;

const moduleOnlySyntaxPattern = new RegExp(
  "import call expects|(keyword|token) 'export'|import\\.meta is only valid| outside a module$",
);

function withV8Message(error: any) {
  require("internal/util/syntax_error").rewordSyntaxError(error);
  return error;
}

function compile(source: string, name: string, goal: Goal) {
  try {
    checkSyntaxNatively(withoutHashbang(source), name, goal);
  } catch (error) {
    throw withV8Message(error);
  }
}

function containsModuleSyntax(source: string, name: string, goal = Goal.FunctionBody) {
  try {
    checkSyntaxNatively(withoutHashbang(source), name, goal);
    return false;
  } catch (error: any) {
    if (moduleOnlySyntaxPattern.test(error?.message)) return true;
  }
  try {
    checkSyntaxNatively(source, name, Goal.Module);
    return true;
  } catch {
    return false;
  }
}

function withoutHashbang(source: string) {
  return source.startsWith("#!") ? "//" + source.slice(2) : source;
}

function stripTypes(source: string, name = "[eval]"): string {
  return require("internal/modules/typescript").processTypeScriptCode(source, name);
}

function checkSyntax(source: string, filename: string) {
  let format;
  if (filename === "[stdin]") {
    format = getOptionValue("--input-type") === "module" ? "module" : "commonjs";
  } else {
    const url = require("node:url").pathToFileURL(filename).href;
    ({ format } = require("internal/modules/defaults").defaultResolve(url, {}));
  }
  if (format === "module-typescript" || format === "commonjs-typescript" || format === "typescript") {
    source = stripTypes(source, filename);
    format = format === "typescript" ? undefined : format.slice(0, -"-typescript".length);
  }
  if (format == null && containsModuleSyntax(source, filename, Goal.CommonJS)) format = "module";
  compile(source, filename, format === "module" ? Goal.Module : Goal.CommonJS);
}

export default {
  setChecker(checker) {
    checkSyntaxNatively = checker;
  },
  checkSyntax,
  checkCommonJSSyntax: (source: string, name: string) => compile(source, name, Goal.CommonJS),
  checkModuleSyntax: (source: string, name: string) => compile(source, name, Goal.Module),
  containsModuleSyntax,
  withV8Message,
  stripTypes,
};
