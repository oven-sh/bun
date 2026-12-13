import { expect, test, vi } from "bun:test";

test("mocks the file over the mock of the hook", () => {
  vi.doMock("./price.cjs", () => ({
    get price() {
      return () => "price of the test";
    },
  }));
  expect(1).toBe(1);
});

test("nothing loads the file under the next mock of the hook", async () => {
  await Bun.sleep(2);
});
