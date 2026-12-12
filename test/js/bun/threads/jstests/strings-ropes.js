//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

// Threads use the same unresolved ropes at the same time, each in its own way.

function flat(string) {
    return JSON.parse(JSON.stringify(string));
}

const wideText = flat("あ" + "the quick brown fox jumps over the lazy dog ".repeat(12));
const narrowText = flat("pack my box with five dozen liquor jugs ".repeat(12));

const makers = [
    i => narrowText.slice(i % 7, 40) + i,
    i => narrowText.slice(i % 50, 400),
    i => wideText.slice(1 + i % 50, 90),
    i => wideText.slice(1, 30) + i + narrowText.slice(3, 330),
    i => `${narrowText}${i}${wideText}`,
    i => { const half = narrowText.slice(0, 200) + i; return half + half; },
    i => { let s = ""; for (let j = 0; j < 12; ++j) s += narrowText.slice(j, 200 + j) + i; return s; },
    i => { let s = ""; for (let j = 0; j < 12; ++j) s = wideText.slice(j + 1, 30 + j) + i + s; return s; },
];

const uses = [
    s => s,
    s => s.charCodeAt(s.length >> 1),
    s => s.indexOf("z"),
    s => s.lastIndexOf("q"),
    s => s.endsWith(" "),
    s => s.slice(2, 20),
    s => s.replace("o", "0"),
    s => s.toLowerCase(),
    s => [s, s].join("-"),
    s => "<" + s + ">",
    s => Object.keys({ [s]: 0 })[0],
    s => ({ })[s],
    s => [...new Set([s, s])][0],
    s => parseInt(s, 36),
    s => s.match(/o/g).length,
    s => s.split(" ").length,
    s => JSON.stringify(s),
];

const count = 1000;
const threads = 4;
const ropes = [];
const copies = [];
for (let i = 0; i < count; ++i) {
    const make = makers[i % makers.length];
    // One thread resolves a part while another walks the whole.
    const part = make(i);
    ropes.push([part, part + narrowText.slice(5, 50)]);
    copies.push([flat(make(i)), flat(make(i) + narrowText.slice(5, 50))]);
}

const arrivals = new Int32Array(new SharedArrayBuffer(4 * count));
inParallel(threads, thread => {
    for (let i = 0; i < count; ++i) {
        const use = uses[(i + thread * (1 + (i >> 4))) % uses.length];
        const rope = ropes[i][thread & 1];
        Atomics.add(arrivals, i, 1);
        for (let spins = 0; spins < 500 && arrivals[i] < threads; ++spins) { }
        shouldBe(use(rope), use(copies[i][thread & 1]));
    }
});

const long = "ab".repeat(1 << 18) + "!" + "cd".repeat(1 << 18);
for (const index of inParallel(threads, () => long.indexOf("!c")))
    shouldBe(index, 1 << 19);

// Threads that share an iterator get each character once.
{
    const characters = Array.from({ length: 20000 }, (_, i) => String.fromCodePoint(i & 1 ? 0x100 + i : 0x10000 + i));
    const iterator = characters.reduce((text, character) => text + character)[Symbol.iterator]();
    const seen = inParallel(threads, () => [...iterator]).flat();
    shouldBe(seen.length, characters.length);
    shouldBe(new Set(seen).size, characters.length);
}
