// A program that can set `Symbol.metadata` asks as it runs which symbol its decorated classes hold their metadata under.
// RUN: lower
// CHECK-LABEL: function {{*}}kind=Module
// CHECK: [[create]] = Builtin builtin=CompilerHelpersCreateDecoratorMetadataUnderAnySymbol
// CHECK: [[metadata]] = Call [[create]], -, {{*}} @
// CHECK: [[set]] = Builtin builtin=CompilerHelpersSetDecoratorMetadataUnderSetSymbol
// CHECK-NEXT: [[isHeld]] = Call [[set]], -, [[class]], [[metadata]] @
// CHECK: = ToBoolean [[isHeld]] @
// CHECK: PropDefine [[class]], [[metadata]] key=Symbol.for("Symbol.metadata")

declare const d: any;

(Symbol as any).metadata ??= Symbol("Symbol.metadata");

@d
class C {}

export { C };
