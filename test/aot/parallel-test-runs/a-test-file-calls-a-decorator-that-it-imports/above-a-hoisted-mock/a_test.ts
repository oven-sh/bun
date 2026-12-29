import { expect, test, vi } from "bun:test";
import { Component, seen } from "./component.ts";
import { price } from "./price.ts";

vi.mock("./price.ts", () => ({ price: () => "mock" }));

test("the class is decorated", () => {
  @Component({ selector: "cart" })
  class Cart {}
  expect(seen).toEqual(["cart " + Cart.name]);
  expect(price()).toBe("mock");
});
