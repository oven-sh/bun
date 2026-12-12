import { expect, jest, mock, test, vi } from "bun:test";

test("the mocks are required", () => {
  vi.doMock("./scale.cjs", () => ({ weigh: () => "by vi.doMock" }));
  jest.doMock("./ruler.ts", () => ({ measure: () => "by jest.doMock" }));
  mock.module("balance", () => ({ level: () => "by mock.module" }));
  console.log(require("./scale.cjs").weigh(), require("./ruler.ts").measure(), require("balance").level());
});

test("an automock over them", async () => {
  jest.doMock("./scale.cjs");
  jest.doMock("./ruler.ts");
  jest.doMock("balance");
  const scale: any = await import("./scale.cjs");
  const ruler: any = await import("./ruler.ts");
  const balance: any = await import("balance");
  console.log(Object.keys(scale).sort().join(), Object.keys(ruler).sort().join(), Object.keys(balance).sort().join());
  console.log(scale.weigh(), ruler.measure(), balance.level(), scale.unit, ruler.unit, balance.unit);
  expect(jest.isMockFunction(scale.weigh)).toBe(true);
  expect(jest.isMockFunction(ruler.measure)).toBe(true);
  expect(jest.isMockFunction(balance.level)).toBe(true);
});
