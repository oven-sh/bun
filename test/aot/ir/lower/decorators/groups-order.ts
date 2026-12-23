// RUN: lower
// CHECK-LABEL: function {{*}}kind=Module
// CHECK: = FinishClass
// CHECK: = String string="sm"
// CHECK: = String string="m"
// CHECK: = String string="sf"
// CHECK: = String string="f"
// CHECK: PropDefine {{*}} key=Symbol.for("Symbol.metadata")

declare const d: any;

export class C {
  @d f = 1;
  @d static sf = 2;
  @d m() {}
  @d static sm() {}
}
