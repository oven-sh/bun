// Port of https://github.com/nodejs/node/blob/v26.12.1/lib/internal/vfs/fd.js
const { FunctionPrototypeBind, ObjectDefineProperty, SafeMap, Symbol } = require("internal/node_primordials");

const kFd = Symbol("kFd");
const kEntry = Symbol("kEntry");

// VFS FDs use bit 30 set to avoid conflicts with real OS fds.
// Real fds are small non-negative integers; VFS fds start at 0x40000000.
const VFS_FD_MASK = 0x40000000;
let nextFd = 0;

const openFDs = new SafeMap();

class VirtualFD {
  constructor(fd, entry) {
    this[kFd] = fd;
    this[kEntry] = entry;
  }

  get fd() {
    return this[kFd];
  }

  get entry() {
    return this[kEntry];
  }
}

const vfsFileHandleMethods = [
  "appendFile",
  "chmod",
  "chown",
  "datasync",
  "sync",
  "read",
  "readv",
  "readFile",
  "stat",
  "truncate",
  "utimes",
  "write",
  "writev",
  "writeFile",
];
let FileHandle;

function createVfsFileHandle(vfd) {
  FileHandle ??= require("node:fs/promises").$data.FileHandle;
  const fileHandle = new FileHandle(vfd.fd);
  const entry = vfd.entry;
  for (let i = 0; i < vfsFileHandleMethods.length; i++) {
    const method = vfsFileHandleMethods[i];
    ObjectDefineProperty(fileHandle, method, {
      __proto__: null,
      configurable: true,
      value: FunctionPrototypeBind(entry[method], entry),
      writable: true,
    });
  }
  return fileHandle;
}

function openVirtualFd(entry) {
  const fd = VFS_FD_MASK | nextFd++;
  const vfd = new VirtualFD(fd, entry);
  openFDs.set(fd, vfd);
  return fd;
}

function getVirtualFd(fd) {
  return openFDs.get(fd);
}

function closeVirtualFd(fd) {
  return openFDs.delete(fd);
}

export default {
  createVfsFileHandle,
  openVirtualFd,
  getVirtualFd,
  closeVirtualFd,
};
