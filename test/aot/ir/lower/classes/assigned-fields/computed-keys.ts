// RUN: lower
// CHECK: function {{*}}name="SignedNumber" {{*}}kind=BaseConstructor
// CHECK-NOT: Define
// CHECK: PropSet {{*}}key="-1"
// CHECK-NOT: Define
// CHECK: PropSet {{*}}key="a"
// CHECK-NOT: Define
// CHECK: function {{*}}name="FirstConstant" {{*}}kind=BaseConstructor
// CHECK-NOT: Define
// CHECK: PropSet {{*}}key="b"
// CHECK-NOT: Define
// CHECK: function {{*}}name="Variable" {{*}}kind=BaseConstructor
// CHECK-NOT: Define
// CHECK: ElemSet
// CHECK: PropSet {{*}}key="c"
// CHECK-NOT: Define

const first = "first";
declare function f(): void;
f();
let variable = "variable";
variable += "s";

export class SignedNumber {
  [-1] = 1;
  a = 2;
  unset?: number;
}

export class FirstConstant {
  [first] = 1;
  b = 2;
  unset?: number;
}

export class Variable {
  [variable] = 1;
  c = 2;
  unset?: number;
}
