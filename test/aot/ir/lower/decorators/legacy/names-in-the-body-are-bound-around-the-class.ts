// RUN: lower
// CHECK-LABEL: function {{*}}kind=Module
// CHECK: [[class]] = FinishClass
// CHECK-NEXT: PutModuleVariable [[class]] variable=[[outer]] @
// CHECK: [[decorated]] = Call {{*}}, [[class]] @
// CHECK-NEXT: PutModuleVariable [[decorated]] variable=[[outer]] @
// CHECK: = FinishClass
// CHECK: PutModuleVariable {{*}} variable=[[inner]] @
// CHECK: PutModuleVariable {{*}} variable=[[around]] @
// CHECK-LABEL: function {{*}}name="read"
// CHECK: = GetModuleVariable variable=[[outer]] @
// CHECK: = GetModuleVariable variable=[[around]] @
// CHECK-LABEL: function {{*}}name="C" {{*}}flags=[HasNewTarget, IsChecked]
// CHECK-LABEL: function {{*}}name="m"
// CHECK: = GetModuleVariable variable=[[outer]] @
// CHECK-LABEL: function {{*}}name="E" {{*}}flags=[HasNewTarget, IsChecked, HasExplicitName]
// CHECK-LABEL: function {{*}}name="m"
// CHECK: = GetModuleVariable variable=[[inner]] @

declare const d: any;

@d
class C {
  m() {
    return C;
  }
}

class E {
  @d p = 1;
  m() {
    return E;
  }
}

export function read() {
  return [C, E];
}
