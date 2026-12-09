"use strict";
// What loading modules needs once in a while
const errors = require("internal/errors");
const [REQUIRE, REQUIRE_RESOLVE] = [3, 4];

const isPath = name => /^(\.\.?(\/|$)|\/|$)/.test(name);
const packageOf = name => /^(@[^/]*\/)?[^/]*/.exec(name)[0];

exports.notFound = function (specifier, referrer, asker) {
  const importKind = asker === REQUIRE ? "require-call" : asker === REQUIRE_RESOLVE ? "require-resolve" : "import-statement";
  const about = { specifier, referrer, importKind };
  if (asker !== REQUIRE_RESOLVE && specifier.startsWith("node:"))
    return errors.resolveMessage({ ...about, message: `No such built-in module: ${specifier}`, code: "ERR_UNKNOWN_BUILTIN_MODULE" });
  const what = `${isPath(specifier) || specifier.includes("/") ? "module" : "package"} '${specifier}'`;
  const isKnown = referrer !== "" && referrer !== "bun:main";
  if (referrer === "bun:main" && asker < REQUIRE)
    return errors.resolveMessage({ ...about, message: `Module not found '${specifier}'`, code: "ERR_MODULE_NOT_FOUND" });
  if (asker >= REQUIRE) {
    const message = `Cannot find module '${specifier}'` + (isKnown ? "\nRequire stack:\n- " + referrer : "");
    return errors.resolveMessage({ ...about, message, code: "MODULE_NOT_FOUND", requireStack: isKnown ? [referrer] : [], what });
  }
  const named = isPath(specifier) ? `module '${specifier}'` : `package '${packageOf(specifier)}'`;
  const message = isKnown ? `Cannot find ${named} imported from ${referrer}` : `Cannot find ${what} from '${referrer}'`;
  return errors.resolveMessage({ ...about, message, code: "ERR_MODULE_NOT_FOUND", what });
};

exports.noPreload = name => errors.buildMessage(`preload not found: ${JSON.stringify(name)}`);

const DOCUMENTS = { __proto__: null, toml: "TOML", yaml: "YAML", yml: "YAML", xml: "XML", jsonc: "JSON", json5: "JSON5" };

exports.notCompiled = function (path, isRequire, runsInPlace) {
  const why = runsInPlace
    ? "it wasn't compiled with the program, and --aot only runs code that was. Import the file by a constant path, or add --aot-allow-code-from-disk."
    : "it isn't in this executable, which only runs code that was compiled into it. Pass the file to bun compile as another entry point, or build with --aot-allow-code-from-disk.";
  return binding.coded(new Error(`Cannot load '${path}': ${why}`), isRequire ? "MODULE_NOT_FOUND" : "ERR_MODULE_NOT_FOUND");
};

exports.compiledOnce = function (path, isRequire) {
  const why = "it's compiled into this executable, and a compiled module can't be loaded a second time (for example into a Bun.ModuleGraph).";
  return binding.coded(new Error(`Cannot load '${path}': ${why}`), isRequire ? "MODULE_NOT_FOUND" : "ERR_MODULE_NOT_FOUND");
};

const DIFFERS = " (bun compile differs from bun run here: https://bun.com/docs/compiler/compatibility)";

exports.keptInside = function (path, isRequire, isAllowed) {
  const why = isAllowed
    ? "code that is loaded from disk can't import files that were compiled into this executable. Pass it what it needs as arguments or globals."
    : "this executable can't load a module from a dynamic path. Pass the file to bun compile as another entry point.";
  return binding.coded(new Error(`Cannot load '${path}': ${why}${DIFFERS}`), isRequire ? "MODULE_NOT_FOUND" : "ERR_MODULE_NOT_FOUND");
};

exports.boundForGood = path =>
  new Error(`Cannot replace '${path}' in require.cache: imports in this executable were resolved at build time, so the module loader can't be patched.${DIFFERS}`);

exports.refused = function (file, told, isRequire) {
  const [kind, line, column, offset, length, ...words] = told.split(" "), message = words.join(" ");
  if (kind === "SyntaxError") return new SyntaxError(message);
  if (kind === "ResolveMessage") return exports.notFound(file, file, isRequire ? REQUIRE : 0);
  return errors.buildMessage(message, { lineText: "", file, namespace: "file", line: +line, column: +column, length: +length, offset: +offset });
};

exports.notRead = function (path) {
  try {
    if (binding.fs().statSync(path).size >= 2 ** 31) {
      const kind = DOCUMENTS[path.slice(path.lastIndexOf(".") + 1)];
      const position = { lineText: "", file: path, namespace: "file", line: -1, column: -1, length: 0, offset: 0 };
      return errors.buildMessage(`${kind ? kind + " document" : "File"} is too large to parse (2 GiB maximum)`, position);
    }
    binding.fs().readFileSync(path);
  } catch (e) {
    const [, text] = require("util").getSystemErrorMap().get(e.errno) ?? [];
    return errors.buildMessage(`Could not read "${path}": ${text[0].toUpperCase()}${text.slice(1)} (${e.code})`);
  }
  return errors.buildMessage(`Could not read "${path}"`);
};

exports.quoted = JSON.stringify;

exports.serve = function (options) {
  const server = Bun.serve(options);
  console.debug(`Started ${server.development ? "development " : ""}server: ${server.protocol}://${server.hostname}:${server.port}`);
};

exports.newPage = path => binding.translated().newPage(path);

exports.serveLater = function (namespace, serve) {
  if (typeof namespace.then === "function") namespace.then(value => serve(value?.default), reportError);
  else serve(namespace.default);
};

const ask = (what, url) => require("internal/object-urls")[what](url.replace(/[?#].*/, ""));
exports.hasBlob = url => ask("has", url);
exports.nameToGoBy = url => ask("nameToGoBy", url);

function unescaped(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return require("querystring").unescape(text);
  }
}

exports.textOfURL = function (url) {
  if (url.startsWith("blob:")) return ask("textOf", url);
  const comma = url.indexOf(",");
  const text = url.includes("%", comma) ? unescaped(url.slice(comma + 1)) : url.slice(comma + 1);
  if (!/; *base64\s*$/i.test(url.slice(0, comma))) return text;
  if (/^[\w+/-]*={0,2}$/.test(text) && text.replace(/=+$/, "").length % 4 !== 1) return Buffer.from(text, "base64").toString();
  throw errors.buildMessage(`Could not decode the data URL "${url}": Base64DecodeError`, null);
};

exports.isFileBehind = url => url.startsWith("blob:") && binding.net().placeOf(ask("resolve", url)) !== undefined;

exports.testModuleFor = path => (binding.hasTranslatedTests ? require("internal/bindings").bound("jest.jest")(path) : require("bun:test"));

exports.invalidValue = (name, value, reason) => errors.ERR_INVALID_ARG_VALUE(name, value, reason);

exports.urlFrom = function (specifier, from) {
  const { URL, pathToFileURL } = require("internal/whatwg-url");
  const base = from.startsWith("file://") ? from : pathToFileURL(from).href;
  if (!URL.canParse(base)) throw new TypeError("`parent` is not a valid Filepath / URL");
  return new URL(specifier, base).href;
};
