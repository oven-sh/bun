// `<T>{ .. }` is what `toString()` keeps of a decided expression at the start of a statement or of an arrow's body.
const cases: ((a: any, o: any) => unknown)[] = [
  function (a, o) { return (() => true ? <any>{ x: a } : o)(); },
  function (a, o) { return (() => true ? <any><unknown>{ x: a } : o)(); },
  function (a, o) { return (() => true ? <any>{ x: a }.x : o)(); },
  function (a, o) { return (() => true ? { x: a } as any : o)(); },
  function (a, o) { const b = a
    true && <any>{ x: a++ }
    return [a, b]; },
];
const make = () => ({ x: 1, isCalledOnObject() { return this?.x === 1; } });
for (const f of cases) console.log(f(1, make()), new Function("return (" + f + ")")()(1, make()));
