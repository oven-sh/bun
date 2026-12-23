// The text of a class without a name is the class as it is written, without its types. `bun run` prints the class anew and begins the body and each member on a new line, whatever the source does.
// So a class that is written as `bun run` prints it has the same lines in both, and the text of any other class differs in its white space alone: that one is printed without it.
// No line is printed with the blanks in front of it: `bun run` sets them by how deep the class stands, and the fuzzer runs this file inside a function too.
class Base {}
const empty = class {
};
const heir = class extends Base {
};
const filled = class {
  static made = 1;
  field = 2;
  method() {
    return this.field;
  }
};
for (const asPrinted of [empty, heir, filled]) console.log(JSON.stringify(String(asPrinted).replace(/\n +/g, "\n")));

const withoutWhiteSpace = (text: string) => JSON.stringify(text.replace(/\s+/g, ""));
const under = (key: string) => class { static [key] = 1; };
const inOneLine: Function[] = [
  class { }, class {}, class  {   }, class extends Base { }, class extends Base{}, under("made"),
  class { field: number = 2; method(value: number): number { return value; } },
  class<Kind> { inner(value: Kind): unknown { return class { }; } },
];
for (const written of inOneLine) console.log(withoutWhiteSpace(String(written)));
console.log(withoutWhiteSpace(String(new (inOneLine[7] as any)().inner(1))));
// A template asks for the text, and so does a call under a name that is made at run time.
const name = ["to", "String"].join("");
console.log(withoutWhiteSpace(`${class { }}`), withoutWhiteSpace((class { } as any)[name]()));
