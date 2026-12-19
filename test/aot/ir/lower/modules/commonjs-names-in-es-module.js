// An executable: a file that is an ES module by `export` has no `module` and no `exports`. `typeof` answers "undefined", and `exports` as a value is an object of the file alone, which the build warns of.
// Where the program runs in place both stay free names: `commonjs-names-in-es-module-that-runs-in-place.js`.
// DIAGNOSTIC: TS100107 1
// RUN(TYPEOF): lower
// TYPEOF-LABEL: function {{*}}name="typeOfModule"
// TYPEOF-NOT: isFreeName
// TYPEOF-NOT: = TypeOf
// TYPEOF: = String string="undefined"
// TYPEOF-NOT: isFreeName
// TYPEOF-NOT: = TypeOf
// TYPEOF: Return

// RUN(FREE): lower
// FREE-LABEL: function {{*}}name="readExports"
// FREE-NOT: isFreeName
// FREE: Return

// RUN(META): lower
// META-LABEL: function {{*}}name="readOthers"
// META-NOT: isFreeName
// META: = ModuleBuiltin
// META: = String string="{{*}}commonjs-names-in-es-module.js"
// META: = String string="{{*}}modules"
// META-NOT: isFreeName
// META: Return

// RUN(KIND): lower
// KIND-NOT: kind=CommonJsModule

export function typeOfModule() {
  return typeof module;
}

export function readExports() {
  return exports;
}

export function readOthers() {
  return [require, __filename, __dirname];
}
