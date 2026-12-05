// The helpers of Node's internal/fs/utils, internal/util and internal/validators that lib/internal/vfs uses.
const validators = require("internal/validators");
const { kEmptyObject } = require("internal/shared");
const { isBigInt64Array, isDate } = require("node:util/types");
const { Dirent, Stats, BigIntStats } = require("internal/fs/binding");

const { validateAbortSignal, validateInt32 } = validators;
const { O_APPEND, O_CREAT, O_EXCL, O_RDONLY, O_RDWR, O_SYNC, O_TRUNC, O_WRONLY } = $processBindingConstants.fs;

// `handlers` is null while no file system is mounted.
const vfsState = { __proto__: null, handlers: null };
function setVfsHandlers(handlers) {
  vfsState.handlers = handlers;
}

function assertEncoding(encoding) {
  if (encoding && !Buffer.isEncoding(encoding)) {
    throw $ERR_INVALID_ARG_VALUE("encoding", encoding, "is invalid encoding");
  }
}

function getOptions(options, defaultOptions = kEmptyObject) {
  if (options == null || typeof options === "function") {
    return defaultOptions;
  }

  if (typeof options === "string") {
    options = { ...defaultOptions, encoding: options };
  } else if (typeof options !== "object") {
    throw $ERR_INVALID_ARG_TYPE("options", ["string", "Object"], options);
  }

  if (options.encoding !== "buffer") assertEncoding(options.encoding);

  if (options.signal !== undefined) {
    validateAbortSignal(options.signal, "options.signal");
  }

  return options;
}

function getStatsFromBinding(stats) {
  if (isBigInt64Array(stats)) {
    return new BigIntStats(
      stats[0],
      stats[1],
      stats[2],
      stats[3],
      stats[4],
      stats[5],
      stats[6],
      stats[7],
      stats[8],
      stats[9],
      stats[10] * 1_000_000_000n + stats[11],
      stats[12] * 1_000_000_000n + stats[13],
      stats[14] * 1_000_000_000n + stats[15],
      stats[16] * 1_000_000_000n + stats[17],
    );
  }
  return new Stats(
    stats[0],
    stats[1],
    stats[2],
    stats[3],
    stats[4],
    stats[5],
    stats[6],
    stats[7],
    stats[8],
    stats[9],
    stats[10] * 1_000 + stats[11] / 1_000_000,
    stats[12] * 1_000 + stats[13] / 1_000_000,
    stats[14] * 1_000 + stats[15] / 1_000_000,
    stats[16] * 1_000 + stats[17] / 1_000_000,
  );
}

function stringToFlags(flags, name = "flags") {
  if (typeof flags === "number") {
    validateInt32(flags, name);
    return flags + 0;
  }

  if (flags == null) {
    return O_RDONLY;
  }

  switch (flags) {
    case "r":
      return O_RDONLY;
    case "rs":
    case "sr":
      return O_RDONLY | O_SYNC;
    case "r+":
      return O_RDWR;
    case "rs+":
    case "sr+":
      return O_RDWR | O_SYNC;
    case "w":
      return O_TRUNC | O_CREAT | O_WRONLY;
    case "wx":
    case "xw":
      return O_TRUNC | O_CREAT | O_WRONLY | O_EXCL;
    case "w+":
      return O_TRUNC | O_CREAT | O_RDWR;
    case "wx+":
    case "xw+":
      return O_TRUNC | O_CREAT | O_RDWR | O_EXCL;
    case "a":
      return O_APPEND | O_CREAT | O_WRONLY;
    case "ax":
    case "xa":
      return O_APPEND | O_CREAT | O_WRONLY | O_EXCL;
    case "as":
    case "sa":
      return O_APPEND | O_CREAT | O_WRONLY | O_SYNC;
    case "a+":
      return O_APPEND | O_CREAT | O_RDWR;
    case "ax+":
    case "xa+":
      return O_APPEND | O_CREAT | O_RDWR | O_EXCL;
    case "as+":
    case "sa+":
      return O_APPEND | O_CREAT | O_RDWR | O_SYNC;
  }

  throw $ERR_INVALID_ARG_VALUE("flags", flags);
}

function toUnixTimestamp(time, name = "time") {
  if (typeof time === "string" && +time == time) {
    return +time;
  }
  if (Number.isFinite(time)) {
    if (time < 0) {
      return Date.now() / 1000;
    }
    return time;
  }
  if (isDate(time)) {
    return Date.prototype.getTime.$call(time) / 1000;
  }
  throw $ERR_INVALID_ARG_TYPE(name, ["Date", "Time in seconds"], time);
}

function setOwnProperty(obj, key, value) {
  Object.defineProperty(obj, key, {
    __proto__: null,
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  });
  return value;
}

const experimentalWarnings = new Set();
function emitExperimentalWarning(feature) {
  if (experimentalWarnings.$has(feature)) return;
  experimentalWarnings.$add(feature);
  process.emitWarning(`${feature} is an experimental feature and might change at any time`, "ExperimentalWarning");
}

export default {
  assertEncoding,
  constants: { kWriteFileMaxChunkSize: 512 * 1024 },
  Dirent,
  emitExperimentalWarning,
  getOptions,
  getStatsFromBinding,
  getValidatedPath: validators.getValidatedFsPath,
  kEmptyObject,
  parseFileMode: validators.parseFileMode,
  setOwnProperty,
  setVfsHandlers,
  stringToFlags,
  toUnixTimestamp,
  validateBoolean: validators.validateBoolean,
  validateFunction: validators.validateFunction,
  validateInteger: validators.validateInteger,
  validateObject: validators.validateObject,
  validateString: validators.validateString,
  vfsState,
};
