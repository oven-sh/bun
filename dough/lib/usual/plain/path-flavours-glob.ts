"use dough";
import { matchesGlob } from "node:path/glob";
import { posix, win32 } from "./path-flavours.ts";

const slashed = it => (typeof it === "string" ? it.replaceAll("\\", "/") : it);
posix.matchesGlob = matchesGlob;
win32.matchesGlob = ((path, pattern) => matchesGlob(slashed(path), slashed(pattern))).bind(null);
Object.defineProperty(win32.matchesGlob, "name", { value: "bound matchesGlob" });
