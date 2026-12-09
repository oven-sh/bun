// From Bun's src/js/internal/validators by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $natives } = require("internal/node-natives");
var kept_internal_bun_url, kept_path, kept_util_types;
var { hideFromStack } = require("internal/bun/shared"), RegExpPrototypeExec = RegExp.prototype.exec, ArrayIsArray = Array.isArray, StringPrototypeIncludes = String.prototype.includes, { isToken } = binding;
function checkIsHttpToken(val) {
  return isToken(val);
}
var linkValueRegExp = /^(?:<[^>]*>)(?:\s*;\s*[^;"\s=]+(?:=(")?[^;"\s]*\1)?)*$/, linkValueForbiddenCharsRegExp = /[\r\n]/;
function validateLinkHeaderFormat(value, name) {
  if (typeof value > "u" || !RegExpPrototypeExec.call(linkValueRegExp, value) || RegExpPrototypeExec.call(linkValueForbiddenCharsRegExp, value) !== null)
    throw $ERR_INVALID_ARG_VALUE(name, value, 'must be an array or string of format "</styles.css>; rel=preload; as=style"');
}
function validateLinkHeaderValue(hints) {
  if (typeof hints === "string")
    return validateLinkHeaderFormat(hints, "hints"), hints;
  else if (ArrayIsArray(hints)) {
    let hintsLength = hints.length, result = "";
    if (hintsLength === 0)
      return result;
    for (let i = 0;i < hintsLength; i++) {
      let link = hints[i];
      if (validateLinkHeaderFormat(link, "hints"), result += link, i !== hintsLength - 1)
        result += ", ";
    }
    return result;
  }
  throw $ERR_INVALID_ARG_VALUE("hints", hints, 'must be an array or string of format "</styles.css>; rel=preload; as=style"');
}
function validateString(value, name) {
  if (typeof value !== "string")
    throw $ERR_INVALID_ARG_TYPE(name, "string", value);
}
function validateStringWithoutNullBytes(value, name) {
  if (validateString(value, name), StringPrototypeIncludes.call(value, "\x00"))
    throw $ERR_INVALID_ARG_VALUE(name, value, "must be a string without null bytes");
}
function validateFunction(value, name) {
  if (typeof value !== "function")
    throw $ERR_INVALID_ARG_TYPE(name, "function", value);
}
function validateBoolean(value, name) {
  if (typeof value !== "boolean")
    throw $ERR_INVALID_ARG_TYPE(name, "boolean", value);
}
function getValidatedPath(p) {
  if (typeof p !== "string") {
    let path = ((kept_internal_bun_url ??= require.toKeep("internal/bun/url")) ?? require("internal/bun/url")).toPathIfFileURL(p);
    if (typeof path !== "string")
      throw $ERR_INVALID_ARG_TYPE("path", "string or URL", p);
    return path;
  }
  if (p.startsWith("file:"))
    return Bun.fileURLToPath(p);
  return ((kept_path ??= require.toKeep("path")) ?? require("path")).resolve(p);
}
function throwIfNullBytesInFileName(filename) {
  if (filename.indexOf("\x00") !== -1)
    throw $ERR_INVALID_ARG_VALUE("path", "string without null bytes", filename);
}
function getValidatedFsPath(p, propName = "path") {
  if (typeof p !== "string")
    p = ((kept_internal_bun_url ??= require.toKeep("internal/bun/url")) ?? require("internal/bun/url")).toPathIfFileURL(p);
  if (typeof p === "string") {
    if (p.indexOf("\x00") !== -1)
      throw $ERR_INVALID_ARG_VALUE(propName, p, "must be a string, Uint8Array, or URL without null bytes");
    return p;
  }
  if (((kept_util_types ??= require.toKeep("util/types")) ?? require("util/types")).isUint8Array(p)) {
    if (p.indexOf(0) !== -1)
      throw $ERR_INVALID_ARG_VALUE(propName, p, "must be a string, Uint8Array, or URL without null bytes");
    return p;
  }
  throw $ERR_INVALID_ARG_TYPE(propName, ["string", "Buffer", "URL"], p);
}
function clampZlibChunkSize(chunkSize) {
  return chunkSize > 4294967295 && chunkSize <= 4294967296 ? 4294967295 : chunkSize;
}
hideFromStack(validateLinkHeaderValue);
hideFromStack(validateString, validateStringWithoutNullBytes, validateFunction, validateBoolean);
hideFromStack(getValidatedPath, getValidatedFsPath, throwIfNullBytesInFileName);
var kValidateObjectNone = 0, kValidateObjectAllowNullable = 1, kValidateObjectAllowArray = 2, kValidateObjectAllowFunction = 4, in_default = {
  kValidateObjectNone,
  kValidateObjectAllowNullable,
  kValidateObjectAllowArray,
  kValidateObjectAllowFunction,
  validateObject: $natives.validateObject,
  validateLinkHeaderValue,
  checkIsHttpToken,
  clampZlibChunkSize,
  validateInteger: $natives.validateInteger,
  validateNumber: $natives.validateNumber,
  validateString,
  validateStringWithoutNullBytes,
  validateFiniteNumber: $natives.validateFiniteNumber,
  checkRangesOrGetDefault: $natives.checkRangesOrGetDefault,
  validateFunction,
  validateBoolean,
  validatePort: $natives.validatePort,
  validateAbortSignal: $natives.validateAbortSignal,
  validateArray: $natives.validateArray,
  validateInt32: $natives.validateInt32,
  validateUint32: $natives.validateUint32,
  validateEncoding: $natives.validateEncoding,
  validateBuffer: $natives.validateBuffer,
  validateOneOf: $natives.validateOneOf,
  getValidatedPath,
  getValidatedFsPath,
  throwIfNullBytesInFileName
};
module.exports = in_default;
