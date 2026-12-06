// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/modules/typescript.js
const { validateObject, validateOneOf, validateString } = require("internal/validators");
const { emitExperimentalWarning, kEmptyObject } = require("internal/shared");

const strip = $bindgen("node_module_binding.bind.ts", "stripTypeScriptTypes");

function processTypeScriptCode(code: string, filename?: string) {
  const { text, isInvalid, isUnsupported, startLine, snippet } = strip(code);
  if (isInvalid || isUnsupported) {
    const error = isInvalid ? $ERR_INVALID_TYPESCRIPT_SYNTAX(text) : $ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX(text);
    error.stack = `${filename}:${startLine}\n${snippet}\n${error.stack!.replace("SyntaxError:", `SyntaxError [${error.code}]:`)}`;
    throw error;
  }
  return filename ? `${text}\n\n//# sourceURL=${filename}` : text;
}

function stripTypeScriptTypes(code, options = kEmptyObject) {
  emitExperimentalWarning("stripTypeScriptTypes");
  validateString(code, "code");
  validateObject(options, "options");

  const { sourceMap = false, sourceUrl = "", mode = "strip" } = options;
  validateOneOf(mode, "options.mode", ["strip"]);
  validateString(sourceUrl, "options.sourceUrl");
  validateOneOf(sourceMap, "options.sourceMap", [false, undefined]);

  return processTypeScriptCode(code, sourceUrl);
}

function stripTypeScriptTypesForCoverage(code) {
  validateString(code, "code");
  return processTypeScriptCode(code);
}

function stripTypeScriptModuleTypes(source: string, filename: string, sourceURL?: string) {
  if (filename.replaceAll("\\", "/").includes("/node_modules/")) {
    throw $ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING(
      `Stripping types is currently unsupported for files under node_modules, for "${filename}"`,
    );
  }
  return processTypeScriptCode(source, sourceURL ?? filename);
}

export default {
  processTypeScriptCode,
  stripTypeScriptModuleTypes,
  stripTypeScriptTypes,
  stripTypeScriptTypesForCoverage,
};
