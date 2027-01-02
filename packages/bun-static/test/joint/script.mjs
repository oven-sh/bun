import { runInThisContext } from "node:vm";
import { runWith } from "./code.mjs";

runWith(text => runInThisContext(text));
