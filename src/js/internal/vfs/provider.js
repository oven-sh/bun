// Port of https://github.com/nodejs/node/blob/v26.12.1/lib/internal/vfs/provider.js

const { createEROFS, createEEXIST, createEACCES } = require("internal/vfs/errors");

const { R_OK, W_OK, X_OK, COPYFILE_EXCL } = $processBindingConstants.fs;

/**
 * Base class for VFS providers.
 * Providers implement the essential primitives that the VFS delegates to.
 *
 * Implementations must override the essential primitives (open, stat, readdir, etc.)
 * Default implementations for derived methods (readFile, writeFile, etc.) are provided.
 */
class VirtualProvider {
  get readonly() {
    return false;
  }

  get supportsSymlinks() {
    return false;
  }

  get supportsWatch() {
    return false;
  }

  async open(path, flags, mode) {
    throw $ERR_METHOD_NOT_IMPLEMENTED("open");
  }

  openSync(path, flags, mode) {
    throw $ERR_METHOD_NOT_IMPLEMENTED("openSync");
  }

  async stat(path, options) {
    throw $ERR_METHOD_NOT_IMPLEMENTED("stat");
  }

  statSync(path, options) {
    throw $ERR_METHOD_NOT_IMPLEMENTED("statSync");
  }

  async lstat(path, options) {
    return this.stat(path, options);
  }

  lstatSync(path, options) {
    return this.statSync(path, options);
  }

  async readdir(path, options) {
    throw $ERR_METHOD_NOT_IMPLEMENTED("readdir");
  }

  readdirSync(path, options) {
    throw $ERR_METHOD_NOT_IMPLEMENTED("readdirSync");
  }

  async mkdir(path, options) {
    if (this.readonly) {
      throw createEROFS("mkdir", path);
    }
    throw $ERR_METHOD_NOT_IMPLEMENTED("mkdir");
  }

  mkdirSync(path, options) {
    if (this.readonly) {
      throw createEROFS("mkdir", path);
    }
    throw $ERR_METHOD_NOT_IMPLEMENTED("mkdirSync");
  }

  async rmdir(path) {
    if (this.readonly) {
      throw createEROFS("rmdir", path);
    }
    throw $ERR_METHOD_NOT_IMPLEMENTED("rmdir");
  }

  rmdirSync(path) {
    if (this.readonly) {
      throw createEROFS("rmdir", path);
    }
    throw $ERR_METHOD_NOT_IMPLEMENTED("rmdirSync");
  }

  async unlink(path) {
    if (this.readonly) {
      throw createEROFS("unlink", path);
    }
    throw $ERR_METHOD_NOT_IMPLEMENTED("unlink");
  }

  unlinkSync(path) {
    if (this.readonly) {
      throw createEROFS("unlink", path);
    }
    throw $ERR_METHOD_NOT_IMPLEMENTED("unlinkSync");
  }

  async rename(oldPath, newPath) {
    if (this.readonly) {
      throw createEROFS("rename", oldPath);
    }
    throw $ERR_METHOD_NOT_IMPLEMENTED("rename");
  }

  renameSync(oldPath, newPath) {
    if (this.readonly) {
      throw createEROFS("rename", oldPath);
    }
    throw $ERR_METHOD_NOT_IMPLEMENTED("renameSync");
  }

  lchownSync(path, uid, gid) {
    return this.chownSync(path, uid, gid);
  }

  async readFile(path, options) {
    const flag = typeof options === "object" && options !== null ? (options.flag ?? "r") : "r";
    const handle = await this.open(path, flag);
    try {
      return await handle.readFile(options);
    } finally {
      await handle.close();
    }
  }

  readFileSync(path, options) {
    const flag = typeof options === "object" && options !== null ? (options.flag ?? "r") : "r";
    const handle = this.openSync(path, flag);
    try {
      return handle.readFileSync(options);
    } finally {
      handle.closeSync();
    }
  }

  async writeFile(path, data, options) {
    if (this.readonly) {
      throw createEROFS("open", path);
    }
    const flag = options?.flag ?? "w";
    const handle = await this.open(path, flag, options?.mode);
    try {
      await handle.writeFile(data, options);
    } finally {
      await handle.close();
    }
  }

  writeFileSync(path, data, options) {
    if (this.readonly) {
      throw createEROFS("open", path);
    }
    const flag = options?.flag ?? "w";
    const handle = this.openSync(path, flag, options?.mode);
    try {
      handle.writeFileSync(data, options);
    } finally {
      handle.closeSync();
    }
  }

