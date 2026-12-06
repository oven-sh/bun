// Port of https://github.com/nodejs/node/blob/v26.12.1/lib/internal/vfs/setup.js
const { PromiseResolve, SafeMap, StringPrototypeStartsWith } = require("internal/vfs/primordials");

const { isArrayBufferView } = require("node:util/types");
const { join, sep } = require("node:path");
const { fileURLToPath } = require("node:url");
const { kEmptyObject } = require("internal/vfs/util");
const { validateObject } = require("internal/vfs/util");
const { createENOENT, createEROFS, createEXDEV } = require("internal/vfs/errors");
const { VirtualFileSystem, kLayerId, kReservedRoot, normalizeMountedPath } = require("internal/vfs/file_system");
const { getLayerIdFromPath, getNormalizedVfsRoot } = require("internal/vfs/router");
const { ReservedRootProvider } = require("internal/vfs/root");
const { getVirtualFd, closeVirtualFd, createVfsFileHandle } = require("internal/vfs/fd");
const { assertEncoding, setVfsHandlers } = require("internal/vfs/util");
const loader = require("internal/vfs/loader");
let debug = require("node:util").debuglog("vfs", fn => {
  debug = fn;
});

function toPathStr(pathOrUrl) {
  if (typeof pathOrUrl === "string") return pathOrUrl;
  if (pathOrUrl instanceof URL) return fileURLToPath(pathOrUrl);
  if (Buffer.isBuffer(pathOrUrl)) return pathOrUrl.toString();
  return null;
}

function noopFdSync(fd) {
  if (getVirtualFd(fd)) return true;
  return undefined;
}

const noopFdPromise = PromiseResolve(true);
function noopFd(fd) {
  if (getVirtualFd(fd)) return noopFdPromise;
  return undefined;
}

