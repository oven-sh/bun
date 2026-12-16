// RUN: link
void 0;
let a = 1;
globalThis.nothing({ a: a }, { a: (a) }, { "a": a }, { a: b }, { [a]: a }, { NaN: NaN });
// `a` stands for `a: a` and for `a: (a)`. A quoted key stays unless syntax is minified.
// CHECK: quotedSourceText="globalThis.nothing({ a }, { a }, { \x22a\x22: a }, { a: b }, { [a]: a }, { NaN: NaN })"
