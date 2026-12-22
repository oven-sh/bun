// Flags: --define=a.b.c="abc" --define=a["x-y"]=1n --define=a.é=2 --define=a.max=Math.max --define=a.held=held.inner --define=import.meta.env.MODE="mode" --development
// Reference: bun build --compile
// A key is matched however its links are written, and the chain goes on behind it.
globalThis.held = {
  inner: {
    name: "inner",
    self() {
      return this.name;
    },
  },
};
console.log(a["b"].c, a.b["c"], a?.b.c, a.b?.c, a?.["b"]?.["c"], a["x-y"], a["é"], import.meta.env?.["MODE"]);
console.log(a?.b.c.length, a?.b.c.toUpperCase(), a?.b.c?.[1], a?.b.c.missing?.x, (a?.b).c, typeof a?.b.c);
console.log(a?.max(1, 2), a.max?.(3, 4), a?.held.self(), a?.held?.name, delete a?.held.name, held.inner.name);
if (a?.b.c !== "abc") console.log("dead");
(a => console.log(a?.b.c, a["x-y"]))({ b: { c: "local" } });
// Nobody asked for this one.
Object.assign(process.env, { NODE_ENV: "at run time" });
console.log(process.env.NODE_ENV, process.env["NODE_ENV"], process.env?.NODE_ENV);
