"use dough";
import { semver as typed } from "node:bun/semver";
import { native } from "./bun-holders.ts";

export const semver = { satisfies: native("satisfies", 2, (a, b) => typed.satisfies(a, b)), order: native("order", 2, (a, b) => typed.order(a, b)) };
