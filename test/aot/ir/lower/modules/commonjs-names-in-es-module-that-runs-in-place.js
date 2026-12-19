// A program that runs in place is loaded as `bun run` loads it: in a file that is an ES module by `export`, `module` and `exports` are free names, and the build warns of neither.
// What an executable has in their place: `commonjs-names-in-es-module.js`.
// RUN(TYPEOF): lower
// OPTIONS(TYPEOF): runs-in-place
// TYPEOF-LABEL: function {{*}}name="typeOfModule"
// TYPEOF: = PropGet {{*}}key="module" [isFreeName, isForTypeOf]
// TYPEOF: Return

// RUN(FREE): lower
// OPTIONS(FREE): runs-in-place
// FREE-LABEL: function {{*}}name="readExports"
// FREE: = PropGet {{*}}key="exports" [isFreeName]
// FREE: Return

// RUN(KIND): lower
// OPTIONS(KIND): runs-in-place
// KIND-NOT: kind=CommonJsModule

export function typeOfModule() {
  return typeof module;
}

export function readExports() {
  return exports;
}
