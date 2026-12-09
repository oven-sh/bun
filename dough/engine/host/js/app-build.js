"use strict";
// `bun build --app`. The modules that it has bundled have names that start with "bake:".
module.exports = exports = () => binding.translated().buildApp();

exports.namespaces = new Map();
exports.load = key => import(key).then(it => void exports.namespaces.set(key, it));

exports.serve = function (resolve, load) {
  function found(importer, name) {
    const key = resolve(importer, name);
    if (!key.startsWith("bake:")) return undefined;
    return load(key) === undefined ? { path: key.slice(5) } : { path: key.slice(5), namespace: "bake" };
  }
  Bun.plugin({
    setup(build) {
      build.onResolve({ filter: /^\//, namespace: "bake" }, ({ path }) => found("bake:/", path));
      build.onResolve({ filter: /./ }, ({ path, importer }) => (importer.startsWith("bake:/") ? found(importer, path) : undefined));
      build.onLoad({ filter: /./, namespace: "bake" }, ({ path }) => ({ contents: load("bake:" + path), loader: "js" }));
    },
  });
};
