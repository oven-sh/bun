// answers: with-library
// # An innermost loop over elements that switches on a variable, or compares it with several constants, has a loop for each case where it never stores into the variable: cases that fall through, defaults, texts, -0 and NaN, jumps out of the loop and to a loop around it, and loops that do store into the variable, declare one of its name, suspend or make functions.
// # At the end the shell runs the same text itself: every answer is the same.
// # RUN: run-in-shell $SHELL
// # CHECK: 42 of 42 of 42
// # CHECK-NEXT: exited with 0
declare function report(value: unknown): void;
function say(...values: unknown[]) { report(values.join(" ")); }
function table(kind: unknown, from: number[]) { const out = new Array<number>(from.length).fill(0); for (let i = 0; i < from.length; i++) { switch (kind) { case 0: out[i] = from[i]!; break; case 1: out[i] = -from[i]!; case 2: out[i]! += 5; break; case "three": out[i] = twice(from[i]!); break; default: out[i] = 99; } } return out.join(); }
function twice(x: number) { return x * 2; }
function chain(kind: unknown, from: number[]) { let said = 0; for (let i = 0; i < from.length; i++) { if (kind === 1) said += from[i]!; else if (2 === kind) said -= from[i]!; else if (kind !== 3) said ^= from[i]!; else said |= from[i]!; } return said; }
function chosen(kind: number, from: number[]) { const out = [0, 0, 0, 0]; let i = 0; while (i < from.length) { const x = from[i]!; out[i & 3] = kind === 0 ? x : kind === 1 ? x + 1 : kind !== 2 ? twice(x) : x - 1; i++; } return out.join(); }
function leaves(kind: number, from: number[]) { around: for (let turn = 0; turn < 3; turn++) { for (let i = 0; i < from.length; i++) { switch (kind) { case 0: if (from[i] === 3) break around; break; case 1: if (from[i] === 2) continue around; continue; case 2: if (from[i] === 4) return "returned " + turn + " " + i; } if (kind === 3 && i === 1) break; } } return "ended"; }
function stored(kind: number, from: number[]) { let said = ""; for (let i = 0; i < from.length; i++) { switch (kind) { case 0: said += "a" + from[i]; kind = 1; break; case 1: said += "b" + from[i]; kind = 2; break; case 2: said += "c" + from[i]; kind++; } } return said + kind; }
function declared(kind: number, from: number[]) { let said = 0; for (let i = 0; i < from.length; i++) { const kind = from[i]!; switch (kind) { case 1: said += 1; break; case 2: said += 10; break; default: said += 100; } } return said + kind; }
function replaced(kind: any, from: number[]) { var said = 0; for (var i = 0; i < from.length; i++) { var kind: any = from[i]!; if (kind === 1) said += 1; else if (kind === 2) said += 10; } return said + ":" + kind; }
function walked(kind: string, from: Iterable<number>) { let said = 0; for (const x of from) { switch (kind) { case "add": said += x; break; case "take": said -= x; break; } } return said; }
function backwards(kind: number, from: Uint8Array) { let i = from.length; do { i--; if (kind === 0) from[i]! += 1; else if (kind === 1) from[i]! -= 1; } while (i > 0); return from.join(); }
function negated(kind: number, from: number[]) { let said = 0; for (let i = 0; i < from.length; i++) { if (!(kind === 0) && i) said += from[i]!; if (kind === 1 || kind === 2) said += 100; if (kind === 0 && from[i] === 2) said += 1000; } return said; }
function both(left: number, right: number, from: number[]) { let said = 0; for (let i = 0; i < from.length; i++) { switch (left) { case 0: said += from[i]!; break; case 1: said -= from[i]!; break; } switch (right) { case 0: said *= 2; break; case 1: said += 7; break; } } return said; }
function* kept(kind: number, from: number[]) { for (let i = 0; i < from.length; i++) { switch (kind) { case 0: yield from[i]; break; case 1: yield -from[i]!; break; } } }
function closed(kind: number, from: number[]) { const made: (() => number)[] = []; for (let i = 0; i < from.length; i++) { switch (kind) { case 0: made.push(() => from[i]! + i); break; case 1: made.push(() => from[i]! - i); break; } } return made.map(f => f()).join(); }
function caught(kind: number, from: any) { let said = 0; try { for (let i = 0; i < 4; i++) { switch (kind) { case 0: said += from[i].x; break; case 1: said += from[i]; break; } } } catch (error) { return said + (error as Error).name; } finally { said = -1; } return said; }
const from = [1, 2, 3, 4, 5];
for (let turn = 0; turn < 2; turn++) { for (const kind of [0, -0, 1, 2, "three", "3", 3, NaN, undefined, null, true, 1n, 1.5]) say(table(kind, from), chain(kind, from)); for (const kind of [0, 1, 2, 3]) say(chosen(kind, from), leaves(kind, from), stored(kind, from), declared(kind, from), replaced(kind, from), negated(kind, from), closed(kind, from), [...kept(kind, from)].join(), backwards(kind, new Uint8Array(from)), both(kind, 3 - kind, from), caught(kind, [{ x: 1 }, { x: 2 }]), caught(kind, from)); for (const kind of ["add", "take", "none"]) say(walked(kind, from), walked(kind, new Set(from)), walked(kind, [])); }
say(table(0, []), chain(1, []), leaves(2, []));
report("end");
