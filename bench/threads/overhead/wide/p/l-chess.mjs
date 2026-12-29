import { rand, pick, file, vocabulary, start, done } from "../h.mjs";
import { Chess } from "chess.js";
start(); let n = 0; for (let i = 0; i < 3; i++) n += new Chess().perft(4); done(n);
