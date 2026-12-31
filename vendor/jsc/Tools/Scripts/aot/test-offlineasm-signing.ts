#!/usr/bin/env bun
// What offlineasm makes of an instruction between beginSigningLinkRegister and endSigningLinkRegister.

import { isDeepStrictEqual } from "node:util";
import { arm64SigningLinkRegister } from "../../../Source/JavaScriptCore/offlineasm/arm64.ts";

const [SIGN, AUTHENTICATE, STRIP, LOAD] = ["hint #27", "hint #31", "hint #7", "ldrb wzr, [x30]"];
const atAddress = (address: string[], middle: string[]) => ["stp x16, x17, [sp, #-16]!", ...address, ...middle, "ldp x16, x17, [sp], #16"];
const add = (register: string, from: string, distance: number) => [`add ${register}, ${from}, #${distance}`];
const stored = (address: string[]) => atAddress(address, ["mov x17, x30", "hint #10", "stur x17, [x16, #-8]"]);
const loaded = (address: string[]) => atAddress(address, ["ldur x17, [x16, #-8]", "hint #14", "mov x30, x17"]);

const expected = new Map<string, string[]>();
// prettier-ignore
for (const text of ["ret", "br x30", "blr lr", "cbz x30, 1f", "cbgt x30, x9, 1f", "pacga x9, x10, x11", "cmp x9, x30", "subs xzr, x30, x9", "adr x30, 1f",
    "movk x30, #1, lsl #16", "add x30, x30, #4", "ubfx x30, x30, #0, #48", "csel x30, x30, xzr, eq", "ldr w9, [x30, #4]",
    "ldr x9, [x10, x30]", "ld1 {v0.2d}, [x30], #16", "prfm pldl1keep, [x30]", "stp x9, x10, [sp, #-16]!", "hint #34", "hint #symbol", "1:"])
  expected.set(text, [text]);
for (const text of ["hint #7", "hint 27", "hint #0x1f // AUTIBSP", "pacibsp", "AUTIB x9, x10", "xpaclri", LOAD]) expected.set(text, []);
for (const text of ["stp x29, x30, [sp, #-16]!", "stp xzr, lr, [sp, #-0x10]!", "stur x30, [sp, #-8]", "str w30, [x9]"])
  expected.set(text, [SIGN, text, STRIP]);
for (const text of [
  "ldp x29, x30, [sp], #16",
  "ldr x30, [sp], 8",
  "ldr x30, [x30, #8]",
  "ldp x9, x30, [x30]",
  "ldapur x30, [x30, #8]",
  "ldr w30, [x9]",
  "ld1 {v0.2d}, [x30], x9",
])
  expected.set(text, [text, AUTHENTICATE, LOAD]);
// prettier-ignore
for (const text of ["mov x9, x30", "mov x30, x9", "mov x30, sp", "mov x30, ip0", "fmov x30, d0", "ins v0.d[1], x30", "mrs x30, tpidr_el0", "msr tpidr_el0, x30", "ldr x30, 1f", "ldar x30, [x9]",
    "stlxr w30, x9, [x10]", "casal x30, x9, [x10]", "ldadd x30, x9, [x10]", "ld1 {v0.2d}, [x9], x30", "incp x30, p0.b", "movt x30, zt0[8]", "gcspopm x30"])
  expected.set(text, [SIGN, text, AUTHENTICATE, LOAD]);
expected.set("1: stp x29, x30, [sp, #-16]!", ["1:", SIGN, "stp x29, x30, [sp, #-16]!", STRIP]);
expected.set("1 : stur x30, [sp, #-8]", ["1 :", SIGN, "stur x30, [sp, #-8]", STRIP]);
expected.set("stur\\tx30, [sp, #-8]", [SIGN, "stur x30, [sp, #-8]", STRIP]);
expected.set("nop; stur x30, [sp, #-8] // a; b\\n/* c; */ ldr x30, [sp], #8", [
  "nop",
  SIGN,
  "stur x30, [sp, #-8]",
  STRIP,
  "ldr x30, [sp], #8",
  AUTHENTICATE,
  LOAD,
]);
expected.set("str x30, [x9, #32752]", ["str xzr, [x9, #32752]", ...stored(["add x16, x9, #7, lsl #12", "add x16, x16, #4088"])]);
expected.set("stur x30, [x17, #-256]", ["stur xzr, [x17, #-256]", ...stored(["sub x16, x17, #248"])]);
expected.set("str x30, [sp, #-16]!", ["str xzr, [sp, #-16]!", ...stored(add("x16", "sp", 24))]);
expected.set("str x30, [x9], #16", ["str xzr, [x9], #16", ...stored(["sub x16, x9, #8"])]);
expected.set("str x30, [sp, w9, sxtw #3]", [
  "str xzr, [sp, w9, sxtw #3]",
  ...stored(["add x16, sp, w9, sxtw #3", ...add("x16", "x16", 24)]),
]);
expected.set("stp x30, x30, [x9]", ["stp xzr, xzr, [x9]", ...stored(add("x16", "x9", 8)), ...stored(add("x16", "x9", 16))]);
expected.set("ldr x30, [x29, #8]", [...loaded(add("x16", "x29", 16)), LOAD]);
expected.set("ldr x30, [x9, #-16]!", [...loaded(["sub x16, x9, #8"]), "sub x9, x9, #16", LOAD]);
expected.set("ldp x29, x30, [x29, #0]", [...loaded(add("x16", "x29", 16)), "ldp x29, xzr, [x29, #0]", LOAD]);
expected.set("ldp x30, x9, [sp], #16", [...loaded(add("x16", "sp", 24)), "ldp xzr, x9, [sp], #16", LOAD]);
expected.set("ldp x30, xzr, [sp], #16", [...loaded(add("x16", "sp", 24)), ...add("sp", "sp", 16), LOAD]);

const failures = [...expected].filter(([text, result]) => !isDeepStrictEqual(arm64SigningLinkRegister(text), result));
for (const [text, result] of failures)
  console.log(`FAIL ${text}\n  expected ${result.join("; ")}\n  got      ${arm64SigningLinkRegister(text).join("; ")}`);
console.log(`offlineasm: ${expected.size - failures.length} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
