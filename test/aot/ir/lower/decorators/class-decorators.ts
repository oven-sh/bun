// RUN: lower
// CHECK-LABEL: function {{*}}kind=Module
// CHECK: [[decorator]] = PropGet {{*}}key="d"
// CHECK: = NewClass
// CHECK: [[class]] = FinishClass
// CHECK: [[metadata]] = Call {{*}}, -, {{*}} @
// CHECK: [[initializers]] = NewArray contents=
// CHECK: [[done]] = NewArray {{*}} contents=
// CHECK: [[add]] = NewClosure [[done]], [[initializers]] function=
// CHECK: = NewObject -, {{*}}, [[add]] layout=
// CHECK: [[result]] = Call [[decorator]], -, [[class]], {{*}} @
// CHECK: ElemSet [[done]],
// CHECK: [[require]] = Builtin builtin=CompilerHelpersRequireFunction
// CHECK-NEXT: = Call [[require]], -, [[result]] @
// CHECK-NEXT: = TypeTest [[result]] testedType=undefined
// CHECK: PropDefine [[class]], [[metadata]] key=Symbol.for("Symbol.metadata")
// CHECK: b{{*}}([[returned]]):
// CHECK-NEXT: [[set]] = Builtin builtin=CompilerHelpersSetDecoratorMetadata
// CHECK-NEXT: = Call [[set]], -, [[returned]], [[metadata]] @
// CHECK: = CallDirect
// CHECK: [[found]] = ElemGet [[initializers]],
// CHECK: = TypeTest [[found]] testedType=undefined
// CHECK: = Call {{*}}, [[decorated]] @
// CHECK-LABEL: function {{*}}name="addInitializer"
// CHECK: builtin=CompilerHelpersCheckInitializer
// CHECK: AppendElement

// The class is handed to no helper that could change it, so its members stay known.
// RUN(HELPERS): lower
// HELPERS-NOT: CompilerHelpersNameDecorated

declare const d: any;

@d
class C {
  static x = 1;
}

export { C };
