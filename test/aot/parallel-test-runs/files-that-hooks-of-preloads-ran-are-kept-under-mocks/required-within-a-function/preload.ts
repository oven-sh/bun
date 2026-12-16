import { afterEach } from "bun:test";
import * as rate from "./rate.cjs";

afterEach(() => {
  console.log("hook", require("./quote.cjs").text(), "preload has", rate.kind, rate.run);
});
