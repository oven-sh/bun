// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected: " + expected);
}

var keys = [];
var object = {};
for (var i = 0; i < 64; ++i) {
    var key = "key" + i;
    keys.push(key);
    object[key] = i;
}

function freshCopy(string) {
    return string.toUpperCase().toLowerCase();
}
noInline(freshCopy);

function lookUp(string) {
    return object[string];
}
noInline(lookUp);

for (var round = 0; round < 20; ++round) {
    var copies = [];
    for (var i = 0; i < 4096; ++i) {
        var copy = freshCopy(keys[i & 63]);
        shouldBe(lookUp(copy), i & 63);
        if (!(i & 255))
            copies.push(copy);
    }
    gc();
    for (var i = 0; i < copies.length; ++i) {
        shouldBe(copies[i], keys[(i * 256) & 63]);
        shouldBe(copies[i].length, keys[(i * 256) & 63].length);
        shouldBe(lookUp(copies[i]), (i * 256) & 63);
    }
}
