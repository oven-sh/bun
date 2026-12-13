import { afterEach } from "bun:test";
import * as rate from "./rate.cjs";

afterEach(() => {
  if (!(globalThis as any).hookLoads) return;
  console.log("hook", require("./bill.cjs").text(), "preload has", rate.kind, rate.run);
});
