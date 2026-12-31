import { beforeEach } from "bun:test";
import * as rate from "./rate.cjs";

beforeEach(() => {
  console.log("hook", require("./bill.cjs").text(), "preload has", rate.kind, rate.run);
});
