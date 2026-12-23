// RUN: lower
// CHECK-LABEL: function {{*}}kind=Module
// CHECK: = FinishClass

// A private method, getter or setter is made here and named. `access` reaches it through the test
// of its name and the list that holds the function a decorator left.
// CHECK: [[testMethod]] = NewClosure function=
// CHECK-NEXT: [[method]] = NewClosure function=
// CHECK: [[name]] = Builtin builtin=CompilerHelpersNameDecorated
// CHECK-NEXT: = Call [[name]], -, [[method]], {{*}} @
// CHECK-NEXT: [[latestMethod]] = NewArray [[method]] contents=
// CHECK: = NewClosure [[testMethod]], [[latestMethod]] function=
// CHECK: [[methodResult]] = Call {{*}}, -, [[method]], {{*}} @
// CHECK: = TypeTest [[methodResult]] testedType=undefined
// CHECK: b{{*}}([[methodGiven]]):
// CHECK: ElemSet [[latestMethod]], {{*}}, [[methodGiven]] @
// CHECK: = String string="get #g"
// CHECK: = String string="set #s"

// A private accessor is given as `{ get, set }` of the functions that `access` reaches too.
// CHECK: = String string="#a"
// CHECK-NEXT: [[testAccessor]] = NewClosure function=
// CHECK-NEXT: [[get]] = NewClosure function=
// CHECK-NEXT: [[set]] = NewClosure function=
// CHECK-NEXT: [[latestAccessor]] = NewArray [[get]], [[set]] contents=
// CHECK-NEXT: = String string="accessor"
// CHECK: [[pair]] = NewObject -, [[get]], [[set]] layout=
// CHECK: = NewClosure [[testAccessor]], [[latestAccessor]] function=
// CHECK: builtin=CompilerHelpersRequireObject
// CHECK: [[getGiven]] = PropGet {{*}} key="get"
// CHECK: = TypeTest [[getGiven]] testedType=undefined
// CHECK: b{{*}}([[getKept]]):
// CHECK: ElemSet [[latestAccessor]], {{*}}, [[getKept]] @

// A private field has the same three functions, and takes initializers of its value.
// CHECK: = String string="#f"
// CHECK-NEXT: [[testField]] = NewClosure function=
// CHECK: [[latestField]] = NewArray {{*}}, {{*}} contents=
// CHECK-NEXT: = String string="field"
// CHECK: = NewClosure [[testField]], [[latestField]] function=
// CHECK: [[fieldResult]] = Call
// CHECK: = TypeTest [[fieldResult]] testedType=undefined
// CHECK: Return

// No member is defined on a holder.
// RUN(PUBLIC): lower
// PUBLIC-NOT: builtin=ObjectDefineProperty

// The functions of `access` ask the test of the name, then go through the list.
// RUN(ACCESS): lower
// ACCESS: [[requireObject]] = Builtin builtin=CompilerHelpersRequireObjectOfPrivateTest
// ACCESS-NEXT: = Call [[requireObject]], -, [[object]] @
// ACCESS-NEXT: = Call {{*}}, [[object]] @
// ACCESS: = Builtin builtin=CompilerHelpersIsObject
// ACCESS: [[action]] = String string="access private method"
// ACCESS-NEXT: [[require]] = Builtin builtin=CompilerHelpersRequirePrivateState
// ACCESS-NEXT: = Call [[require]], -, {{*}}, [[action]] @
// ACCESS: = String string="read from private field"
// ACCESS: = String string="write to private field"

// RUN(TEST): lower
// TEST-LABEL: function {{*}}name="#f" {{*}}kind=Method
// TEST-NOT: function f
// TEST: = PrivateHas

// RUN(GET): lower
// GET-LABEL: function {{*}}name="#f" {{*}}kind=Getter
// GET-NOT: function f
// GET: = PrivateGet

// RUN(SET): lower
// SET-LABEL: function {{*}}name="#f" {{*}}kind=Setter
// SET-NOT: function f
// SET: PrivateSet

declare const d: any;

export class C {
  @d #m() {}
  @d get #g() {
    return 1;
  }
  @d set #s(v: number) {}
  @d accessor #a = 1;
  @d #f = 2;
}
