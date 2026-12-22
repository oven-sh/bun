// a greatest: an element is a Proxy that counts its reads, in turn 0
class Links {
  kind: number;
  constructor(kind: number) {
    this.kind = kind;
  }
}
class Sym {
  flags: number;
  links: Links;
  constructor(flags: number, links: Links) {
    this.flags = flags;
    this.links = links;
  }
}
function spoiled(kind: number) {
  const links = new Links(kind);
  (links as any).kind = "k" + kind;
  return links;
}
let calls = 0;
function run(list: Sym[]) {
  let greatest = -1;
  for (let i = 0; i < list.length; i++) {
    const kind = list[i].links.kind;
    if (kind > greatest) greatest = kind;
  }
  return greatest;
}
function clean() {
  const list: Sym[] = [];
  for (let i = 0; i < 7; i++) list.push(new Sym(i, new Links(i * 2)));
  return list;
}
function look(list: Sym[]) {
  let answer: unknown;
  try {
    answer = run(list);
  } catch (error) {
    answer = (error as Error).name;
  }
  console.log(String(answer), calls);
}
const plain = clean();
for (let i = 0; i < 3; i++) look(plain);
{
  const at = 0;
  const list = clean();
  list[at] = new Proxy(new Sym(at, new Links(at + 30)), {
    get(target, key, receiver) {
      calls++;
      return Reflect.get(target, key, receiver);
    },
  });
  look(list);
  look(list);
}
look(plain);
