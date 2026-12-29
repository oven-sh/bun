import { rand, pick, file, vocabulary, start, done } from "../h.mjs";
import MarkdownIt from "markdown-it";
const src = file("data/doc.md"), md = new MarkdownIt(); start(); let n = 0; for (let i = 0; i < 40; i++) n += md.render(src).length; done(n);
