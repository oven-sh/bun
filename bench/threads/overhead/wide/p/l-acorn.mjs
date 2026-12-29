import { rand, pick, file, vocabulary, start, done } from "../h.mjs";
import { parse } from "acorn"; import { generate } from "astring";
const src = file("data/code.js"); start(); let n = 0; for (let i = 0; i < 50; i++) n += generate(parse(src, { ecmaVersion: 2022 })).length; done(n);
