import { measure } from "./harness.ts";

class Node {
  readonly children: Node[] = [];
  readonly attributes: [string, string][] = [];
  constructor(
    readonly tag: string,
    readonly text: string | null,
  ) {}
}

class Printer {
  private out = "";
  private depth = 0;

  private line(s: string): void {
    this.out += "  ".repeat(this.depth) + s + "\n";
  }

  print(n: Node): void {
    const open = "<" + n.tag + n.attributes.map(([k, v]) => ` ${k}="${v}"`).join("") + ">";
    if (n.text !== null) return this.line(`${open}${n.text}</${n.tag}>`);
    this.line(open);
    this.depth++;
    for (const c of n.children) this.print(c);
    this.depth--;
    this.line(`</${n.tag}>`);
  }

  finish(): string {
    return this.out;
  }
}

const TAGS = ["div", "span", "section", "p", "a", "li"];
let x: i32 = 1;
function make(depth: int): Node {
  x = (Math.imul(x, 1103515245) + 12345) | 0;
  const n = new Node(TAGS[(x >>> 16) % 6], depth === 0 ? "text " + (x >>> 20) : null);
  if ((x & 256) !== 0) n.attributes.push(["class", "c" + (x >>> 24)]);
  if ((x & 512) !== 0) n.attributes.push(["id", "n" + (x >>> 12)]);
  for (let i = 0; i < 4 && depth > 0; i++) n.children.push(make(depth - 1));
  return n;
}
const root = make(7);

measure(8, () => {
  let sum = 0;
  for (let round = 0; round < 10; round++) {
    const p = new Printer();
    p.print(root);
    const text = p.finish();
    sum += text.length + text.charCodeAt(text.length >> 1);
  }
  return sum;
});
