import { inspect, parseEnv } from "node:util";
import { peak } from "./peak.mjs";

const [name, scale] = [process.argv[2], +process.argv[3]];
const sized = count => Math.ceil(count * scale);
const zeros = count => JSON.parse("[" + "0,".repeat(sized(count)) + "1]");
const lines = (count, end) => Array.from({ length: sized(count) }, (_, n) => "k" + n + "=" + (n & 7)).join(end);
const ends = o => JSON.stringify(Object.entries(o).filter((_, n, all) => n < 4 || n > all.length - 4));
const cases = {
  spread: () => ({ ..."ab".repeat(sized(1e6)) })[1001],
  assign: () => Object.assign({}, zeros(2e6))[1001],
  clone: () => structuredClone(zeros(6e6)).length,
  inspect: () => inspect(Object.assign(zeros(4e6), { last: 1 })).replace(/\s/g, ""),
  variables: () => parseEnv(lines(1e6, "\n")).k1001,
  cookies: () => new Bun.CookieMap(lines(1e6, "; ")).toJSON().k1001,
  json5: () => Bun.JSON5.parse("[" + "[],".repeat(sized(2e6)) + "0]").length,
  lengths: () => Array.from({ length: sized(40) }, () => Object.assign([1], { length: 2e6 })).at(-1).length,
  async form() {
    const headers = { "content-type": "application/x-www-form-urlencoded" };
    return [...(await new Response("a&".repeat(sized(1e6)), { headers }).formData())].length;
  },
  odd() {
    const long = () => Array.from({ length: 2000 }, (_, n) => n);
    const lists = [
      long(),
      long(),
      long(),
      Object.assign(long(), { x: 1, [Symbol.for("y")]: 2 }),
      Object.freeze(long()),
    ];
    delete lists[1][1];
    Object.defineProperty(lists[2], 2, { enumerable: false });
    Object.defineProperty(lists[3], "hidden", { value: 3 });
    const out = lists.map(list => {
      const [{ 0: first, ...others }, { x, ...rest }] = [list, list];
      const texts = [false, true].map(showHidden => inspect(list, { showHidden, maxArrayLength: 3 }));
      return [{ ...list }, Object.assign([], list), structuredClone(list), others, rest].map(ends) + texts;
    });
    const shrinking = Object.defineProperty({}, 5, { set: () => (lists[0].length = 9) });
    out.push(ends(Object.assign(shrinking, lists[0])));
    out.push(
      ends(parseEnv("b=€\n1=\nc=" + "x".repeat(300))),
      ends(new Bun.CookieMap("__proto__=1; a=2; a=3").toJSON()),
    );
    return out.join().replace(/\s/g, "");
  },
};
console.log(await cases[name](), peak());
