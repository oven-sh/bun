import { expect, test, vi } from "bun:test";

test("the bakery", async () => {
  vi.doMock("./prices-of-bakery.ts", () => ({ price: () => "a mocked price" }));
  vi.doMock("./bakery.ts", async importOriginal => ({ ...(await importOriginal()), label: () => "over the label" }));
  expect(require("./bakery.ts").label()).toBe("label and a mocked price");
  vi.doMock("./bakery.ts", () => ({ label: () => "a mocked label" }));
});

test("the butcher", async () => {
  vi.doMock("./prices-of-butcher.ts", () => ({ price: () => "a mocked price" }));
  vi.doMock("./butcher.ts", async importOriginal => ({ ...(await importOriginal()), label: () => "over the label" }));
  expect(require("./butcher.ts").label()).toBe("label and a mocked price");
  vi.doMock("./butcher.ts", () => ({ label: () => "a mocked label" }));
});

test("the florist", async () => {
  vi.doMock("./prices-of-florist.ts", () => ({ price: () => "a mocked price" }));
  vi.doMock("./florist.ts", async importOriginal => ({ ...(await importOriginal()), label: () => "over the label" }));
  expect(require("./florist.ts").label()).toBe("label and a mocked price");
  vi.doMock("./florist.ts", () => ({ label: () => "a mocked label" }));
});

test("the tailor", async () => {
  vi.doMock("./prices-of-tailor.ts", () => ({ price: () => "a mocked price" }));
  vi.doMock("./tailor.ts", async importOriginal => ({ ...(await importOriginal()), label: () => "over the label" }));
  expect(require("./tailor.ts").label()).toBe("label and a mocked price");
  vi.doMock("./tailor.ts", () => ({ label: () => "a mocked label" }));
});
