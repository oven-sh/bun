function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${String(actual)}, expected: ${String(expected)}`);
}

let thrower = { get c() { return 1; }, set c(value) { throw 0; } };
Object.defineProperty(globalThis, "thrower2", { get() { return 1; }, set(value) { throw 0; }, configurable: true });

function storesIntoObject() { let o = { c: 1 }; const same = o; o = (o.c += 1); return same.c + "," + o; }
function storesIntoElement() { let o = { c: 1 }; const same = o, key = "c"; o = (o[key] += 1); return same.c + "," + o; }
function storesText() { let o = { c: 1 }; const same = o; o = (o.c += "s"); return same.c + "," + o; }
function keyIsResult() { let key = "c"; const o = { c: 1 }; key = (o[key] += 1); return Object.keys(o) + o.c + key; }

const keepsResult = [
    () => { let r = 9; try { r = (thrower.c += 1); } catch { } return r; },
    () => { let r = 9; try { r = (thrower.c += "x"); } catch { } return r; },
    () => { let r = 9; try { r = (thrower.c >>>= 1); } catch { } return r; },
    () => { let r = 9; const key = "c"; try { r = (thrower[key] += 1); } catch { } return r; },
    () => { let r = 9; try { r = thrower.c++; } catch { } return r; },
    () => { let r = 9; try { r = ++thrower.c; } catch { } return r; },
    () => { let r = 9; try { r = (thrower.c = 4); } catch { } return r; },
    () => { let r = 9; try { r = (thrower2 = 4); } catch { } return r; },
    () => { let r = 9; try { r = (thrower2 += 4); } catch { } return r; },
    () => { let r = 9; try { r = thrower2++; } catch { } return r; },
    () => { let r = 9; try { r = ++thrower2; } catch { } return r; },
    () => { "use strict"; let r = 9; try { r = (undeclared = 4); } catch { } return r; },
    () => { const constant = 1; let r = 9; try { r = (constant = 4); } catch { } return r; },
    () => { const constant = 1; let r = 9; try { r = (constant += 4); } catch { } return r; },
    () => { const constant = "a"; let r = 9; try { r = (constant += "b"); } catch { } return r; },
    () => { const constant = 1; let r = 9; (() => constant)(); try { r = (constant = 4); } catch { } return r; },
    () => { const constant = 1; let r = 9; (() => constant)(); try { r = (constant += 4); } catch { } return r; },
    () => { class C { get #c() { return 1; } set #c(value) { throw 0; } test() { let r = 9; try { r = (this.#c += 1); } catch { } return r; } } return new C().test(); },
];

let global = 1;
function chained() { let a, b; a = (b = (global = 5)); return a + b + global; }
function compound() { let a = (global += 2); return a + global; }
function postfix() { let a = global++; return a * 100 + global; }

for (let i = 0; i < testLoopCount; ++i) {
    shouldBe(storesIntoObject(), "2,2");
    shouldBe(storesIntoElement(), "2,2");
    shouldBe(storesText(), "1s,1s");
    shouldBe(keyIsResult(), "c22");
    for (const test of keepsResult)
        shouldBe(test(), 9);
    shouldBe(chained(), 15);
    shouldBe(compound(), 14);
    shouldBe(postfix(), 708);
}
