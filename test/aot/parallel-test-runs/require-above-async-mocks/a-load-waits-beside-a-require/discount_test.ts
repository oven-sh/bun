import { expect, test, vi } from "bun:test";

const mockPrice = () =>
  vi.doMock("./price.ts", async importOriginal => {
    console.log("the factory");
    const original = await importOriginal<typeof import("./price.ts")>();
    return { ...original, price: () => "a mocked " + original.price() };
  });

test("require() throws under the mock, and answers once its factory has settled", async () => {
  expect(require("./price.ts").price()).toBe("price");
  mockPrice();
  let answer = "";
  try {
    answer = (await vi.importActual<{ cart(): string }>("./cart.cjs")).cart();
  } catch {
    answer = "threw";
  }
  expect(answer).toBe("threw");
  expect(require("./clock.ts").hour()).toBe("noon");
  expect(require("./counter.ts").counter()).toBe("counter with order 1 at a mocked price");
  await Bun.sleep(2);
});

test("the next mock has the importers of the mocked file run again", async () => {
  mockPrice();
  const { order } = await import("./order.ts");
  console.log(order());
  expect(order()).toBe("order 2 at a mocked price");
});
