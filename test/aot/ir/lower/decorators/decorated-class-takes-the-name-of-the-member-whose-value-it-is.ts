// RUN: lower
// CHECK-LABEL: function {{*}}kind=Initializer
// CHECK: [[kept]] = String string="Kept"
// CHECK: = NewObject -, {{*}}, [[kept]],
// CHECK: [[marked]] = String string="Marked"
// CHECK: = NewObject -, {{*}}, [[marked]],
// CHECK-LABEL: function {{*}}name="Kept" {{*}}kind=BaseConstructor
// CHECK-LABEL: function {{*}}name="Marked" {{*}}kind=BaseConstructor
// CHECK-LABEL: function {{*}}name="Bare" {{*}}kind=BaseConstructor

declare const d: any;

export class Holder {
  accessor Kept = @d class {};
  @d Marked = @d class {};
  accessor Bare = class {};
}
