// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error('bad value: ' + actual + ' expected: ' + expected);
}

function fromCode(c) {
    return String.fromCharCode(c);
}
noInline(fromCode);

function charAtOf(s, i) {
    return s.charAt(i);
}
noInline(charAtOf);

var wide = '';
for (var k = 0x100; k < 0x100 + 1024; ++k)
    wide += String.fromCharCode(k);

for (var i = 0; i < testLoopCount; ++i) {
    var c = 0x100 + ((i * 37) % 0xFF00);
    var a = fromCode(c);
    shouldBe(a.length, 1);
    shouldBe(a.charCodeAt(0), c);
    shouldBe(fromCode(c), a);

    var sameSlot = c + 256 < 0x10000 ? c + 256 : c - 256;
    var b = fromCode(sameSlot);
    shouldBe(b.charCodeAt(0), sameSlot);
    shouldBe(fromCode(c), a);

    var j = i % 1024;
    var ch = charAtOf(wide, j);
    shouldBe(ch.charCodeAt(0), 0x100 + j);
    shouldBe(wide[j], ch);
}

// Fill the low half of the slots with strings nothing else references, collect them, then allocate
// strings that land in the high half of the slots so the collected cells get swept and reused. A
// slot still pointing at a collected string would hand out a destroyed or reused cell.
function fillThenCollect(base, collect) {
    for (var k = 0; k < 128; ++k)
        fromCode(base + k);
    collect();
    for (var k = 0; k < 8192; ++k)
        fromCode(0x5080 + ((k >> 7) << 8) + (k & 0x7F));
    for (var k = 0; k < 128; ++k) {
        var s = fromCode(base + k);
        shouldBe(s.length, 1);
        shouldBe(s.charCodeAt(0), base + k);
    }
}

for (var round = 0; round < 4; ++round)
    fillThenCollect(0x3000 + round * 0x100, round & 1 ? edenGC : gc);

function sliceOf(s, i) {
    return s.slice(i, i + 1);
}
noInline(sliceOf);

function substringOf(s, i) {
    return s.substring(i, i + 1);
}
noInline(substringOf);

function matchOf(s) {
    return /(.)(.)/.exec(s);
}
noInline(matchOf);

var cjk = '';
for (var k = 0; k < 512; ++k)
    cjk += String.fromCharCode(0x4E00 + k);
var rope = cjk.slice(0, 256) + cjk.slice(256);

for (var i = 0; i < testLoopCount; ++i) {
    var j = i % 512;
    var expected = 0x4E00 + j;
    var s1 = sliceOf(cjk, j);
    shouldBe(s1.length, 1);
    shouldBe(s1.charCodeAt(0), expected);
    shouldBe(substringOf(cjk, j), s1);
    shouldBe(sliceOf(rope, j), s1);
    shouldBe(sliceOf(cjk.slice(j), 0), s1);

    var mj = i % 511;
    var m = matchOf(cjk.slice(mj, mj + 2));
    shouldBe(m[1].charCodeAt(0), 0x4E00 + mj);
    shouldBe(m[2].charCodeAt(0), 0x4E00 + mj + 1);

    if (!(i % 4096))
        (i & 4096 ? edenGC : gc)();
}
