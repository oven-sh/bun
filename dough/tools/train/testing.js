// usage: testing.js exe   runs `bun test` in its usual ways on tests that pass
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("fs");
const exe = require("path").resolve(process.argv[2]), home = mkdtempSync(require("os").tmpdir() + "/lesson-");

const shop = `export class Cart {
  lines = [];
  add(name, price, count = 1) {
    if (price < 0) throw new RangeError("no such price: " + price);
    this.lines.push({ name, price, count });
    return this;
  }
  get total() {
    return this.lines.reduce((sum, it) => sum + it.price * it.count, 0);
  }
  async pay(by) {
    return { paid: await by(this.total), names: this.lines.map(it => it.name) };
  }
}
export const label = n => (n % 15 === 0 ? "both" : n % 5 === 0 ? "five" : n % 3 === 0 ? "three" : String(n));
`;
const file = (n, rounds, rows) => `import { afterEach, beforeAll, beforeEach, describe, expect, it, jest, mock, spyOn, test } from "bun:test";
import { Cart, label } from "../shop.ts";
let cart: Cart, seen = 0;
beforeAll(() => void (seen = ${n}));
describe("cart ${n}", () => {
  beforeEach(() => void (cart = new Cart().add("tea", 2.5, 2).add("bread", ${n})));
  afterEach(() => void seen++);
  it("adds up", () => {
    for (let i = 0; i < ${rounds}; i++) {
      expect(cart.total).toBe(5 + ${n});
      expect(label(i * 15)).toBe("both");
      expect(cart.total).not.toBe(i - 1e9);
      expect(cart.lines).toHaveLength(2);
      expect(cart.lines[0]).toEqual({ name: "tea", price: 2.5, count: 2 });
      expect(cart.lines).toStrictEqual([{ name: "tea", price: 2.5, count: 2 }, { name: "bread", price: ${n}, count: 1 }]);
      expect(cart).toBeInstanceOf(Cart);
      expect(cart).toHaveProperty("lines.1.name", "bread");
      expect(cart.lines[1]).toMatchObject({ name: expect.any(String), count: 1 });
      expect(cart.lines).toEqual(expect.arrayContaining([expect.objectContaining({ name: expect.stringContaining("ea") })]));
      expect(cart.total).toBeGreaterThan(4);
      expect(cart.total).toBeLessThanOrEqual(1e9);
      expect(cart.total / 3).toBeCloseTo((5 + ${n}) / 3);
      expect(["tea", "bread", i]).toContain(i);
      expect("tea and bread").toContain("and");
      expect("tea " + i).toMatch(/^tea \\d+$/);
      expect("tea " + i).toStartWith("tea");
      expect(i >= 0).toBeTrue();
      expect(cart.lines.length).toBeTruthy();
      expect(cart.lines[2]).toBeUndefined();
      expect(cart.lines[1]).toBeDefined();
      expect(null).toBeNull();
      expect(i).toBeTypeOf("number");
      expect(() => cart.add("air", -1)).toThrow("no such price");
      expect(() => cart.add("air", -1)).toThrow(RangeError);
    }
  });
  test("pays", async () => {
    const by = mock(async (sum: number) => sum), add = spyOn(cart, "add");
    for (let i = 1; i <= ${rounds} / 4; i++) {
      await expect(cart.pay(by)).resolves.toEqual({ paid: 5 + ${n}, names: ["tea", "bread"] });
      await expect(cart.pay(() => Promise.reject(new Error("no")))).rejects.toThrow("no");
      expect(by).toHaveBeenCalledTimes(i);
      expect(by).toHaveBeenCalledWith(5 + ${n});
      expect(add).not.toHaveBeenCalled();
    }
    add.mockRestore();
  });
  test("waits", () => {
    jest.useFakeTimers();
    const rung = jest.fn();
    for (let i = 0; i < ${rounds}; i++) setTimeout(rung, i % 50);
    jest.advanceTimersByTime(100);
    expect(rung).toHaveBeenCalledTimes(${rounds});
    jest.useRealTimers();
  });
  test("looks so", () => expect(new Cart().add("tea", 1).lines).toMatchSnapshot());
  test.each(Array.from({ length: ${rows} }, (_, i) => [i * 5, i]))("labels %d", n => void expect(label(n)).toMatch(/both|five/));
  for (let i = 0; i < ${rows}; i++) test("row " + i, i % 3 ? () => void expect(seen).toBeGreaterThanOrEqual(0) : async () => void expect(await i).toBe(i));
  test.skip("is not run", () => {});
  test.todo("is to come");
});
`;

for (const name of ["few", "many"]) mkdirSync(`${home}/${name}`);
writeFileSync(home + "/shop.ts", shop);
for (let n = 0; n < 3; n++) writeFileSync(`${home}/few/${n}.test.ts`, file(n, 4000, 3000));
for (let n = 0; n < 150; n++) writeFileSync(`${home}/many/${n}.test.ts`, file(n, 4, 2));
const env = { PATH: process.env.PATH, HOME: home, TMPDIR: home, DOUGH_TIER: "", BUN_ENABLE_CRASH_REPORTING: "0", DO_NOT_TRACK: "1" };
const ways = "|--isolate|--isolate|--isolate=modules|--parallel=2|--coverage|--coverage --coverage-reporter=lcov|--reporter=junit --reporter-outfile=junit.xml|--dots|-t adds";
for (const name of ["few", "many"]) {
  for (const way of ways.split("|")) {
    const { stderr, exitCode } = Bun.spawnSync({ cmd: [exe, "test", ...way.split(" ").filter(Boolean), "./" + name], cwd: home, env, stdout: "ignore" });
    console.log(name, way, exitCode, stderr.toString().trim().split("\n").at(-1));
  }
}
rmSync(home, { recursive: true, force: true });
