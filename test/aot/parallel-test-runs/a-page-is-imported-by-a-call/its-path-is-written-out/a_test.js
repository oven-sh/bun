import { test } from "bun:test";
import { later } from "./later.js";
test("the page", async () => {
  const { default: page, ...rest } = await import("./page.html");
  console.log(page.index.split("/").pop(), Object.keys(rest).join());
  console.log((await later()).default === page, (await import("./page.html")).default === page);
});
