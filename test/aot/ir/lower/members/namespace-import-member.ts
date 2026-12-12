// RUN: lower
// CHECK-LABEL: function {{*}}name="call"
// CHECK-NOT: PropGet
// CHECK: = GetModuleVariable
// CHECK-NOT: PropGet
// CHECK-NOT: ModuleNamespace
// CHECK: = Call {{*}}calleeName="ns.f"
// CHECK-LABEL: function {{*}}name="callWithThis"
// CHECK-NOT: PropGet
// CHECK: = GetModuleVariable
// CHECK-NOT: PropGet
// CHECK: = ModuleNamespace module=m
// CHECK-NOT: PropGet
// CHECK: = Call [[reader]], [[namespace]] calleeName="readers.own"
// CHECK-LABEL: function {{*}}name="computed"
// CHECK-NOT: GetModuleVariable
// CHECK: = ModuleNamespace module=m
// CHECK: = ElemGet
// CHECK-LABEL: function {{*}}name="read"
// CHECK-NOT: ModuleNamespace
// CHECK-NOT: PropGet
// CHECK: = GetModuleVariable
// CHECK-NOT: ModuleNamespace
// CHECK-NOT: PropGet
// CHECK: Return

// A function that doesn't read `this` gets none, as in a bundle.
import * as ns from "./imports/values";
import * as readers from "./imports/reads-this";

export function call() {
  return ns.f();
}

export function callWithThis() {
  return readers.own();
}

export function computed(k: keyof typeof ns) {
  return ns[k];
}

export function read() {
  return ns.a;
}
