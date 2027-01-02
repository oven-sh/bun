// "internal/modules/package_json_reader" under --expose-internals: the reader for a mounted file system.
const { dirname } = require("node:path");
const { fileURLToPath } = require("node:url");
const { nearestPackage, packageScope, readPackage } = require("internal/vfs/loader");

const toConfig = found => ({ ...found, exists: found !== undefined, pjsonPath: found?.path });

export default {
  read: (path: string) => toConfig(readPackage(dirname(path))),
  getNearestParentPackageJSON(path: string) {
    const data = nearestPackage(path);
    return data && { data, exists: true, path: data.path };
  },
  getPackageScopeConfig: (url: string) => toConfig(nearestPackage(fileURLToPath(url))),
  getPackageType: (url: string) => packageScope(fileURLToPath(url))?.[1] ?? "none",
};
