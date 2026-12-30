// RUN(INSTANCE): lower
// INSTANCE-LABEL: function {{*}}kind=Initializer{{*}}thisType={type=L{{*}}}
// INSTANCE: b0([[received]]
// INSTANCE: [[this]] = Convert [[received]] declared={type=object flags=[IsFromCompiler, IsClaim]}
// INSTANCE: [[initial]] = Call {{*}}calleeName="f"
// INSTANCE: [[lists]] = GetModuleVariable
// INSTANCE: = TypeTest [[lists]] testedType=undefined
// INSTANCE: [[found]] = ElemGet
// INSTANCE: = TypeTest [[found]] testedType=undefined
// INSTANCE: b{{*}}([[values]]):
// INSTANCE: Jump -> next b{{*}}({{*}}, [[initial]])
// INSTANCE: [[valueItem]] = ElemGet [[values]],
// INSTANCE: = TypeTest [[valueItem]] testedType=undefined
// INSTANCE: = Call {{*}}, [[this]], {{*}} @
// INSTANCE: b{{*}}([[value]]):
// INSTANCE: PropDefine [[this]], [[value]] key="a"
// INSTANCE: [[foundExtra]] = ElemGet
// INSTANCE: = TypeTest [[foundExtra]] testedType=undefined
// INSTANCE: b{{*}}([[extra]]):
// INSTANCE: [[item]] = ElemGet [[extra]],
// INSTANCE: = TypeTest [[item]] testedType=undefined
// INSTANCE: = Call {{*}}, [[this]] @
// INSTANCE: PropDefine [[this]], {{*}}key="last"
// INSTANCE-NOT: = Call
// INSTANCE: Return

// RUN(LAST): lower
// LAST-LABEL: function {{*}}name="C"{{*}}kind=BaseConstructor
// LAST: = CallDirect [[this]] function=
// LAST: [[found]] = ElemGet
// LAST: = TypeTest [[found]] testedType=undefined
// LAST: b{{*}}([[extra]]):
// LAST: [[item]] = ElemGet [[extra]],
// LAST: = TypeTest [[item]] testedType=undefined
// LAST: = Call {{*}}, [[this]] @
// LAST: Return [[this]]

// RUN(STATIC): lower
// STATIC-LABEL: function {{*}}kind=Initializer{{*}}thisType={type=function flags=[IsFromCompiler]}
// STATIC: b0([[received]]
// STATIC: [[class]] = Convert [[received]] declared={type=object flags=[IsFromCompiler, IsClaim]}
// STATIC-NOT: PutModuleVariable
// STATIC: [[found]] = ElemGet
// STATIC: = TypeTest [[found]] testedType=undefined
// STATIC: b{{*}}([[values]]):
// STATIC: [[valueItem]] = ElemGet [[values]],
// STATIC: = TypeTest [[valueItem]] testedType=undefined
// STATIC: = Call {{*}}, [[class]], {{*}} @
// STATIC: PropDefine [[class]], {{*}}key="b"
// STATIC: [[foundExtra]] = ElemGet
// STATIC: = TypeTest [[foundExtra]] testedType=undefined
// STATIC: b{{*}}([[extra]]):
// STATIC: [[item]] = ElemGet [[extra]],
// STATIC: = TypeTest [[item]] testedType=undefined
// STATIC: = Call {{*}}, [[class]] @
// STATIC-NOT: PutModuleVariable
// STATIC: Return

declare const d: any;
declare function f(): unknown;

export class C {
  @d a = f();
  @d last = 1;
  @d static b = 1;
}
