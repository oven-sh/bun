// RUN: link
// CHECK: layout [[c]] kind=Instance name="C" {{*}}fields=[{key=#"class brand"@[[c]] declared={type=classtoken flags=[IsFromCompiler]} flags=[IsRequired, IsPrivate, IsImmutable, IsBrand, IsHidden, IsBrandOfMethods]}, {key=#"#1"@[[c]] declared={type={{*}}} flags=[IsRequired, IsPrivate, IsHidden]}, {key=#"#2"@[[c]] declared={type={{*}}} flags=[IsRequired, IsPrivate, IsHidden]}]

// RUN(METHOD): link
// METHOD-NOT: layout {{*}}key=#"#m"

declare const d: any;

export class C {
  #m() {}
  accessor v = 1;
  @d accessor w = 1;
}
