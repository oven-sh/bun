import { rand, pick, file, vocabulary, start, done } from "../h.mjs";
import postcss from "postcss";
const src = file("data/a.css"); start(); let n = 0; for (let i = 0; i < 120; i++) { const root = postcss.parse(src, { map: false }); root.walkDecls(d => { if (d.prop === "color") d.value = "red"; }); n += root.toString().length; } done(n);
