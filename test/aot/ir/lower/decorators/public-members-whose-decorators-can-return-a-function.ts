// A method, a getter or a setter goes through the helper that the compiler knows where the type of
// a decorator does not say that it returns nothing.
// RUN: lower
// CHECK-LABEL: function {{*}}kind=Module
// CHECK: = FinishClass
// CHECK: [[method]] = String string="method"
// CHECK: [[createMethod]] = Builtin builtin=CompilerHelpersCreateElement
// CHECK-NEXT: [[element]] = Call [[createMethod]], -, [[method]],
// CHECK-NEXT: [[decorators]] = NewArray {{*}} contents=
// CHECK: [[apply]] = Builtin builtin=CompilerHelpersApplyMethodDecorators
// CHECK-NEXT: = Call [[apply]], -, [[decorators]], {{*}}, [[element]],
// CHECK: = String string="getter"
// CHECK: builtin=CompilerHelpersApplyMethodDecorators
// CHECK: = String string="setter"
// CHECK: builtin=CompilerHelpersApplyMethodDecorators

// A decorator that is declared to return nothing is called by the program.
// CHECK: [[kept]] = PropGet {{*}} key="kept"
// CHECK: = Call {{*}}, -, [[kept]], {{*}} @
// CHECK-NOT: CompilerHelpersApplyMethodDecorators
// CHECK: Return

declare const d: any;
declare const nothing: (value: unknown, context: unknown) => void;

export class C {
  @d m() {}
  @d get g() {
    return 1;
  }
  @d set s(v: number) {}
  @nothing kept() {}
}
