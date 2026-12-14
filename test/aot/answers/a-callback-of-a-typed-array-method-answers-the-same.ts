// answers: with-library
// # filter, toSorted and from of typed arrays: every class of elements, heirs and species, a constructor or a length that the callback changes.
// # At the end the shell runs the same text itself: every answer is the same.
// # RUN: run-in-shell $SHELL
// # CHECK: 318 of 318 of 318
// # CHECK-NEXT: exited with 0
declare function report(value: unknown): void;
function tell(f: () => unknown) { try { const v: any = f(); report(v && typeof v === "object" ? v.constructor?.name + " " + Array.from(v).join() : String(v)); } catch (e) { report((e as Error).name); } }
class My extends Uint8Array { twice() { return this.length * 2; } }
class Other extends Float64Array { static get [Symbol.species]() { return Int16Array as any; } }
class Wrong extends Uint8Array { static get [Symbol.species]() { return BigInt64Array as any; } }
class Short extends Uint8Array { static get [Symbol.species]() { return function () { return new Uint8Array(0); } as any; } }
class None extends Uint8Array { static get [Symbol.species]() { return undefined as any; } }
const all: any = globalThis;
all.filter = (v: any, f: any, t?: any) => v.filter(f, t); all.sorted = (v: any, f?: any) => v.toSorted(f); all.from = (c: any, i: any, f?: any, t?: any) => c.from(i, f, t);
const makers = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, My, Other, None] as any[];
for (const C of makers) {
  const v = new C([5, 200, -3, 70000, 2.5, 0]);
  tell(() => v.filter((x: number) => x > 2)); tell(() => v.filter(() => false)); tell(() => v.filter(() => true)); tell(() => new C(0).filter(() => true));
  tell(() => all.filter(v, (x: number, i: number, w: any) => w === v && i % 2)); tell(() => all.filter(v, function (this: any, x: number) { return this.has(x); }, new Set([5, 0])));
  tell(() => v.toSorted((a: number, b: number) => b - a)); tell(() => all.sorted(v, (a: number, b: number) => a - b)); tell(() => all.sorted(v)); tell(() => v.toSorted(() => 0)); tell(() => v.join());
  tell(() => v.toSorted(undefined)); tell(() => all.sorted(v, 5)); tell(() => v.filter(5)); tell(() => all.from(C, v, (x: number, i: number) => x * i)); tell(() => C.from(v, (x: number) => x + 1)); tell(() => all.from(C, [1, 2, , 4], (x: any) => x)); tell(() => all.from(C, new Set([1, 2]), function (this: any, x: any) { return x + this.n; }, { n: 3 }));
  tell(() => C.from(v)); tell(() => all.from(C, { length: 2, 0: 7 }, (x: any) => x ?? 9)); tell(() => all.from(Int16Array, v, (x: number) => x)); tell(() => C.from("123", Number)); tell(() => C.of(1, 2));
}
tell(() => all.filter(new Wrong([1, 2]), () => true)); tell(() => all.filter(new Wrong([1, 2]), () => false)); tell(() => all.filter(new Short([1, 2]), () => true)); tell(() => all.filter(new Short([1, 2]), () => false));
for (const big of [new BigInt64Array([3n, -1n, 2n]), new BigUint64Array([3n, 9n, 2n])]) { tell(() => big.filter(x => x > 2n)); tell(() => big.toSorted((a, b) => (a < b ? -1 : 1))); tell(() => all.from(BigInt64Array, big, (x: bigint) => x + 1n)); tell(() => all.from(Uint8Array, big, (x: bigint) => x)); tell(() => all.from(Uint8Array, big, Number)); }
tell(() => { const v: any = new Uint8Array([1, 2, 3]); let n = 0; return v.filter((x: number) => { if (n++ === 1) v.constructor = Float64Array; return x > 1; }); });
tell(() => { const v: any = new Uint8Array([1, 2, 3]); let n = 0; return all.filter(v, (x: number) => { if (n++ === 1) v.constructor = { [Symbol.species]: Int32Array }; return x > 1; }); });
tell(() => { const v: any = new Uint8Array([1, 2, 3]); return all.filter(v, (x: number) => { v.constructor = null; return x > 1; }); });
tell(() => { const v: any = new Uint8Array([1, 2, 3]); return all.filter(v, (x: number) => { v.constructor = { [Symbol.species]: BigInt64Array }; return false; }); });
tell(() => { const v: any = new Uint8Array([1, 2, 3]); return all.filter(v, (x: number) => { v.constructor = { [Symbol.species]: 5 }; return x > 1; }); });
tell(() => { const v: any = new Uint8Array([1, 2, 3]); v.constructor = Int32Array; return v.filter((x: number) => x > 1); }); tell(() => { const v: any = new Uint8Array([3, 2]); v.constructor = Int32Array; return v.toSorted((a: number, b: number) => a - b); });
for (const C of [Float64Array, Uint8Array, BigInt64Array] as any[]) {
  tell(() => { const v = new C(4); let n = 0; return v.filter(() => { if (n++ === 1) v.buffer.transfer(); return true; }); });
  tell(() => { const v = new C(4); v.buffer.transfer(); return all.filter(v, () => true); }); tell(() => { const v = new C(4); v.buffer.transfer(); return all.sorted(v, () => 0); }); tell(() => { const v = new C(4); v.buffer.transfer(); return all.from(C, v, (x: any) => x); });
}
tell(() => { const v = new Uint8Array([4, 2, 9]); return v.toSorted((a, b) => { v.fill(0); return a - b; }); }); tell(() => new Uint8Array([4, 2, 9]).toSorted(() => { throw new RangeError("x"); }));
tell(() => { const v = new Uint8Array([4, 2, 9]); return all.from(Uint8Array, v, (x: number) => { v.fill(7); return x; }); }); tell(() => { const v: any = new Uint8Array([4, 2]); v[Symbol.iterator] = function* () { yield 8; }; return all.from(Uint8Array, v, (x: number) => x); });
tell(() => (Uint8Array.prototype.filter as any).call([1, 2], () => true)); tell(() => (Uint8Array.prototype.toSorted as any).call([1, 2], () => 0)); tell(() => all.filter(new My([1, 2, 3]), (x: number) => x > 1).twice());
tell(() => { let s = 0; const v = new Uint8Array(100).map((_, i) => i); for (let i = 0; i < 50; i++) s += v.filter(x => x > i).length; return s; });
report("end");