  async appendFile(path, data, options) {
    if (this.readonly) {
      throw createEROFS("open", path);
    }
    const flag = options?.flag ?? "a";
    const handle = await this.open(path, flag, options?.mode);
    try {
      await handle.writeFile(data, options);
    } finally {
      await handle.close();
    }
  }

  appendFileSync(path, data, options) {
    if (this.readonly) {
      throw createEROFS("open", path);
    }
    const flag = options?.flag ?? "a";
    const handle = this.openSync(path, flag, options?.mode);
    try {
      handle.writeFileSync(data, options);
    } finally {
      handle.closeSync();
    }
  }

  async exists(path) {
    try {
      await this.stat(path);
      return true;
    } catch {
      return false;
    }
  }

  existsSync(path) {
    try {
      this.statSync(path);
      return true;
    } catch {
      return false;
    }
  }

  async copyFile(src, dest, mode) {
    if (this.readonly) {
      throw createEROFS("copyfile", dest);
    }
    if ((mode & COPYFILE_EXCL) !== 0) {
      if (await this.exists(dest)) {
        throw createEEXIST("copyfile", dest);
      }
    }
    const content = await this.readFile(src);
    await this.writeFile(dest, content);
  }

  copyFileSync(src, dest, mode) {
    if (this.readonly) {
      throw createEROFS("copyfile", dest);
    }
    if ((mode & COPYFILE_EXCL) !== 0) {
      if (this.existsSync(dest)) {
        throw createEEXIST("copyfile", dest);
      }
    }
    const content = this.readFileSync(src);
    this.writeFileSync(dest, content);
  }

  async realpath(path, options) {
    await this.stat(path);
    return path;
  }

  realpathSync(path, options) {
    this.statSync(path);
    return path;
  }

  async access(path, mode) {
    const stats = await this.stat(path);
    this.#checkAccessMode(path, stats, mode);
  }

  accessSync(path, mode) {
    const stats = this.statSync(path);
    this.#checkAccessMode(path, stats, mode);
  }

  #checkAccessMode(path, stats, mode) {
    if (mode == null || mode === 0) return; // F_OK = 0, existence-only check

    const fileMode = stats.mode & 0o777;
    // Check owner permissions (simplified: treat VFS user as owner)
    if ((mode & R_OK) !== 0 && (fileMode & 0o400) === 0) {
      throw createEACCES("access", path);
    }
    if ((mode & W_OK) !== 0 && (fileMode & 0o200) === 0) {
      throw createEACCES("access", path);
    }
    if ((mode & X_OK) !== 0 && (fileMode & 0o100) === 0) {
      throw createEACCES("access", path);
    }
  }

  async link(existingPath, newPath) {
    if (this.readonly) {
      throw createEROFS("link", newPath);
    }
    throw $ERR_METHOD_NOT_IMPLEMENTED("link");
  }

  linkSync(existingPath, newPath) {
    if (this.readonly) {
      throw createEROFS("link", newPath);
    }
    throw $ERR_METHOD_NOT_IMPLEMENTED("linkSync");
  }

  async readlink(path, options) {
    throw $ERR_METHOD_NOT_IMPLEMENTED("readlink");
  }

  readlinkSync(path, options) {
    throw $ERR_METHOD_NOT_IMPLEMENTED("readlinkSync");
  }

  async symlink(target, path, type) {
    if (this.readonly) {
      throw createEROFS("symlink", path);
    }
    throw $ERR_METHOD_NOT_IMPLEMENTED("symlink");
  }

  symlinkSync(target, path, type) {
    if (this.readonly) {
      throw createEROFS("symlink", path);
    }
    throw $ERR_METHOD_NOT_IMPLEMENTED("symlinkSync");
  }

  watch(path, options) {
    throw $ERR_METHOD_NOT_IMPLEMENTED("watch");
  }

  watchAsync(path, options) {
    throw $ERR_METHOD_NOT_IMPLEMENTED("watchAsync");
  }

  watchFile(path, options) {
    throw $ERR_METHOD_NOT_IMPLEMENTED("watchFile");
  }

  unwatchFile(path, listener) {
    throw $ERR_METHOD_NOT_IMPLEMENTED("unwatchFile");
  }
}

export default {
  VirtualProvider,
};
