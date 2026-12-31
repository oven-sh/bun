// RUN: link
// CHECK: variable {{*}}name="OnClass" {{*}}} place=
// CHECK: variable {{*}}name="OnConstructorParameter" {{*}}} place=
// CHECK: variable {{*}}name="OnMembers" {{*}}flags=[IsImmutable]
// The name inside the class.
// CHECK: variable {{*}}name="OnClass" {{*}}flags=[IsImmutable]

declare const d: any;

@d
export class OnClass {
  static inner = () => OnClass;
}

export class OnConstructorParameter {
  constructor(@d a: number) {}
}

export class OnMembers {
  constructor(a: number) {}
  @d method(@d a: number) {}
}
