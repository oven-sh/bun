import { afterEach } from "bun:test";
import * as rate from "./rate.cjs";

afterEach(() => {
  console.log("hook", require("./bill.cjs").text(), "preload has", rate.kind, rate.run);
});
