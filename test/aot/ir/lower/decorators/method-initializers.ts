// RUN(METHOD): link
// METHOD: layout [[layout]] kind=Instance name="WithMethod"
// METHOD: function {{*}}kind=Initializer{{*}}thisType={type=[[layout]]}
// METHOD: b0([[received]]
// METHOD: [[this]] = Convert [[received]] declared={type=object flags=[IsFromCompiler, IsClaim]}
// METHOD-NOT: PropDefine
// METHOD: [[found]] = ElemGet
// METHOD: = TypeTest [[found]] testedType=undefined
// METHOD: b{{*}}([[list]]):
// METHOD: [[item]] = ElemGet [[list]],
// METHOD: = TypeTest [[item]] testedType=undefined
// METHOD: = Call {{*}}, [[this]] @
// METHOD: PropDefine [[this]], {{*}}key="x"

// RUN(FIELD): link
// FIELD: layout [[layout]] kind=Instance name="WithField"
// FIELD: function {{*}}kind=Initializer{{*}}thisType={type=[[layout]]}
// FIELD: b0([[received]]
// FIELD: [[this]] = Convert [[received]] declared={type=object flags=[IsFromCompiler, IsClaim]}
// FIELD-NOT: = Call {{*}}, [[this]] @
// FIELD: PropDefine {{*}}key="f"

declare const d: any;

export class WithMethod {
  x = 1;
  @d m() {}
}

export class WithField {
  @d f = 1;
}
