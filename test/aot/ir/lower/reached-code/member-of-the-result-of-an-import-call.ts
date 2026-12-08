// RUN: link
// CHECK-LABEL: function {{*}}name="used"
// CHECK-NOT: OmittedFromExecutable
// CHECK: Return
// CHECK-LABEL: function {{*}}name="helper"
// CHECK-NOT: OmittedFromExecutable
// CHECK: Return
// CHECK-LABEL: function {{*}}name="unused"
// CHECK-NOT: Return
// CHECK: [[errorOfUnused]] = NewRuntimeError runtimeError=OmittedFromExecutable
// CHECK-NEXT: Throw [[errorOfUnused]]

// RUN(ALSO): link
// ALSO-LABEL: function {{*}}name="helperOfUnused"
// ALSO-NOT: Return
// ALSO: NewRuntimeError runtimeError=OmittedFromExecutable

// A member that is read by name from the result of `import()` refers to that export alone.
export async function load(): Promise<number> {
  const functions = await import("./imports/two-functions");
  return functions.used();
}
