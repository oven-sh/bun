// RUN: link
// CHECK: variable [[e]] name="E" {{*}}flags=[IsImmutable]
// CHECK: PutModuleVariable
// CHECK-NOT: PutModuleVariable
// CHECK: [[created]] = FinishObject
// CHECK-NEXT: PutModuleVariable [[created]] variable=[[e]] @

// The first store is of the object and not of `undefined`. The second declaration stores only if it finds no object.
export namespace N {
  enum E {
    A,
  }
  enum E {
    B = 1,
  }
  export const read = () => E;
}
