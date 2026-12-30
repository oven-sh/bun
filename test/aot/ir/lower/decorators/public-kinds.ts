// RUN: lower
// CHECK-LABEL: function {{*}}kind=Module
// CHECK-NOT: CompilerHelpers
// CHECK: DefineMethod {{*}}, [[getter]] {{*}}methodKind=Getter{{*}}key="g"
// CHECK: DefineMethod {{*}}, [[setter]] {{*}}methodKind=Setter{{*}}key="s"
// CHECK: DefineMethod {{*}}, [[get]] {{*}}methodKind=Getter{{*}}key="a"
// CHECK: DefineMethod {{*}}, [[set]] {{*}}methodKind=Setter{{*}}key="a"
// CHECK: [[class]] = FinishClass
// CHECK: builtin=CompilerHelpersCreateDecoratorMetadata

// A method is read from its holder, and stored there once where a decorator returned another one.
// CHECK: [[prototype]] = PropGet [[class]] key="prototype"
// CHECK-NEXT: [[method]] = PropGet [[prototype]] key="m"
// CHECK: [[methodResult]] = Call {{*}}, -, [[method]], {{*}} @
// CHECK: [[require]] = Builtin builtin=CompilerHelpersRequireFunction
// CHECK-NEXT: = Call [[require]], -, [[methodResult]] @
// CHECK-NEXT: = TypeTest [[methodResult]] testedType=undefined
// CHECK: PropSet [[prototype]], {{*}} key="m"

// A getter and a setter are the functions that the class was made with, and the program defines
// the member again where a decorator returned another one.
// CHECK: [[getterResult]] = Call {{*}}, -, [[getter]], {{*}} @
// CHECK: = TypeTest [[getterResult]] testedType=undefined
// CHECK: [[defineGetter]] = Builtin builtin=ObjectDefineProperty
// CHECK: = Call [[defineGetter]], {{*}} @
// CHECK: [[setterResult]] = Call {{*}}, -, [[setter]], {{*}} @
// CHECK: = TypeTest [[setterResult]] testedType=undefined
// CHECK: [[defineSetter]] = Builtin builtin=ObjectDefineProperty
// CHECK: = Call [[defineSetter]], {{*}} @

// An accessor is given as `{ get, set }`, and the program reads `get`, `set` and `init` of what its
// decorator returned. The member is listed among the keys of its holder.
// CHECK: [[pair]] = NewObject -, [[get]], [[set]] layout=
// CHECK-NEXT: [[target]] = FinishObject [[pair]]
// CHECK: [[accessorResult]] = Call {{*}}, -, [[target]], {{*}} @
// CHECK: [[requireObject]] = Builtin builtin=CompilerHelpersRequireObject
// CHECK-NEXT: = Call [[requireObject]], -, [[accessorResult]] @
// CHECK-NEXT: = TypeTest [[accessorResult]] testedType=undefined
// CHECK: b{{*}}([[accessorGiven]]):
// CHECK-NEXT: = PropGet [[accessorGiven]] key="get"
// CHECK: = PropGet [[accessorGiven]] key="set"
// CHECK: [[init]] = PropGet [[accessorGiven]] key="init"
// CHECK-NEXT: [[requireInit]] = Builtin builtin=CompilerHelpersRequireFunction
// CHECK-NEXT: = Call [[requireInit]], -, [[init]] @
// CHECK: builtin=ObjectDefineProperty
// CHECK: builtin=ObjectDefineProperty
// CHECK: builtin=ObjectDefineProperty

// What the decorator of a field returned is an initializer of its value.
// CHECK: = String string="field"
// CHECK: [[fieldResult]] = Call
// CHECK: = TypeTest [[fieldResult]] testedType=undefined
// CHECK: b{{*}}([[initializer]]):
// CHECK-NEXT: AppendElement {{*}}, [[initializer]] @
// CHECK: PropDefine [[class]], {{*}} key=Symbol.for("Symbol.metadata")
// CHECK-NOT: CompilerHelpers
// CHECK: Return

// RUN(PRIVATE): lower
// PRIVATE-NOT: CompilerHelpersRequirePrivateState
// PRIVATE-NOT: CompilerHelpersNameDecorated

declare const d: (value: unknown, context: unknown) => void;

export class C {
  @d m() {}
  @d get g() {
    return 1;
  }
  @d set s(v: number) {}
  @d accessor a = 1;
  @d f = 2;
}
