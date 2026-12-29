// @bun
//@ runDefault()

// Free `a`'s Contiguous PreciseAllocation butterfly during element 0's toString callback and get a
// fresh ArrayStorage butterfly with the same publicLength (N) reallocated at the same address:
//   1. a.length = N + 1   frees `a`'s butterfly via reallocArrayRightIfPossible.
//   2. a.length = L       shrinks into the pre-cut `e` hole so `a`'s old block stays free.
//   3. a.length = 2 ** 31 converts Contiguous -> ArrayStorage, landing in `a`'s freed block.
//   4. a.length = N       restores publicLength in place.

var L = 65536;
var N = 131072;       // > 8KB so the Contiguous butterfly is a PreciseAllocation.
var COUNT = 0x4141;   // >= (N + 1) / 8 so `a.length = N + 1` stays Contiguous.

var keep = [];
for (var k = 0; k < 4; k++)
    keep.push(new ArrayBuffer(2 * 1024 * 1024 + 4096 * k));
for (var k = 0; k < 8; k++)
    keep.push(new Array(L + 2));

var e = new Array(L + 2);
var a = new Array(N);

e[0] = {};
for (var i = 1; i < L + 2; i++)
    e[i] = i;

a[0] = { toString() { inCallback(); return "x"; } };
for (var i = 1; i < COUNT; i++)
    a[i] = i;

e.length = L + 3;           // Realloc-grow e, freeing its old block: an exact-size hole below a.

// Push freed PreciseAllocations through ASan's 256MB FIFO quarantine so they can be reused.
function flushQuarantine(bytes)
{
    var sz = 2 * 1024 * 1024;   // Larger than a's butterfly, so these never land in its hole.
    var ab = new ArrayBuffer(sz);
    for (var freed = 0; freed < bytes; freed += sz)
        ab = ab.transfer(sz + 16 * ((freed / sz) & 1 ? 1 : 2));
    return ab;
}

var callbackRan = false;
var hold;
function inCallback()
{
    a.length = N + 1;
    hold = flushQuarantine(320 * 1024 * 1024);
    a.length = L;
    a.length = 2 ** 31;
    a.length = N;
    callbackRan = true;
}

var actual = a.join(",");

if (!callbackRan)
    throw new Error("toString callback did not complete");
if (a.length !== N)
    throw new Error("length was not restored: " + a.length);

var parts = ["x"];
for (var i = 1; i < N; i++) {
    var v = a[i];
    parts.push(v === undefined || v === null ? "" : String(v));
}
var expected = parts.join(",");

if (actual !== expected) {
    throw new Error("join mismatch: got " + actual.length + " chars, expected " + expected.length
        + " chars");
}

(function () {
    var b = [{ toString() { return "A"; } }, "b", 3, { toString() { return "D"; } }, 5];
    var got = b.join("-");
    if (got !== "A-b-3-D-5")
        throw new Error("benign re-entry join mismatch: " + got);
})();

(function () {
    var c = [{ toString() { c[1] = "grown"; c.push(7); return "A"; } }, "b"];
    var got = c.join("-");
    if (got !== "A-grown")
        throw new Error("butterfly-moved join mismatch: " + got);
})();

(function () {
    var d = [{ toString() { Object.defineProperty(d, 1, { get() { return "getter"; } }); return "A"; } }, "b"];
    var got = d.join("-");
    if (got !== "A-getter")
        throw new Error("structure-transition join mismatch: " + got);
})();
