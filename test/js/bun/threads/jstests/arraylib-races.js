//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

// Every function against every kind of change. What comes out is not defined, but is made of what went in.
const iterations = globalThis.iterations ?? 6000;

class Box {
    constructor(n) { this.n = n; this.check = ~n; }
    toString() { return "box"; }
}

function check(value) {
    switch (typeof value) {
    case "number":
        return assert(value >= 0 && value <= 100000 && Number.isInteger(value * 2), `bad number ${value}`);
    case "string":
        return assert(value[0] === "s" || value[0] === "あ", `bad string ${value}`);
    case "object":
        return assert(Array.isArray(value) || value.check === ~value.n, "bad object");
    default:
        shouldBe(value, undefined);
    }
}

function checkAll(array) {
    for (let i = 0; i < array.length && i < 64; ++i)
        check(array[i]);
}

function checkText(text) {
    for (let i = 0; i < text.length && i < 64; ++i)
        assert("0123456789.,-sboxあ".includes(text[i]), "bad character");
}

function rest(...values) { return values; }
function sloppyArguments(a, b) { return arguments; }
function scopedArguments(a, b) { rest(() => a); return arguments; }
function strictArguments() { "use strict"; return arguments; }

const P = Array.prototype;
const makers = [
    () => [],
    () => new Array(20),
    () => [1, 2, 3, 4, 5, 6, 7, 8],
    () => [0.5, 1.5, 2.5, 3.5],
    () => ["s1", "s2", "s3"],
    () => [1, , 3, , 5],
    () => new Array(200).fill(7),
    () => ({ 0: 1, 1: 2, 2: 3, length: 3, [Symbol.iterator]: P.values, [Symbol.isConcatSpreadable]: true }),
    () => sloppyArguments(1, 2, 3),
    () => scopedArguments(1, 2, 3),
    () => strictArguments(1, 2, 3),
];
const slots = [[], []];

const changes = [
    (a, v, n) => { a[n] = v; },
    (a, v, n) => { for (let i = 0; i < 100; ++i) a[i % 3] = i & 1 ? v : 1; },
    (a, v, n) => { delete a[n]; },
    (a, v, n) => { a.length = n; },
    (a, v, n) => { a.length = 0; },
    (a, v, n) => P.push.apply(a, new Array(n).fill(v)),
    (a, v, n) => check(P.pop.call(a)),
    (a, v, n) => check(P.shift.call(a)),
    (a, v, n) => P.unshift.call(a, v, v),
    (a, v, n) => checkAll(P.splice.call(a, 1, n % 4, v, v)),
    (a, v, n) => P.fill.call(a, v, n % 3),
    (a, v, n) => P.copyWithin.call(a, n % 5, 2),
    (a, v, n) => P.reverse.call(a),
    (a, v, n) => P.sort.call(a),
    (a, v, n) => P.sort.call(a, (x, y) => (check(x), n % 3 - 1)),
    (a, v, n) => { if (n < 4) Object.defineProperty(a, n, { value: v, configurable: true, writable: true, enumerable: false }); },
    (a, v, n) => { if (!n) Object.freeze(a); },
];

const reads = [
    (a, b, v) => checkAll(P.slice.call(a, 1)),
    (a, b, v) => checkAll([...a]),
    (a, b, v) => checkAll([v, ...a, ...b]),
    (a, b, v) => checkAll(Array.from(a)),
    (a, b, v) => checkAll(rest.apply(null, a)),
    (a, b, v) => checkAll(Reflect.apply(rest, null, a)),
    (a, b, v) => checkAll(P.toReversed.call(a)),
    (a, b, v) => checkAll(P.toSorted.call(a)),
    (a, b, v) => checkAll(P.toSpliced.call(a, 1, 1, v)),
    (a, b, v) => checkAll(P.with.call(a, 0, v)),
    (a, b, v) => checkAll(P.flat.call(a)),
    (a, b, v) => checkAll(P.map.call(a, x => x)),
    (a, b, v) => checkText(P.join.call(a, "")),
    (a, b, v) => checkText(P.join.call(a, "-")),
    (a, b, v) => P.indexOf.call(a, v) + P.lastIndexOf.call(a, v) + P.includes.call(a, v),
    (a, b, v) => { for (const x of a) check(x); },
    (a, b, v) => { for (const [, x] of P.entries.call(a)) check(x); },
    (a, b, v) => {
        if (!Array.isArray(a) || !Array.isArray(b))
            return;
        for (const result of [a.concat(b), a.concat(v), [1].concat(2, a, b), [a, [b]].flat(2)])
            checkAll(result);
        checkText(`${[a, b]}`);
    },
];

inParallel(4, t => {
    let seed = t + 1 + (globalThis.seed ?? 0);
    const random = n => ((seed = Math.imul(seed, 1103515245) + 12345 | 0) >>> 8) % n;
    const values = [n => n + 0.5, n => "s" + "x".repeat(n), n => "あ" + n, n => new Box(n), n => [n, new Box(n)]];
    for (let i = 0; i < iterations; ++i) {
        const slot = random(2);
        if (!random(40))
            slots[slot] = makers[random(makers.length)]();
        const value = random(4) ? random(100000) : values[random(values.length)](random(30));
        const target = slots[slot];
        try {
            if (random(2))
                changes[random(changes.length)](target, value, random(24));
            else
                reads[random(reads.length)](target, slots[1 - slot], value);
        } catch (error) {
            // The array is frozen, or too short for with().
            if (!(error instanceof TypeError && !Object.isExtensible(target)) && !(error instanceof RangeError && /index/.test(error.message)))
                throw error;
        }
    }
});
