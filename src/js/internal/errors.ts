const { SafeArrayIterator } = require("internal/primordials");

const ArrayIsArray = Array.isArray;
const ArrayPrototypePush = Array.prototype.push;

function aggregateTwoErrors(innerError: Error | undefined, outerError: Error & { errors?: Error[] }) {
  if (innerError && outerError && innerError !== outerError) {
    const outerErrors = outerError.errors;
    if (ArrayIsArray(outerErrors)) {
      // If `outerError` is already an `AggregateError`.
      ArrayPrototypePush.$call(outerErrors, innerError);
      return outerError;
    }
    const err = new AggregateError(new SafeArrayIterator([outerError, innerError]), outerError.message);
    Error.captureStackTrace(err, aggregateTwoErrors);
    err.code = outerError.code;
    return err;
  }
  return innerError || outerError;
}

const uvUnmappedError = ["UNKNOWN", "unknown error"];
let uvErrmap: Map<number, [code: string, message: string]> | undefined;
function uvErrmapGet(errno: number) {
  uvErrmap ??= process.binding("uv").getErrorMap() as Map<number, [code: string, message: string]>;
  return uvErrmap.$get(errno);
}

class UVException extends Error {
  constructor(ctx: { errno: number; syscall: string; message?: string; path?: unknown; dest?: unknown }) {
    const { 0: code, 1: uvmsg } = uvErrmapGet(ctx.errno) || uvUnmappedError;
    let message = `${code}: ${ctx.message || uvmsg}, ${ctx.syscall}`;

    let path;
    let dest;
    const { path: givenPath, dest: givenDest } = ctx;
    if (givenPath) {
      path = givenPath.toString();
      message += ` '${path}'`;
    }
    if (givenDest) {
      dest = givenDest.toString();
      message += ` -> '${dest}'`;
    }

    super(message);

    for (const prop of Object.keys(ctx)) {
      if (prop === "message" || prop === "path" || prop === "dest") continue;
      this[prop] = ctx[prop];
    }

    this.code = code;
    if (path) (this as NodeJS.ErrnoException).path = path;
    if (dest) (this as NodeJS.ErrnoException & { dest?: string }).dest = dest;
  }

  get ["constructor"]() {
    return Error;
  }
}

class UVExceptionWithHostPort extends Error {
  declare errno: number;
  declare syscall: string;
  declare address: string | null;
  declare port?: number;

  constructor(err: number, syscall: string, address: string | null, port?: number) {
    const { 0: code, 1: uvmsg } = uvErrmapGet(err) || uvUnmappedError;
    let details = "";
    if (port && port > 0) {
      details = ` ${address}:${port}`;
    } else if (address) {
      details = ` ${address}`;
    }

    super(`${syscall} ${code}: ${uvmsg}${details}`);

    this.code = code;
    this.errno = err;
    this.syscall = syscall;
    this.address = address;
    if (port) this.port = port;
  }

  get ["constructor"]() {
    return Error;
  }
}

export default {
  aggregateTwoErrors,
  UVException,
  UVExceptionWithHostPort,
};
