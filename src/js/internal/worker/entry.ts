// The end of https://github.com/nodejs/node/blob/v26.12.1/lib/internal/main/worker_thread.js
// and what it calls of lib/internal/process/execution.js.
const { evaluateModule, evaluateScript, getScript } = require("internal/worker/bootstrap");
const { getOptionValue } = require("internal/options");
const { compileAroundGlobalsOfBun, rewordSyntaxError } = require("internal/util/syntax_error");
const path = require("node:path");

const mimeTypeOfDataURL = $bindgen("node_util_binding.bind.ts", "mimeTypeOfDataURL");
const bodyOfDataURL = $bindgen("node_util_binding.bind.ts", "bodyOfDataURL");

const commonJSGlobalIsMissing = new RegExp("^(require|module|exports|__filename|__dirname) is not defined$");

function stripTypes(source: string): string {
  return require("internal/modules/typescript").stripTypeScriptModuleTypes(source, "[eval]");
}

function compileScript(filename: string, source: string, importModuleDynamically) {
  const { Script } = require("node:vm");
  try {
    return compileAroundGlobalsOfBun(source, filename, text => new Script(text, { filename, importModuleDynamically }));
  } catch (error: any) {
    rewordSyntaxError(error);
    throw error;
  }
}

function runModule(key: string, source: string, url?: string) {
  return evaluateModule(key, source, url).$then(undefined, (error: any) => {
    if (error instanceof SyntaxError) {
      rewordSyntaxError(error);
    } else if (error instanceof ReferenceError && commonJSGlobalIsMissing.test(error.message)) {
      error.message += error.message.startsWith("require ")
        ? " in ES module scope, you can use import instead"
        : " in ES module scope";
    }
    throw error;
  });
}

function runEval(source: string, blobURL: string) {
  const name = "[worker eval]";
  const cwd = process.cwd();
  const inputType = getOptionValue("--input-type");
  const stripsTypes = getOptionValue("--strip-types");
  if (inputType === "module") return runModule(path.join(cwd, "[eval1]"), source);

  Object.defineProperty(process, "_eval", { __proto__: null, configurable: true, enumerable: true, value: source });
  if (inputType === "module-typescript" && stripsTypes) {
    return runModule(path.join(cwd, "[eval1]"), stripTypes(source));
  }

  const Module = require("node:module");
  let importFromCwd;
  function importModuleDynamically(specifier: string, _script: unknown, attributes: object) {
    if (importFromCwd === undefined) {
      const importer = new Module(name);
      importer._compile(
        "module.exports = (specifier, options) => import(specifier, options);",
        path.join(cwd, `${name}-wrapper`),
      );
      importFromCwd = importer.exports;
    }
    return importFromCwd(specifier, { with: attributes });
  }

  let script;
  if (inputType === "commonjs-typescript" && stripsTypes) {
    script = compileScript(name, stripTypes(source), importModuleDynamically);
  } else {
    try {
      script = compileScript(name, source, importModuleDynamically);
    } catch (error) {
      // The loader takes whatever Node.js detects as a module or as TypeScript.
      if (inputType === "" && getOptionValue("--experimental-detect-module")) return evaluateModule(blobURL);
      if (inputType === "commonjs" || !stripsTypes) throw error;
      let stripped;
      try {
        stripped = stripTypes(source);
      } catch {
        throw error;
      }
      script = compileScript(name, stripped, importModuleDynamically);
    }
  }

  const evalModule = new Module(name);
  evalModule.filename = path.join(cwd, name);
  evalModule.paths = Module._nodeModulePaths(cwd);
  (globalThis as any).__filename = name;
  evalModule._compile(
    `globalThis.module = module;
globalThis.exports = exports;
globalThis.__dirname = __dirname;
globalThis.require = require;`,
    `${name}-wrapper`,
  );
  script.runInThisContext();
}

function runDataURL(url: string) {
  const { href } = new URL(url);
  const essence = mimeTypeOfDataURL(href)?.split(";", 1)[0];
  if (essence === "text/javascript" || essence === "application/javascript") {
    return runModule(url, new TextDecoder().decode(bodyOfDataURL(href)));
  }
  if (essence === undefined || essence === "text/plain") {
    require("internal/modules/defaults").throwUnknownModuleFormat(url, null);
  }
  return evaluateModule(url);
}

// The type of the Worker says how its script runs, whatever the file is called.
function runWebWorker({ filename, url, source, type }) {
  const isFile = source === undefined;
  if (isFile) source = require("node:fs").readFileSync(filename, "utf8");
  if (type === "classic") return evaluateScript(source, url);
  if (!isFile) return runModule(url, source, url);
  if (getOptionValue("--strip-types") && [".ts", ".mts", ".cts"].includes(path.extname(filename))) {
    source = require("internal/modules/typescript").stripTypeScriptModuleTypes(source, filename, url);
  }
  return runModule(filename + new URL(url).search, source, url);
}

export default function run() {
  const script = getScript();
  if (script.kind === "web") return runWebWorker(script as any);
  return script.kind === "classic" ? runEval(script.source, script.filename) : runDataURL(script.filename);
}
