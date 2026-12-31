// RUN: lower
// CHECK-LABEL: function {{*}}name="copied"
// CHECK: [[made]] = CopyObject
// CHECK-NEXT: CopyDataProperties [[made]]
// CHECK-LABEL: function {{*}}name="dated"
// CHECK-NOT: = CopyObject
// CHECK: = NewObject {{*}}layout=
// CHECK-LABEL: function {{*}}name="opened"
// CHECK-NOT: = CopyObject
// CHECK: = NewObject {{*}}layout=

// A type with an index signature whose named members may all be missing promises no name, so a literal that begins with a spread of it begins as a copy. A named member that must be there gives the literal a layout, and so does a type of optional members without an index signature.
interface Props {
  key?: string;
  [name: string]: unknown;
}

interface Dated {
  date: number;
  [name: string]: unknown;
}

interface Opened {
  width?: number;
}

export function copied(first: Props, second: Props) {
  return { ...first, ...second };
}

export function dated(first: Dated, second: Dated) {
  return { ...first, ...second };
}

export function opened(first: Opened, second: Opened) {
  return { ...first, ...second };
}
