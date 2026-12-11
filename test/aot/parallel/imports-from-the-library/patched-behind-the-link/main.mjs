// The names of a library module that the entry imports are taken before any file runs, also for later importers.
import "./patch.cjs";
import fs from "node:fs";
import "node:http";
import { describe } from "./reader.mjs";
console.log(describe(), fs.readFileSync());
console.log((await import("./late.mjs")).kind);
