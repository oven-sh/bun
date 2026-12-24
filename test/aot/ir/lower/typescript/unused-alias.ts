// RUN: lower
// CHECK-LABEL: function {{*}}kind=Module
// CHECK: = PropGet {{*}}key="b"
// CHECK: = PropGet {{*}}key="c"

// RUN(UNUSED): lower
// UNUSED-NOT: = PropGet {{*}}key="a"
// UNUSED-NOT: = PropGet {{*}}key="e"

namespace N {
  export const a = 1;
  export const b = 2;
  export const c = 3;
  export const e = 5;
}

import unused = N.a;

export import exported = N.b;

export namespace M {
  import inner = N.c;
  import unusedInner = N.e;
  export const d = inner;
}
