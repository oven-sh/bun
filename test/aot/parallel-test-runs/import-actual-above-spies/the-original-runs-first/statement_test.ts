import { expect, test, vi } from "bun:test";
import * as till from "./till.cjs";

test("what is above a spied file waits for its original", async () => {
  expect(till.total()).toBe("total 1");
  vi.doMock("./till.cjs", { spy: true });
  const { sale } = await vi.importActual<typeof import("./shop.ts")>("./shop.ts");
  console.log(sale());
  expect(sale()).toBe("sale and receipt with total 2");
  expect((globalThis as any).tills).toBe(2);
});
