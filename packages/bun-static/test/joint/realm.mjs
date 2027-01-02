import { runInNewContext } from "node:vm";
import { runWith } from "./code.mjs";

runWith(text => runInNewContext(text));
