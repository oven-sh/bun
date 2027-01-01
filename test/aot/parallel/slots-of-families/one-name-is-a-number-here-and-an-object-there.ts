// Layouts of one family keep the narrow slots that each would have alone. Code that gets several of them tells them apart.
const enum Flags {
  None = 0,
  First = 1 << 0,
  Second = 1 << 1,
}
interface Flow {
  flags: Flags;
  id: number;
}
class Sym {
  constructor(
    public flags: Flags,
    public id: number,
    public name: string,
    public parent: Sym | undefined,
  ) {}
}
class Traced {
  constructor(
    public flags: string[] | undefined,
    public id: number,
    public display: string,
    public next: Traced | undefined,
  ) {}
}
const flagsOf = (flow: Flow) => flow.flags;
const all: any[] = [];
for (let i = 0; i < 4; i++) {
  const flow: Flow = { flags: i, id: i };
  all.push(flow, new Sym(1 << i, i, `s${i}`, undefined), new Traced([`f${i}`], i, `t${i}`, undefined));
  console.log(flagsOf(flow));
}
new Function("all", "all[0].id = 0.5; all[1].added = all[2]; all[2].flags = undefined")(all);
Bun.gc(true);
for (const value of all) console.log(value.flags, value.id, JSON.stringify(value));
