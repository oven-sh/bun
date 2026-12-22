import { test } from "bun:test";
import page, * as all from "./page.html";
test("the page", async () => {
  const called = await import("./page.html");
  const name = ["page", "html"].join(".");
  console.log(called.default === page, called === all, (await import("./" + name)).default === page, Object.keys(all).join());
});
