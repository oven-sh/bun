// The scanner is native, and calls back for everything that it finds.
import { best, each, scan } from "./scanner.ts";

let source = "<catalog>";
for (let i = 0; i < 5000; i++) source += `<item id="${i}" price="${(i * 7919) % 1000}"><name>Item ${i}</name><tag>t${i % 13}</tag></item>`;
source += "</catalog>";

class Collector {
  prices: number[] = [];
  letters = 0;
  deepest = 0;
  open(name: string, depth: number) {
    if (depth > this.deepest) this.deepest = depth;
  }
  attribute(name: string, value: string) {
    if (name === "price") this.prices.push(+value);
  }
  text(from: number, to: number) {
    this.letters += to - from;
  }
  close(name: string) {}
}

const start = performance.now();
let last = new Collector(), elements = 0, top: number[] = [];
for (let i = 0; i < Number(process.argv[2] ?? 20); i++) {
  const { prices } = (last = new Collector());
  elements = scan(source, last);
  top = best(prices.length, 5, (a, b) => prices[a] > prices[b]);
}
console.error(`${(performance.now() - start).toFixed(0)} ms`);
console.log(elements, last.deepest, last.letters, top);

try {
  scan("<a><b></a>", last);
} catch (e) {
  console.log(String(e));
}
const pages = ["<p>one</p>", "<p><b>two</b></p>"];
console.log(await each({ next: async () => pages.shift() ?? null }, async page => console.log(page, scan(page, new Collector()))));
