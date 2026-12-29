// RUN: link
// CHECK-LABEL: function {{*}}name="unused"
// CHECK-NOT: OmittedFromExecutable
// CHECK: Return
// CHECK-LABEL: function {{*}}name="used"
// CHECK-NOT: OmittedFromExecutable
// CHECK: Return
// CHECK-LABEL: function {{*}}name="helper"
// CHECK-NOT: OmittedFromExecutable
// CHECK: Return
// CHECK-LABEL: function {{*}}name="helperOfUnused"
// CHECK-NOT: OmittedFromExecutable
// CHECK: Return

// The result of `import()` holds every export, because the name that is read is computed.
export async function load(name: "used" | "unused"): Promise<number> {
  const functions = await import("./imports/two-functions");
  return functions[name]();
}
