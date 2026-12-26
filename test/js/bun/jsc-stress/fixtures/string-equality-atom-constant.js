// @bun
function shouldBe(actual, expected, description) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected " + expected + " (" + description + ")");
}

function flatten(s) {
    s.indexOf("#");
    return s;
}
noInline(flatten);

function makeRope(s) {
    if (s.length <= 1)
        return s + "";
    const mid = s.length >> 1;
    return s.slice(0, mid) + s.slice(mid);
}
noInline(makeRope);

function makeResolved16BitOf8Bit(s) {
    return flatten(flatten("\u3042" + s + "\u3044").slice(1, 1 + s.length));
}
noInline(makeResolved16BitOf8Bit);

function makeDynamicNonAtom(s) {
    if (!s.length)
        return "x".slice(1);
    const mid = s.length >> 1;
    return flatten(s.slice(0, mid) + s.slice(mid));
}
noInline(makeDynamicNonAtom);

function flipAt(s, index) {
    return flatten(s.slice(0, index) + String.fromCharCode(s.charCodeAt(index) ^ 1) + s.slice(index + 1));
}

// Each function tests s === atom (bit 0), atom === s (bit 1), and s == atom (bit 2).
function check8_0(s) { return (s === "") | (("" === s) << 1) | ((s == "") << 2); }
function check8_1(s) { return (s === "a") | (("a" === s) << 1) | ((s == "a") << 2); }
function check8_7(s) { return (s === "abcdefg") | (("abcdefg" === s) << 1) | ((s == "abcdefg") << 2); }
function check8_8(s) { return (s === "abcdefgh") | (("abcdefgh" === s) << 1) | ((s == "abcdefgh") << 2); }
function check8_9(s) { return (s === "abcdefghi") | (("abcdefghi" === s) << 1) | ((s == "abcdefghi") << 2); }
function check8_17(s) { return (s === "abcdefghijklmnopq") | (("abcdefghijklmnopq" === s) << 1) | ((s == "abcdefghijklmnopq") << 2); }
function check8_25(s) { return (s === "abcdefghijklmnopqrstuvwxy") | (("abcdefghijklmnopqrstuvwxy" === s) << 1) | ((s == "abcdefghijklmnopqrstuvwxy") << 2); }

function check16_1(s) { return (s === "\u3042") | (("\u3042" === s) << 1) | ((s == "\u3042") << 2); }
function check16_7(s) { return (s === "\u3042\u3044\u3046\u3048\u304a\u304b\u304d") | (("\u3042\u3044\u3046\u3048\u304a\u304b\u304d" === s) << 1) | ((s == "\u3042\u3044\u3046\u3048\u304a\u304b\u304d") << 2); }
function check16_8(s) { return (s === "\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f") | (("\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f" === s) << 1) | ((s == "\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f") << 2); }
function check16_9(s) { return (s === "\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f\u3051") | (("\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f\u3051" === s) << 1) | ((s == "\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f\u3051") << 2); }
function check16_17(s) { return (s === "\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f\u3051\u3053\u3055\u3057\u3059\u305b\u305d\u305f\u3061") | (("\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f\u3051\u3053\u3055\u3057\u3059\u305b\u305d\u305f\u3061" === s) << 1) | ((s == "\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f\u3051\u3053\u3055\u3057\u3059\u305b\u305d\u305f\u3061") << 2); }
function check16_25(s) { return (s === "\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f\u3051\u3053\u3055\u3057\u3059\u305b\u305d\u305f\u3061\u3064\u3066\u3068\u306a\u306b\u306c\u306d\u306e") | (("\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f\u3051\u3053\u3055\u3057\u3059\u305b\u305d\u305f\u3061\u3064\u3066\u3068\u306a\u306b\u306c\u306d\u306e" === s) << 1) | ((s == "\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f\u3051\u3053\u3055\u3057\u3059\u305b\u305d\u305f\u3061\u3064\u3066\u3068\u306a\u306b\u306c\u306d\u306e") << 2); }

