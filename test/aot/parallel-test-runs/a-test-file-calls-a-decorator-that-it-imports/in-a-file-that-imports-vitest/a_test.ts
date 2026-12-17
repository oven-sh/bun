import { expect, test } from "vitest";
import { Component, seen } from "./component.ts";
import { price } from "./price.ts";

test("the class is decorated", () => {
  @Component({ selector: "cart" })
  class Cart {}
  expect(seen).toEqual(["cart " + Cart.name]);
  expect(price()).toBe("real");
});
