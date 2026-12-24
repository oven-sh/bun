// Erasing the `<T>` that starts a line must not make the line continue the one in front, whose last operand is left out.
const cases: ((a: any) => unknown)[] = [
  function (a) { const b = true ? a : () => {}
    <any>(a++)
    return [a, b]; },
  function (a) { const b = true ? a : () => {}
    <any>{ x: a++ }
    return [a, b]; },
  function (a) { const b = true ? a : () => {}
    <any>[a++]
    return [a, b]; },
];
for (const f of cases) console.log(f(1), new Function("return (" + f + ")")()(1));
