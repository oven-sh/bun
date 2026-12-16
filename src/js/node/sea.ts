// Hardcoded module "node:sea"
const { validateString } = require("internal/validators");

// An executable of `bun build --compile` has no SEA blob either: its files are `Bun.embeddedFiles`.
function isSea() {
  return false;
}

function notInSeaError() {
  return $ERR_NOT_IN_SINGLE_EXECUTABLE_APPLICATION(
    "Operation cannot be invoked when not in a single-executable application",
  );
}

function getRawAsset(key: string) {
  validateString(key, "key");
  throw notInSeaError();
}

function getAsset(key: string, encoding?: string) {
  if (encoding !== undefined) validateString(encoding, "encoding");
  return getRawAsset(key);
}

function getAssetAsBlob(key: string, _options?: object) {
  return getRawAsset(key);
}

function getAssetKeys() {
  throw notInSeaError();
}

export default { isSea, getAsset, getRawAsset, getAssetAsBlob, getAssetKeys };
