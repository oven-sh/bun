// RUN: lower
// CHECK-LABEL: function {{*}}kind=Module
// CHECK: [[undefined]] = Undefined
// CHECK-NEXT: PutModuleVariable [[undefined]] variable=[[outer]] @
// CHECK: [[class]] = FinishClass
// CHECK-NEXT: PutModuleVariable [[class]] variable=[[outer]] @
// CHECK: = CallDirect
// CHECK: [[decorated]] = Call {{*}}, [[class]] @
// CHECK-NEXT: PutModuleVariable [[decorated]] variable=[[outer]] @
// CHECK: [[other]] = FinishClass
// CHECK-NOT: PutModuleVariable
// CHECK: = CallDirect
// CHECK-NEXT: PutModuleVariable [[other]] variable=[[around]] @
// CHECK-LABEL: function {{*}}kind=Initializer
// CHECK: = GetModuleVariable variable=[[outer]] @

declare const d: any;
declare function f(): number;

@d
class C {
  static a = C;
}

@d
class E {
  static a = f();
  m() {
    return E;
  }
}

export function read() {
  return [C, E];
}
