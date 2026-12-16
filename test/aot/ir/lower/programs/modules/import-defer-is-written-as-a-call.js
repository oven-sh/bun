// RUN: lower
// OPTIONS: builtin-modules
// DIAGNOSTIC: TS100309 import-defer-is-written-as-a-call.js:15
// CHECK-NOT: CompilerHelpersImportDeferredByName
// CHECK: = ImportModule
// CHECK-NOT: CompilerHelpersImportDeferredByName

// `import.defer(..)` of a constant name is a plain import of a module that the build writes.
const later = await import.defer("node:path");
console.log(typeof later.join);
function neverCalled() {
  return import.defer("node:fs", {});
}
if (false) import . defer("node:os");
await import.defer("node:path", JSON.parse("{}"));
