// The minified text of a function keeps a decided callee a value, and the other functions of the file are minified too.
// Flags: --minify
const cases: ((o: any) => unknown)[] = [
  function (o) { return (true ? o.isCalledOnObject : o)(); },
  function (o) { return (true && o.isCalledOnObject!)(); },
  function (o) { return (process.env.NODE_ENV !== "never" ? o.isCalledOnObject : o)(); },
  function (o) { /* a comment */ return o.isCalledOnObject(); },
];
const object = { x: 1, isCalledOnObject() { return this?.x === 1; } };
const evaluate = (text: string) => new Function(atob(btoa("return " + text)))();
for (const f of cases) console.log(f(object), evaluate(String(f))(object), String(f).includes("comment"));
