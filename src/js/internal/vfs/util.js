// The helpers of Node's internal/fs/utils that lib/internal/vfs uses.
const { validateAbortSignal, validateInt32 } = require("internal/validators");
const { kEmptyObject } = require("internal/shared");
const { isDate } = require("node:util/types");

const { O_APPEND, O_CREAT, O_EXCL, O_RDONLY, O_RDWR, O_SYNC, O_TRUNC, O_WRONLY } = $processBindingConstants.fs;

// `handlers` is null while no file system is mounted.
const vfsState = { __proto__: null, handlers: null };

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

export default { assertEncoding, getOptions, stringToFlags, toUnixTimestamp, vfsState };
