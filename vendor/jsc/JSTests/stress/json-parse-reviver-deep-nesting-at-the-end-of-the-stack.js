//@ runDefault("--maxPerThreadStackUsage=16777216")

// The option lets the stack reach to its end, as it does on a thread with a small stack. Little is left there where the ranges of the source text are destroyed.
const depth = 4000;
const sources = [
    "[".repeat(depth) + "]".repeat(depth),
    '{"a":'.repeat(depth) + "1" + "}".repeat(depth),
    "[".repeat(depth) + "]".repeat(depth) + "x",
    `{"a":${"[".repeat(depth - 1)}${"]".repeat(depth - 1)},"a":1}`,
];
const identity = (key, value) => value;

for (const source of sources) {
    let attempts = 30;
    (function recurse() {
        try {
            recurse();
        } catch { }
        if (attempts-- > 0) {
            try {
                JSON.parse(source, identity);
            } catch { }
        }
    })();
}

const nested = JSON.parse('{"a":[1,[2,{"b":"c"}]],"d":[]}', function (key, value, { source }) {
    return source === undefined ? value : source;
});
if (JSON.stringify(nested) !== '{"a":["1",["2",{"b":"\\"c\\""}]],"d":[]}')
    throw new Error("bad result: " + JSON.stringify(nested));
