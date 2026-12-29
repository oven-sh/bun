import { rand, pick, file, vocabulary, start, done } from "../h.mjs";
import Decimal from "decimal.js";
Decimal.set({ precision: 40 }); start(); let t = new Decimal(0); for (let i = 1; i < 30000; i++) t = t.plus(new Decimal(i).div(7).sqrt().times("1.0375")); done(t.toFixed(10));