const entries = [
    { atom: "", is16: false, fn: check8_0 },
    { atom: "a", is16: false, fn: check8_1 },
    { atom: "abcdefg", is16: false, fn: check8_7 },
    { atom: "abcdefgh", is16: false, fn: check8_8 },
    { atom: "abcdefghi", is16: false, fn: check8_9 },
    { atom: "abcdefghijklmnopq", is16: false, fn: check8_17 },
    { atom: "abcdefghijklmnopqrstuvwxy", is16: false, fn: check8_25 },
    { atom: "\u3042", is16: true, fn: check16_1 },
    { atom: "\u3042\u3044\u3046\u3048\u304a\u304b\u304d", is16: true, fn: check16_7 },
    { atom: "\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f", is16: true, fn: check16_8 },
    { atom: "\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f\u3051", is16: true, fn: check16_9 },
    { atom: "\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f\u3051\u3053\u3055\u3057\u3059\u305b\u305d\u305f\u3061", is16: true, fn: check16_17 },
    { atom: "\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f\u3051\u3053\u3055\u3057\u3059\u305b\u305d\u305f\u3061\u3064\u3066\u3068\u306a\u306b\u306c\u306d\u306e", is16: true, fn: check16_25 },
];

for (const entry of entries)
    noInline(entry.fn);

function buildInputs(atom, is16) {
    const subSource = flatten("__" + atom + "__");
    const list = [
        [atom, 7, "same-atom"],
        [makeDynamicNonAtom(atom), 7, "dynamic-non-atom"],
        [subSource.slice(2, 2 + atom.length), 7, "substring"],
        [atom + "z", 0, "longer"],
    ];
    if (!is16) {
        const sub16Source = flatten("\u3042" + atom + "\u3044");
        list.push([sub16Source.slice(1, 1 + atom.length), 7, "16bit-substring-of-8bit"]);
        list.push([makeResolved16BitOf8Bit(atom), 7, "resolved-16bit-of-8bit"]);
    } else {
        list.push(["a".repeat(atom.length), 0, "8bit-same-length-vs-16bit"]);
    }
    if (atom.length > 0) {
        list.push([atom.slice(0, atom.length - 1), 0, "shorter"]);
        list.push([flipAt(atom, 0), 0, "diff-first"]);
        list.push([flipAt(atom, atom.length >> 1), 0, "diff-mid"]);
        list.push([flipAt(atom, atom.length - 1), 0, "diff-last"]);
    }
    return list;
}

const staticInputs = entries.map(e => buildInputs(e.atom, e.is16));

// Both sides atom constants, including equal, unequal-same-length, unequal-diff-length, and width-mismatch.
function compareTwoConstants(a, b) {
    return (a === b) | ((a == b) << 1);
}

function bothConstCases(selector) {
    switch (selector & 7) {
    case 0: return compareTwoConstants("abcdefghijklmnopq", "abcdefghijklmnopq");
    case 1: return compareTwoConstants("abcdefghijklmnopq", "abcdefghijklmnopr");
    case 2: return compareTwoConstants("abcdefghijklmnopq", "abcdefgh");
    case 3: return compareTwoConstants("abcdefg", "\u3042\u3044\u3046\u3048\u304a\u304b\u304d");
    case 4: return compareTwoConstants("\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f\u3051\u3053\u3055\u3057\u3059\u305b\u305d\u305f\u3061", "\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f\u3051\u3053\u3055\u3057\u3059\u305b\u305d\u305f\u3061");
    case 5: return compareTwoConstants("\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f\u3051\u3053\u3055\u3057\u3059\u305b\u305d\u305f\u3061", "\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f\u3051\u3053\u3055\u3057\u3059\u305b\u305d\u305f\u3062");
    case 6: return compareTwoConstants("", "");
    default: return compareTwoConstants("", "a");
    }
}
noInline(bothConstCases);

const bothConstExpected = [3, 0, 0, 0, 3, 0, 3, 0];

for (let i = 0; i < testLoopCount; ++i) {
    for (let e = 0; e < entries.length; ++e) {
        const entry = entries[e];
        const inputs = staticInputs[e];
        const [str, expected, label] = inputs[i % inputs.length];
        shouldBe(entry.fn(str), expected, "len=" + entry.atom.length + " " + label);

        if ((i & 31) === 0) {
            shouldBe(entry.fn(makeRope(entry.atom)), 7, "len=" + entry.atom.length + " rope-eq");
            shouldBe(entry.fn(makeRope(entry.atom + "!")), 0, "len=" + entry.atom.length + " rope-neq");
        }
    }

    shouldBe(bothConstCases(i), bothConstExpected[i & 7], "bothConstCases " + (i & 7));
}
