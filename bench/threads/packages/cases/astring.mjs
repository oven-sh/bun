import { parse } from "acorn";
import { generate } from "astring";
const job = s => generate(parse(s, { ecmaVersion: "latest" }));
const consume = s => Buffer.from(s).length;