function toWriteBuffer(data, options) {
  if (Buffer.isBuffer(data)) return data;
  if (isArrayBufferView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  const encoding = typeof options === "string" ? options : options?.encoding;
  return Buffer.from(data, encoding || "utf8");
}

function writeFileSyncFd(fd, data, options) {
  const vfd = getVirtualFd(fd);
  if (vfd === undefined) return undefined;

  const buffer = toWriteBuffer(data, options);
  let offset = 0;
  let length = buffer.byteLength;
  while (length > 0) {
    const written = vfd.entry.writeSync(buffer, offset, length, null);
    offset += written;
    length -= written;
  }

  return true;
}

const activeVFSLayers = new SafeMap();
// Serves the reserved root directory itself, while any layer is mounted.
let rootVFS = null;

let hooksInstalled = false;
let vfsHandlerObj;
// Lazy: os.devNull may not be available at snapshot time.
let normalizedVfsRoot = null;
let normalizedVfsRootPrefix = null;

function registerVFS(vfs) {
  if ($bindgen("permission.bind.ts", "isEnabled")() && !require("internal/options").getOptionValue("--allow-fs-vfs")) {
    throw $ERR_INVALID_STATE(
      "VFS cannot be used when the permission model is enabled. Use --allow-fs-vfs to allow it.",
    );
  }
  if (activeVFSLayers.has(vfs[kLayerId])) return;
  activeVFSLayers.set(vfs[kLayerId], vfs);
  debug("register layer=%d mount=%s active=%d", vfs[kLayerId], vfs.mountPoint, activeVFSLayers.size);
  if (!hooksInstalled) {
    installHooks();
  }
}

function deregisterVFS(vfs) {
  if (!activeVFSLayers.delete(vfs[kLayerId])) return;
  debug("deregister layer=%d active=%d", vfs[kLayerId], activeVFSLayers.size);
  loader.purgeCaches(vfs.mountPoint);
  if (activeVFSLayers.size === 0) {
    uninstallHooks();
  }
}

/**
 * Resolves a path string to the reserved VFS root, or null for a path
 * other than the root itself and those under it. Ownership is decidable
 * from the path alone: all mount points live under the reserved
 * `${os.devNull}/vfs/<id>` namespace, so a single prefix comparison
 * rejects every real-file-system path and a map lookup finds the owning
 * layer. The normalized path is returned
 * alongside the layer so downstream helpers can skip renormalization.
 *
 * The root itself, and a path under it that no active layer owns, come
 * back with `vfs: null` rather than as `null`, because the two cases must not be
 * treated alike by the module loader. The loader manufactures such
 * paths itself: resolving a mount point as a directory first probes the
 * sibling names `<mount>.js`, `<mount>.json`, ..., and a package.json
 * walk-up passes the parents of the mount point. They cannot name
 * anything real, but on Windows the root sits under `\\.\nul`, and
 * `\\.\nul\<anything>` opens the NUL device, which stats as a character
 * device and reads as empty. Handed to the native loader, such a probe
 * "finds" a file and the walk-up above it rejects the empty device as an
 * invalid package.json, so the loader must answer for the whole root.
 * @param {string} inputPath
 * @returns {{ vfs: object|null, normalized: string }|null}
 */
function findVFSOrRoot(inputPath) {
  const normalized = normalizeMountedPath(inputPath);
  if (normalized !== normalizedVfsRoot && !StringPrototypeStartsWith(normalized, normalizedVfsRootPrefix)) {
    return null;
  }
  const layerId = getLayerIdFromPath(normalized);
  const vfs = layerId === -1 ? undefined : activeVFSLayers.get(layerId);
  if (vfs === undefined || !vfs.shouldHandleNormalized(normalized)) {
    return { vfs: null, normalized };
  }
  return { vfs, normalized };
}

/**
 * Resolves a path string to the VFS that serves it for the fs functions,
 * or null for a path outside the reserved VFS root. Unlike the loader, the
 * fs functions see the root as a directory, so a path under the root that
 * no layer serves is the root file system's to answer.
 * @param {string} inputPath
 * @returns {{ vfs: object, normalized: string }|null}
 */
function findVFS(inputPath) {
  const r = findVFSOrRoot(inputPath);
  if (r === null) return null;
  if (r.vfs === null) r.vfs = rootVFS;
  return r;
}

function findVFSForExists(filename) {
  const r = findVFS(filename);
  if (r === null) return null;
  return { vfs: r.vfs, exists: r.vfs.existsSync(filename) };
}

function findVFSForPath(filename) {
  const r = findVFS(filename);
  if (r === null) return null;
  return { vfs: r.vfs, path: filename };
}

function findVFSWith(filename, syscall, fn) {
  const r = findVFS(filename);
  if (r === null) return undefined;
  if (r.vfs.existsSync(filename)) {
    if (fn === undefined) return true;
    return fn(r.vfs, filename);
  }
  throw createENOENT(syscall, filename);
}

function vfsRead(path, syscall, fn) {
  const pathStr = toPathStr(path);
  if (pathStr === null) return undefined;
  return findVFSWith(pathStr, syscall, fn);
}

function vfsOp(path, fn) {
  const pathStr = toPathStr(path);
  if (pathStr !== null) {
    const r = findVFSForPath(pathStr);
    if (r !== null) return fn(r.vfs, r.path);
  }
  return undefined;
}

function vfsOpVoid(path, fn) {
  const pathStr = toPathStr(path);
  if (pathStr !== null) {
    const r = findVFSForPath(pathStr);
    if (r !== null) {
      fn(r.vfs, r.path);
      return true;
    }
  }
  return undefined;
}

function checkSameVFS(srcPath, destPath, syscall, srcVfs) {
  if (findVFS(destPath)?.vfs !== srcVfs) {
    throw createEXDEV(syscall, srcPath);
  }
}

// Nothing in the root directory can be removed, and a recursive removal of
// it would walk into the layers' mount points, which only the layers serve,
// so it is refused before it starts.
function rmRootSync(path, options) {
  try {
    rootVFS.lstatSync(path);
  } catch (err) {
    if (options?.force === true && err?.code === "ENOENT") return;
    throw err;
  }
  throw createEROFS("rm", path);
}

function createVfsHandlers() {
  return {
    __proto__: null,

    existsSync(path) {
      const pathStr = toPathStr(path);
      if (pathStr === null) return undefined;
      const r = findVFSForExists(pathStr);
      return r !== null ? r.exists : undefined;
    },
    readFileSync(path, options) {
      if (typeof path === "number") {
        const vfd = getVirtualFd(path);
        if (vfd) {
          const enc = typeof options === "string" ? options : options?.encoding;
          if (enc && enc !== "buffer") assertEncoding(enc);
          return vfd.entry.readFileSync(options);
        }
        return undefined;
      }
      const pathStr = toPathStr(path);
      if (pathStr === null) return undefined;
      const enc = typeof options === "string" ? options : options?.encoding;
      if (enc && enc !== "buffer") assertEncoding(enc);
      return findVFSWith(pathStr, "open", (vfs, n) => vfs.readFileSync(n, options));
    },
    readdirSync(path, options) {
      const result = vfsRead(path, "scandir", (vfs, n) => vfs.readdirSync(n, options));
      if (result !== undefined && options?.encoding === "buffer" && !options?.withFileTypes) {
        for (let i = 0; i < result.length; i++) {
          if (typeof result[i] === "string") result[i] = Buffer.from(result[i]);
        }
      }
      return result;
    },
    lstatSync(path, options) {
      const pathStr = toPathStr(path);
      if (pathStr === null) return undefined;
      const r = findVFS(pathStr);
      if (r === null) return undefined;
      return r.vfs.lstatSync(pathStr, options);
    },
    statSync(path, options) {
      return vfsRead(path, "stat", (vfs, n) => vfs.statSync(n, options));
    },
    realpathSync(path, options) {
      const result = vfsRead(path, "realpath", (vfs, n) => vfs.realpathSync(n));
      if (result !== undefined && options?.encoding === "buffer") {
        return Buffer.from(result);
      }
      return result;
    },
    accessSync(path, mode) {
      const pathStr = toPathStr(path);
      if (pathStr !== null) {
        const r = findVFSForPath(pathStr);
        if (r !== null) {
          if (mode != null && typeof mode !== "number") {
            throw $ERR_INVALID_ARG_TYPE("mode", "integer", mode);
          }
          r.vfs.accessSync(r.path, mode);
          return true;
        }
      }
      return undefined;
    },
    readlinkSync(path, options) {
      const pathStr = toPathStr(path);
      if (pathStr === null) return undefined;
      const r = findVFS(pathStr);
      if (r === null) return undefined;
      const result = r.vfs.readlinkSync(pathStr, options);
      if (options?.encoding === "buffer") return Buffer.from(result);
      return result;
    },
    statfsSync(path, options) {
      const pathStr = toPathStr(path);
      if (pathStr !== null && findVFSWith(pathStr, "statfs")) {
        if (options?.bigint) {
          return {
            type: 0n,
            bsize: 4096n,
            blocks: 0n,
            bfree: 0n,
            bavail: 0n,
            files: 0n,
            ffree: 0n,
          };
        }
        return { type: 0, bsize: 4096, blocks: 0, bfree: 0, bavail: 0, files: 0, ffree: 0 };
      }
      return undefined;
    },

    writeFileSync(path, data, options) {
      if (typeof path === "number") return writeFileSyncFd(path, data, options);
      return vfsOpVoid(path, (vfs, n) => vfs.writeFileSync(n, data, options));
    },
    appendFileSync(path, data, options) {
      if (typeof path === "number") return writeFileSyncFd(path, data, options);
      return vfsOpVoid(path, (vfs, n) => vfs.appendFileSync(n, data, options));
    },
    mkdirSync: (path, options) => vfsOp(path, (vfs, n) => ({ result: vfs.mkdirSync(n, options) })),
    rmdirSync: path => vfsOpVoid(path, (vfs, n) => vfs.rmdirSync(n)),
    rmSync(path, options) {
      return vfsOpVoid(path, (vfs, n) => {
        if (vfs === rootVFS) rmRootSync(n, options);
        else vfs.rmSync(n, options);
      });
    },
    unlinkSync: path => vfsOpVoid(path, (vfs, n) => vfs.unlinkSync(n)),
    renameSync(oldPath, newPath) {
      return vfsOpVoid(oldPath, (vfs, n) => {
        const destStr = toPathStr(newPath);
        checkSameVFS(n, destStr, "rename", vfs);
        vfs.renameSync(n, destStr);
      });
    },
    copyFileSync(src, dest, mode) {
      return vfsOpVoid(src, (vfs, n) => {
        const destStr = toPathStr(dest);
        checkSameVFS(n, destStr, "copyfile", vfs);
        vfs.copyFileSync(n, destStr, mode);
      });
    },
    symlinkSync: (target, path, type) => vfsOpVoid(path, (vfs, n) => vfs.symlinkSync(target, n, type)),
    chmodSync: (path, mode) => vfsOpVoid(path, (vfs, n) => vfs.chmodSync(n, mode)),
    chownSync: (path, uid, gid) => vfsOpVoid(path, (vfs, n) => vfs.chownSync(n, uid, gid)),
    lchownSync: (path, uid, gid) => vfsOpVoid(path, (vfs, n) => vfs.lchownSync(n, uid, gid)),
    utimesSync: (path, atime, mtime) => vfsOpVoid(path, (vfs, n) => vfs.utimesSync(n, atime, mtime)),
    lutimesSync: (path, atime, mtime) => vfsOpVoid(path, (vfs, n) => vfs.lutimesSync(n, atime, mtime)),
    truncateSync: (path, len) => vfsOpVoid(path, (vfs, n) => vfs.truncateSync(n, len)),
    linkSync(existingPath, newPath) {
      return vfsOpVoid(existingPath, (vfs, n) => {
        const destStr = toPathStr(newPath);
        checkSameVFS(n, destStr, "link", vfs);
        vfs.linkSync(n, destStr);
      });
    },
    mkdtempSync(prefix, options) {
      const result = vfsOp(prefix, (vfs, n) => vfs.mkdtempSync(n));
      if (result !== undefined && options?.encoding === "buffer") {
        return Buffer.from(result);
      }
      return result;
    },
    opendirSync: (path, options) => vfsOp(path, (vfs, n) => vfs.opendirSync(n, options)),
    openAsBlob(path, options) {
      const pathStr = toPathStr(path);
      if (pathStr !== null) {
        const r = findVFS(pathStr);
        if (r !== null && r.vfs.existsSync(pathStr)) {
          return r.vfs.openAsBlob(pathStr, options);
        }
      }
      return undefined;
    },
    openAsBlobSync: (path, options) => vfsRead(path, "stat", (vfs, n) => vfs.openAsBlob(n, options)),

    openSync: (path, flags, mode) => vfsOp(path, (vfs, n) => vfs.openSync(n, flags, mode)),
    closeSync(fd) {
      const vfd = getVirtualFd(fd);
      if (vfd) {
        vfd.entry.closeSync();
        closeVirtualFd(fd);
        return true;
      }
      return undefined;
    },
    readSync(fd, buffer, offset, length, position) {
      const vfd = getVirtualFd(fd);
      if (vfd) return vfd.entry.readSync(buffer, offset, length, position);
      return undefined;
    },
    writeSync(fd, buffer, offset, length, position) {
      const vfd = getVirtualFd(fd);
      if (vfd) return vfd.entry.writeSync(buffer, offset, length, position);
      return undefined;
    },
    fstatSync(fd, options) {
      const vfd = getVirtualFd(fd);
      if (vfd) return vfd.entry.statSync(options);
      return undefined;
    },
    ftruncateSync(fd, len) {
      const vfd = getVirtualFd(fd);
      if (vfd) {
        vfd.entry.truncateSync(len);
        return true;
      }
      return undefined;
    },
    fchmodSync(fd, mode) {
      const vfd = getVirtualFd(fd);
      if (vfd) {
        vfd.entry.chmodSync(mode);
        return true;
      }
      return undefined;
    },
    fchownSync: noopFdSync,
    futimesSync(fd, atime, mtime) {
      const vfd = getVirtualFd(fd);
      if (vfd) {
        vfd.entry.utimesSync(atime, mtime);
        return true;
      }
      return undefined;
    },
    fdatasyncSync: noopFdSync,
    fsyncSync: noopFdSync,
    readvSync(fd, buffers, position) {
      const vfd = getVirtualFd(fd);
      if (!vfd) return undefined;
      let totalRead = 0;
      for (let i = 0; i < buffers.length; i++) {
        const buf = buffers[i];
        const pos = position != null ? position + totalRead : position;
        const bytesRead = vfd.entry.readSync(buf, 0, buf.byteLength, pos);
        totalRead += bytesRead;
        if (bytesRead < buf.byteLength) break;
      }
      return totalRead;
    },
    writevSync(fd, buffers, position) {
      const vfd = getVirtualFd(fd);
      if (!vfd) return undefined;
      let totalWritten = 0;
      for (let i = 0; i < buffers.length; i++) {
        const buf = buffers[i];
        const pos = position != null ? position + totalWritten : position;
        const bytesWritten = vfd.entry.writeSync(buf, 0, buf.byteLength, pos);
        totalWritten += bytesWritten;
        if (bytesWritten < buf.byteLength) break;
      }
      return totalWritten;
    },

    close(fd) {
      const vfd = getVirtualFd(fd);
      if (!vfd) return undefined;
      return vfd.entry.close().then(() => {
        closeVirtualFd(fd);
        return true;
      });
    },
    read(fd, buffer, offset, length, position) {
      const vfd = getVirtualFd(fd);
      if (!vfd) return undefined;
      return vfd.entry.read(buffer, offset, length, position).then(({ bytesRead }) => bytesRead);
    },
    write(fd, buffer, offset, length, position) {
      const vfd = getVirtualFd(fd);
      if (!vfd) return undefined;
      return vfd.entry.write(buffer, offset, length, position).then(({ bytesWritten }) => bytesWritten);
    },
    fstat(fd, options) {
      const vfd = getVirtualFd(fd);
      if (!vfd) return undefined;
      return vfd.entry.stat(options);
    },
    ftruncate(fd, len) {
      const vfd = getVirtualFd(fd);
      if (!vfd) return undefined;
      return vfd.entry.truncate(len).then(() => true);
    },
    fchmod(fd, mode) {
      const vfd = getVirtualFd(fd);
      if (!vfd) return undefined;
      return vfd.entry.chmod(mode).then(() => true);
    },
    fchown: noopFd,
    futimes(fd, atime, mtime) {
      const vfd = getVirtualFd(fd);
      if (!vfd) return undefined;
      return vfd.entry.utimes(atime, mtime).then(() => true);
    },
    fdatasync: noopFd,
    fsync: noopFd,

    createReadStream(path, options) {
      const pathStr = toPathStr(path);
      if (pathStr !== null) {
        const r = findVFSForPath(pathStr);
        if (r !== null) return r.vfs.createReadStream(r.path, options);
      }
      return undefined;
    },
    createWriteStream(path, options) {
      const pathStr = toPathStr(path);
      if (pathStr !== null) {
        const r = findVFSForPath(pathStr);
        if (r !== null) return r.vfs.createWriteStream(r.path, options);
      }
      return undefined;
    },

    watch(filename, options, listener) {
      if (typeof options === "function") {
        listener = options;
        options = kEmptyObject;
      } else if (options != null) {
        validateObject(options, "options");
      } else {
        options = kEmptyObject;
      }
      const pathStr = toPathStr(filename);
      if (pathStr !== null) {
        const r = findVFSForPath(pathStr);
        if (r !== null) {
          if (!r.vfs.existsSync(pathStr)) throw createENOENT("watch", pathStr);
          return r.vfs.watch(pathStr, options, listener);
        }
      }
      return undefined;
    },
    watchFile(filename, options, listener) {
      const pathStr = toPathStr(filename);
      if (pathStr === null) return undefined;
      const r = findVFSForPath(pathStr);
      if (r === null) return undefined;
      if (options === null || typeof options !== "object") {
        listener = options;
        options = kEmptyObject;
      }
      return r.vfs.watchFile(pathStr, options, listener);
    },
    unwatchFile(filename, listener) {
      const pathStr = toPathStr(filename);
      if (pathStr === null) return undefined;
      const r = findVFSForPath(pathStr);
      if (r === null) return undefined;
      r.vfs.unwatchFile(pathStr, listener);
      return true;
    },
    promisesWatch(filename, options) {
      const pathStr = toPathStr(filename);
      if (pathStr === null) return undefined;
      const r = findVFSForPath(pathStr);
      if (r === null) return undefined;
      if (!r.vfs.existsSync(pathStr)) throw createENOENT("watch", pathStr);
      return r.vfs.promises.watch(pathStr, options);
    },

    readdir(path, options) {
      const promise = vfsOp(path, (vfs, n) => vfs.promises.readdir(n, options));
      if (promise !== undefined && options?.encoding === "buffer" && !options?.withFileTypes) {
        return promise.then(result => {
          for (let i = 0; i < result.length; i++) {
            if (typeof result[i] === "string") result[i] = Buffer.from(result[i]);
          }
          return result;
        });
      }
      return promise;
    },
    lstat(path, options) {
      const pathStr = toPathStr(path);
      if (pathStr === null) return undefined;
      const r = findVFS(pathStr);
      if (r === null) return undefined;
      return r.vfs.promises.lstat(pathStr, options);
    },
    stat(path, options) {
      const promise = vfsOp(path, (vfs, n) => vfs.promises.stat(n, options));
      if (promise !== undefined && options?.throwIfNoEntry === false) {
        return promise.catch(err => {
          if (err?.code === "ENOENT") return undefined;
          throw err;
        });
      }
      return promise;
    },
    readFile(path, options) {
      if (typeof path === "number") {
        const vfd = getVirtualFd(path);
        if (vfd) {
          const enc = typeof options === "string" ? options : options?.encoding;
          if (enc && enc !== "buffer") assertEncoding(enc);
          return vfd.entry.readFile(options);
        }
        return undefined;
      }
      const enc = typeof options === "string" ? options : options?.encoding;
      if (enc && enc !== "buffer") assertEncoding(enc);
      return vfsOp(path, (vfs, n) => vfs.promises.readFile(n, options));
    },
    realpath(path, options) {
      const promise = vfsOp(path, (vfs, n) => vfs.promises.realpath(n, options));
      if (promise !== undefined && options?.encoding === "buffer") {
        return promise.then(result => Buffer.from(result));
      }
      return promise;
    },
    access(path, mode) {
      return vfsOp(path, (vfs, n) => {
        if (mode != null && typeof mode !== "number") {
          throw $ERR_INVALID_ARG_TYPE("mode", "integer", mode);
        }
        return vfs.promises.access(n, mode).then(() => true);
      });
    },
    readlink(path, options) {
      const pathStr = toPathStr(path);
      if (pathStr === null) return undefined;
      const r = findVFS(pathStr);
      if (r === null) return undefined;
      const promise = r.vfs.promises.readlink(pathStr, options);
      if (options?.encoding === "buffer") {
        return promise.then(result => Buffer.from(result));
      }
      return promise;
    },
    chown: (path, uid, gid) => vfsOp(path, (vfs, n) => vfs.promises.chown(n, uid, gid).then(() => true)),
    lchown: (path, uid, gid) => vfsOp(path, (vfs, n) => vfs.promises.lchown(n, uid, gid).then(() => true)),
    lutimes: (path, atime, mtime) => vfsOp(path, (vfs, n) => vfs.promises.lutimes(n, atime, mtime).then(() => true)),
    statfs(path, options) {
      const pathStr = toPathStr(path);
      if (pathStr !== null && findVFSWith(pathStr, "statfs")) {
        if (options?.bigint) {
          return {
            __proto__: null,
            type: 0n,
            bsize: 4096n,
            blocks: 0n,
            bfree: 0n,
            bavail: 0n,
            files: 0n,
            ffree: 0n,
          };
        }
        return {
          __proto__: null,
          type: 0,
          bsize: 4096,
          blocks: 0,
          bfree: 0,
          bavail: 0,
          files: 0,
          ffree: 0,
        };
      }
      return undefined;
    },
    writeFile(path, data, options) {
      return vfsOp(path, (vfs, n) => vfs.promises.writeFile(n, data, options).then(() => true));
    },
    appendFile(path, data, options) {
      return vfsOp(path, (vfs, n) => vfs.promises.appendFile(n, data, options).then(() => true));
    },
    mkdir(path, options) {
      return vfsOp(path, (vfs, n) => vfs.promises.mkdir(n, options).then(result => ({ __proto__: null, result })));
    },
    rmdir: path => vfsOp(path, (vfs, n) => vfs.promises.rmdir(n).then(() => true)),
    rm(path, options) {
      return vfsOp(path, async (vfs, n) => {
        if (vfs === rootVFS) rmRootSync(n, options);
        else await vfs.promises.rm(n, options);
        return true;
      });
    },
    unlink: path => vfsOp(path, (vfs, n) => vfs.promises.unlink(n).then(() => true)),
    rename(oldPath, newPath) {
      return vfsOp(oldPath, (vfs, n) => {
        const destStr = toPathStr(newPath);
        checkSameVFS(n, destStr, "rename", vfs);
        return vfs.promises.rename(n, destStr).then(() => true);
      });
    },
    copyFile(src, dest, mode) {
      return vfsOp(src, (vfs, n) => {
        const destStr = toPathStr(dest);
        checkSameVFS(n, destStr, "copyfile", vfs);
        return vfs.promises.copyFile(n, destStr, mode).then(() => true);
      });
    },
    symlink(target, path, type) {
      return vfsOp(path, (vfs, n) => vfs.promises.symlink(target, n, type).then(() => true));
    },
    truncate: (path, len) => vfsOp(path, (vfs, n) => vfs.promises.truncate(n, len).then(() => true)),
    link(existingPath, newPath) {
      return vfsOp(existingPath, (vfs, n) => {
        const destStr = toPathStr(newPath);
        checkSameVFS(n, destStr, "link", vfs);
        return vfs.promises.link(n, destStr).then(() => true);
      });
    },
    mkdtemp(prefix, options) {
      const promise = vfsOp(prefix, (vfs, n) => vfs.promises.mkdtemp(n));
      if (promise !== undefined && options?.encoding === "buffer") {
        return promise.then(result => Buffer.from(result));
      }
      return promise;
    },
    chmod: (path, mode) => vfsOp(path, (vfs, n) => vfs.promises.chmod(n, mode).then(() => true)),
    utimes: (path, atime, mtime) => vfsOp(path, (vfs, n) => vfs.promises.utimes(n, atime, mtime).then(() => true)),
    open(path, flags, mode) {
      // Wrap openSync in an async fn so provider throws become rejections
      // instead of escaping past fs.open's callback.
      return vfsOp(path, async (vfs, n) => vfs.openSync(n, flags, mode));
    },
    promisesOpen(path, flags, mode) {
      const pathStr = toPathStr(path);
      if (pathStr !== null) {
        const r = findVFSForPath(pathStr);
        if (r !== null) {
          const fd = r.vfs.openSync(r.path, flags, mode);
          return PromiseResolve(createVfsFileHandle(getVirtualFd(fd)));
        }
      }
      return undefined;
    },
    lchmod: (path, mode) => vfsOp(path, (vfs, n) => vfs.promises.lchmod(n, mode).then(() => true)),
  };
}

let originalDlopen;

function loadFromCopy(bytes, load) {
  const fs = require("node:fs");
  const directory = fs.mkdtempSync(join(require("node:os").tmpdir(), "bun-vfs-"));
  const remove = () => {
    try {
      fs.rmSync(directory, { recursive: true, force: true });
    } catch {}
  };
  try {
    const image = join(directory, "addon.node");
    fs.writeFileSync(image, bytes, { mode: 0o500, flag: "wx" });
    return load(image);
  } finally {
    remove();
  }
}

function installAddonLoader() {
  originalDlopen = process.dlopen;
  process.dlopen = function (module, filename, flags) {
    // dlopen(2) cannot open a native addon that lives in a VFS by path (it has
    // no real inode), so it is loaded from a private temporary copy.
    if (StringPrototypeStartsWith(filename, normalizedVfsRootPrefix)) {
      return loadFromCopy(require("node:fs").readFileSync(filename), image =>
        flags === undefined ? originalDlopen(module, image) : originalDlopen(module, image, flags),
      );
    }
    // Do not forward a missing flags argument as `undefined`:
    // process.dlopen() coerces it to 0, which is not a valid dlopen(2)
    // mode, instead of applying the default flags.
    if (flags === undefined) return originalDlopen(module, filename);
    return originalDlopen(module, filename, flags);
  };
}

function loadVirtualLibrary(pathStr, load) {
  const normalized = normalizeMountedPath(pathStr);
  if (!StringPrototypeStartsWith(normalized, normalizedVfsRootPrefix)) {
    return load();
  }
  require("internal/process/permission").check("ffi");
  const layerId = getLayerIdFromPath(normalized);
  const vfs = layerId === -1 ? undefined : activeVFSLayers.get(layerId);
  if (vfs === undefined || !vfs.shouldHandleNormalized(normalized)) {
    throw createENOENT("open", pathStr);
  }
  return loadFromCopy(vfs.readFileSync(normalized), load);
}

/**
 * Install all VFS hooks: module loader overrides and fs handlers.
 */
function installHooks() {
  if (hooksInstalled) return;
  debug("install hooks");
  normalizedVfsRoot = getNormalizedVfsRoot();
  normalizedVfsRootPrefix = normalizedVfsRoot + sep;
  rootVFS ??= new VirtualFileSystem(new ReservedRootProvider(activeVFSLayers), {
    __proto__: null,
    emitExperimentalWarning: false,
    [kReservedRoot]: true,
  });
  loader.install(findVFSOrRoot);
  installAddonLoader();
  require("internal/ffi/vfs").loader = loadVirtualLibrary;
  vfsHandlerObj = createVfsHandlers();
  setVfsHandlers(vfsHandlerObj);
  hooksInstalled = true;
}

/**
 * Tear down all VFS hooks when the last instance is deregistered. The
 * fast path in the loader wrappers is restored so subsequent require/
 * import calls pay zero overhead until another VFS is mounted.
 */
function uninstallHooks() {
  if (!hooksInstalled) return;
  debug("uninstall hooks");
  loader.uninstall();
  setVfsHandlers(null);
  vfsHandlerObj = undefined;
  require("internal/ffi/vfs").loader = null;
  process.dlopen = originalDlopen;
  hooksInstalled = false;
}

export default {
  registerVFS,
  deregisterVFS,
};
