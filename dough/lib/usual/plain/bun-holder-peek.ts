"use dough";
import { peek as typed } from "node:bun/peek";
import { native } from "./bun-holders.ts";

export const peek = Object.defineProperty(native("", 1, a => typed(a)), "status", { value: native("status", 1, a => typed.status(a)), enumerable: true });
