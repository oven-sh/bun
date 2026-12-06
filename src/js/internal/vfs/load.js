// --vfs-load. Evaluated after the preloads. Exports the entry point of the main thread.
// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/process/pre_execution.js
const { getOptionValue } = require("internal/options");

function invalidTarget(path) {
  return $ERR_VFS_INVALID_TARGET(`${path} is not a valid --vfs-load source: must be an existing file or directory`);
}

function finishVfsMounts() {
  const source = getOptionValue("--vfs-load");
  if (source === "" || !getOptionValue("--experimental-vfs")) return;
  require("internal/vfs/util").emitExperimentalWarning("--vfs-load");

  const resolvedSource = require("node:path").resolve(source);
  let stats;
  try {
    stats = require("node:fs").statSync(resolvedSource);
  } catch {
    throw invalidTarget(resolvedSource);
  }
  if (!stats.isDirectory() && !stats.isFile()) throw invalidTarget(resolvedSource);
  const provider = require("internal/vfs/provider_registry").selectProvider(resolvedSource, stats);
  if (provider === null) throw invalidTarget(resolvedSource);

  const { VirtualFileSystem, kLoadLayer } = require("internal/vfs/file_system");
  const vfs = new VirtualFileSystem(provider, { __proto__: null, emitExperimentalWarning: false, [kLoadLayer]: true });
  const mountPoint = vfs.mount();
  if (!Bun.isMainThread || process._eval !== undefined) return;
  process.argv[1] = resolvedSource;
  return require("node:module").createRequire(resolvedSource).resolve(mountPoint);
}

export default finishVfsMounts() ?? null;
