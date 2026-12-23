// Port of https://github.com/nodejs/node/blob/v26.12.1/lib/internal/vfs/errors.js

const { ErrorCaptureStackTrace } = require("internal/node_primordials");
const { UVException } = require("internal/errors");
const uv = process.binding("uv");

function errorFactory(errno) {
  return function create(syscall, path) {
    const err = new UVException({ errno, syscall, path });
    ErrorCaptureStackTrace(err, create);
    return err;
  };
}

export default {
  createENOENT: errorFactory(uv.UV_ENOENT),
  createENOTDIR: errorFactory(uv.UV_ENOTDIR),
  createENOTEMPTY: errorFactory(uv.UV_ENOTEMPTY),
  createEISDIR: errorFactory(uv.UV_EISDIR),
  createEBADF: errorFactory(uv.UV_EBADF),
  createEEXIST: errorFactory(uv.UV_EEXIST),
  createEROFS: errorFactory(uv.UV_EROFS),
  createEINVAL: errorFactory(uv.UV_EINVAL),
  createELOOP: errorFactory(uv.UV_ELOOP),
  createEACCES: errorFactory(uv.UV_EACCES),
  createEBUSY: errorFactory(uv.UV_EBUSY),
  createEXDEV: errorFactory(uv.UV_EXDEV),
};
