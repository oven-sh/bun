// RUN: lower
// CHECK-LABEL: function {{*}}kind=Module
// CHECK: = FinishClass
// CHECK: = CallDirect
// CHECK-NOT: PropSet
// CHECK: = Builtin builtin=CompilerHelpersDecorateProperty
// CHECK-LABEL: function {{*}}kind=Initializer
// CHECK: PropDefine {{*}}key="a"
// CHECK: PropSet {{*}}key="b"
// CHECK: [[arrow]] = NewClosure
// CHECK: PropSet {{*}}[[arrow]] key="c"
// CHECK: Return

declare const d: any;
declare function f(): number;

export class C extends d {
  static a = f();
  @d static b = f();
  @d static c = () => [C, this];
}
