// What `node` runs when it is not given a file to run.
// https://github.com/nodejs/node/tree/v26.12.1/lib/internal/main
const getOptionValue: (name: string) => any = $bindgen("node_options_binding.bind.ts", "getOptionValue");

// Mirrors `NodeMain` in src/jsc/VirtualMachine.rs.
const enum NodeMain {
  Eval,
  Stdin,
  Check,
  CheckStdin,
  BuildSnapshot,
  Snapshot,
}

let checker: Function;
function syntax() {
  const syntax = require("internal/main/syntax");
  syntax.setChecker(checker);
  return syntax;
}
function slowPath() {
  syntax();
  return require("internal/main/eval_module");
}

function tryGetCwd(): string {
  try {
    return process.cwd();
  } catch {
    return require("node:path").dirname(process.execPath);
  }
}

function evalScript(name: string, source: string, print: boolean, mayBeTypeScript: boolean) {
  const { Script } = $cpp("NodeVM.cpp", "Bun::createNodeVMBinding") as typeof import("node:vm");
  const Module = require("node:module");
  const cwd = tryGetCwd();
  const module = new Module(name);
  const separator = process.platform === "win32" ? "\\" : "/";
  module.filename = cwd.endsWith(separator) ? cwd + name : cwd + separator + name;
  module.paths = Module._nodeModulePaths(cwd);

  const importFromCwd = { __proto__: null };
  const compile = (body: string) =>
    new Script(body, {
      filename: name,
      importModuleDynamically(specifier, _, attributes, phase = "evaluation") {
        if (importFromCwd[phase] === undefined) {
          const importer = new Module(name);
          importer._compile(
            `module.exports = (specifier, options) => import${phase === "evaluation" ? "" : "." + phase}(specifier, options);`,
            `${module.filename}-wrapper`,
          );
          importFromCwd[phase] = importer.exports;
        }
        return importFromCwd[phase](specifier, { with: attributes });
      },
    });
  const compileScript = (body: string) =>
    body.includes("Bun") || body.includes("onmessage") || body.includes("onerror")
      ? require("internal/util/syntax_error").compileShadowingBunGlobals(body, name, compile)
      : compile(body);

  let script;
  try {
    script = compileScript(source);
  } catch (originalError: any) {
    const { evalModule, recoverFromSyntaxError } = slowPath();
    script = recoverFromSyntaxError(originalError, name, source, mayBeTypeScript, compileScript);
    if (script === undefined) return evalModule(source, print, mayBeTypeScript);
  }

  const global = globalThis as any;
  const originalModule = global.module;
  global.__filename = name;
  module._compile(
    "globalThis.module = module; globalThis.exports = exports; globalThis.__dirname = __dirname; globalThis.require = require;",
    `${name}-wrapper`,
  );
  const globalConsole = console;
  const result = script.runInThisContext({ displayErrors: true });
  if (print) {
    const { log } = globalConsole;
    const printResult = () => log(result);
    process.on("exit", printResult);
    process.once("beforeExit", () => {
      printResult();
      process.off("exit", printResult);
    });
  }
  if (originalModule !== undefined) global.module = originalModule;
}

function evaluate(name: string, code: string) {
  const print = getOptionValue("--print");
  const inputType = getOptionValue("--input-type");
  const tsEnabled = getOptionValue("--strip-types");
  if (tsEnabled && inputType.endsWith("-typescript")) code = slowPath().stripTypes(code);
  if (inputType === "module" || (inputType === "module-typescript" && tsEnabled)) {
    return slowPath().evalModule(code, print, false);
  }
  // The identifier stays the module, not WebCrypto.
  if (name === "[eval]" && code.includes("crypto") && new RegExp("\\bcrypto\\b").test(code)) {
    code = print
      ? 'let crypto=require("node:crypto");{' + code + "}"
      : "(crypto=>{{" + code + "}})(require('node:crypto'))";
  }
  return evalScript(name, code, print, tsEnabled && !inputType.startsWith("commonjs"));
}

function main(mode: NodeMain, checkSyntaxNatively: Function) {
  const source: string = (process as any)._eval ?? "";
  if (mode === NodeMain.BuildSnapshot) return require("internal/v8/startup_snapshot").runBuilder(source);
  if (mode === NodeMain.Snapshot) return require("internal/v8/startup_snapshot").runDeserializeMain();
  checker = checkSyntaxNatively;
  switch (mode) {
    case NodeMain.Eval:
      return evaluate("[eval]", source);
    case NodeMain.Stdin:
      return evaluate("[stdin]", source);
    case NodeMain.Check: {
      process.argv[1] = require("node:path").resolve(process.argv[1]);
      const filename = require("node:module")._resolveFilename(process.argv[1]);
      return syntax().checkSyntax(require("node:fs").readFileSync(filename, "utf8"), filename);
    }
    case NodeMain.CheckStdin:
      return syntax().checkSyntax(source, "[stdin]");
  }
}

export default main;
