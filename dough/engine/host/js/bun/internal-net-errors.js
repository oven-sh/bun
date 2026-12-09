// From Bun's src/js/internal/net/errors by tools/port-node.ts
"use strict";
var { ErrnoException, ExceptionWithHostPort } = require("internal/bun/shared"), { getSystemErrorMessage, getSystemErrorName } = require("util");
function uvExceptionWithHostPort(err, syscall, address, port) {
  let code = getSystemErrorName(err), details = "";
  if (port && port > 0)
    details = ` ${address}:${port}`;
  else if (address)
    details = ` ${address}`;
  let error = Error(`${syscall} ${code}: ${getSystemErrorMessage(err)}${details}`);
  if (error.code = code, error.errno = err, error.syscall = syscall, error.address = address, port)
    error.port = port;
  return error;
}
function listenException(err, address, port) {
  if (err?.syscall === "getaddrinfo")
    return err;
  let code = err?.code;
  if (address === null) {
    if (code === "EBADF" || code === "ENOTSOCK" || code === "EOPNOTSUPP")
      code = "EINVAL";
  } else if (port === -1) {
    if (code === "ENAMETOOLONG")
      code = "EINVAL";
    else if (code === "ENOENT")
      code = "EACCES";
  }
  let errno = process.binding("uv")[`UV_${code}`];
  return errno === void 0 ? err : uvExceptionWithHostPort(errno, "listen", address, port);
}
function bindException(err, address, port) {
  let syscall = address === void 0 ? "open" : "bind", errno = err?.syscall === syscall ? process.binding("uv")[`UV_${err.code}`] : void 0;
  if (errno === void 0)
    return err;
  return address === void 0 ? new ErrnoException(errno, syscall) : new ExceptionWithHostPort(errno, syscall, address, port);
}
var in_default = { listenException, bindException };
module.exports = in_default;

// From src/js/internal/net/errors.ts:
// https://github.com/libuv/libuv/blob/v1.51.0/src/unix/pipe.c#L58-L128
