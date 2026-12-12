// The arm that `toString()` keeps of a decided conditional is a value and no reference, with type syntax inside or around it too.
// @ts-nocheck
const cases: ((a: any, o: any) => unknown)[] = [
  function (a, o) { return (true ? o.isCalledOnObject! : a)(); },
  function (a, o) { return (true && (o.isCalledOnObject as any))(); },
  function (a, o) { return (true ? o.isCalledOnObject : a)!(); },
  function (a, o) { return ((true ? o.isCalledOnObject : a) as any)(); },
  function (a, o) { try { return typeof ((true ? missing : a) as any); } catch (error) { return error.name; } },
  function (a, o) { return delete (true ? a : o); },
];
const make = () => ({ x: 1, isCalledOnObject() { return this?.x === 1; } });
for (const f of cases) console.log(f(1, make()), new Function("return (" + f + ")")()(1, make()));
