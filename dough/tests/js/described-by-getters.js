// What describes a property may compute its parts.
for (const part of ["value", "writable", "enumerable", "configurable", "get", "set"]) {
  const all = [], given = part === "get" || part === "set" ? "() => i" : part === "value" ? "'v' + i" : "i & 1";
  const run = new Function("o", "i", "all", `Object.defineProperty(o, "${part}" + (i & 1), { get ${part}() { all.push(i); return ${given}; } }); return o;`);
  for (let i = 0; i < 300; i++) {
    const it = Object.getOwnPropertyDescriptor(run(i & 2 ? {} : [], i, all), part + (i & 1));
    all.push(typeof it.value, it.value, it.writable, it.enumerable, it.configurable, typeof it.get, typeof it.set);
  }
  console.log(part, all.length, all.slice(-16).join());
}
