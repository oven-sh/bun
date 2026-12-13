// RUN: lower
// CHECK-LABEL: function {{*}}name="C"{{*}}kind=BaseConstructor
// CHECK: = CallDirect [[this]] function=
// CHECK: [[found]] = ElemGet
// CHECK: = TypeTest [[found]] testedType=undefined
// CHECK: b{{*}}([[extra]]):
// CHECK: [[item]] = ElemGet [[extra]],
// CHECK: = TypeTest [[item]] testedType=undefined
// CHECK: = Call {{*}}, [[this]] @
// CHECK: PropSet [[this]], {{*}}key="n"
// CHECK: Return

declare const d: any;

export class C {
  @d last = 1;
  constructor(public n: number) {}
}
