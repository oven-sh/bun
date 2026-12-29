import { rand, pick, file, vocabulary, start, done } from "../h.mjs";
import { parse, serialize } from "parse5";
const src = file("data/a.html"); start(); let n = 0; for (let i = 0; i < 10; i++) n += serialize(parse(src)).length; done(n);
