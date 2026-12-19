// Hardcoded module "node:vfs"
// Port of https://github.com/nodejs/node/blob/v26.12.1/lib/vfs.js
const { FunctionPrototypeSymbolHasInstance } = require("internal/node_primordials");

const { VirtualFileSystem } = require("internal/vfs/file_system");
const { VirtualProvider } = require("internal/vfs/provider");
const { MemoryProvider } = require("internal/vfs/providers/memory");
const { ComposableProvider } = require("internal/vfs/providers/composable");
const { RealFSProvider } = require("internal/vfs/providers/real");
const { ZipProvider } = require("internal/vfs/providers/ziparchive");
const { registerProvider } = require("internal/vfs/provider_registry");
const { getVfsRoot } = require("internal/vfs/router");

function create(provider, options) {
  if (
    provider != null &&
    !FunctionPrototypeSymbolHasInstance(VirtualProvider, provider) &&
    typeof provider === "object"
  ) {
    options = provider;
    provider = undefined;
  }
  return new VirtualFileSystem(provider, options);
}

function vfsBase() {
  return getVfsRoot();
}

export default {
  create,
  vfsBase,
  registerProvider,
  VirtualFileSystem,
  VirtualProvider,
  MemoryProvider,
  ComposableProvider,
  RealFSProvider,
  ZipProvider,
};
