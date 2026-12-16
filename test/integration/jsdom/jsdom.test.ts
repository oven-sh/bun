import { describe, expect, test } from "bun:test";
import { JSDOM as JSDOM25 } from "jsdom";
import { JSDOM as JSDOM31 } from "jsdom31";

// jsdom 31.1.0 and later call `interceptors.decompress()` of "undici" in every constructor.
describe.each([
  ["jsdom 25", JSDOM25],
  ["jsdom 31", JSDOM31],
])("%s", (_version, JSDOM) => {
  for (const runScripts of ["dangerously", "outside-only", undefined]) {
    test(`runScripts: ${runScripts}`, () => {
      const dom = new JSDOM(`<!DOCTYPE html><html><body><h1>Hello World!</h1></body></html>`, {
        url: "https://example.com",
        runScripts,
      });
      expect(dom.window.document.querySelector("h1").textContent).toBe("Hello World!");
    });
  }
});
