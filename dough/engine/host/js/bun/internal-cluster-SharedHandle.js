// From Bun's src/js/internal/cluster/SharedHandle by tools/port-node.ts
"use strict";
const { $natives } = require("internal/node-natives");
var clusterRawBind = $natives.clusterRawBind, closeRawHandle = $natives.clusterCloseHandle, validateFd = $natives.clusterValidateFd;

class SharedHandle {
  key;
  workers;
  handle;
  errno;
  data;
  sharedOnly;
  constructor(key, address, { port, addressType, fd, flags, sharedOnly }) {
    if (this.key = key, this.workers = /* @__PURE__ */ new Map, this.handle = null, this.errno = 0, this.data = void 0, this.sharedOnly = sharedOnly === !0, typeof fd === "number" && fd >= 0) {
      let err = validateFd(fd, addressType === "udp4" || addressType === "udp6");
      if (err !== 0)
        this.errno = err;
      else
        this.handle = { fd, port };
      return;
    }
    let rval = clusterRawBind(addressType, address, typeof port === "number" ? port : 0, flags | 0);
    if (typeof rval === "number")
      this.errno = rval;
    else if (this.handle = rval, addressType === -1 && (typeof address !== "string" || address.charCodeAt(0) !== 0))
      this.handle.path = address;
  }
  add(worker, send) {
    this.workers.set(worker.id, worker), send(this.errno, null, this.handle);
  }
  has(worker) {
    return this.workers.has(worker.id);
  }
  get fd() {
    let handle = this.handle;
    return handle ? handle.fd : -1;
  }
  remove(worker) {
    let workers = this.workers;
    if (!workers.has(worker.id))
      return !1;
    if (workers.delete(worker.id), workers.size !== 0)
      return !1;
    let handle = this.handle;
    if (handle) {
      let { fd, path } = handle;
      if (closeRawHandle(fd), path)
        try {
          require("fs").unlinkSync(path);
        } catch {}
      this.handle = null;
    }
    return !0;
  }
}
module.exports = SharedHandle;
