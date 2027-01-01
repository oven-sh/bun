// @bun
function shouldBe(actual, expected, description) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected " + expected + " (" + description + ")");
}

function shouldThrow(fn, expectedMessageSubstring, description) {
    let threw = false;
    try {
        fn();
    } catch (e) {
        threw = true;
        if (expectedMessageSubstring && !String(e).includes(expectedMessageSubstring))
            throw new Error("wrong error: " + e + " expected substring " + expectedMessageSubstring + " (" + description + ")");
    }
    if (!threw)
        throw new Error("did not throw (" + description + ")");
}

function flatten(s) {
    s.indexOf("#");
    return s;
}
noInline(flatten);

function makeNonAtom(s) {
    if (!s.length)
        return "x".slice(1);
    const mid = s.length >> 1;
    return flatten(s.slice(0, mid) + s.slice(mid));
}
noInline(makeNonAtom);

function makeResolved16BitOf8Bit(s) {
    return flatten(flatten("\u3042" + s + "\u3044").slice(1, 1 + s.length));
}
noInline(makeResolved16BitOf8Bit);

function makeRope(s) {
    const mid = s.length >> 1;
    return s.slice(0, mid) + s.slice(mid);
}
noInline(makeRope);

// 1. LazyJSConstant folding: SmallStrings bypass, SpecStringIdent, CSE, Switch, Compare, MapHash, MakeAtomString.
function lazyKeyHelper(suffix) {
    return "pref_" + suffix;
}

function testLazySwitch(flag) {
    const k = flag ? lazyKeyHelper("alpha") : lazyKeyHelper("beta");
    switch (k) {
    case "pref_alpha":
        return 10;
    case "pref_beta":
        return 20;
    default:
        return -1;
    }
}
noInline(testLazySwitch);

function testLazyComparisons(flag) {
    const a = lazyKeyHelper("abc");
    const b = "pref_" + "abc";
    const c = lazyKeyHelper("abd");
    const empty = "" + 42;
    const single = "a".toUpperCase();
    const nonLatin1 = "\u3042".slice(0, 1);
    const eq1 = (a === b) && (a == b) && Object.is(a, b);
    const cmp1 = (a < c) && (a <= b) && (c > a) && (c >= b) && !(a > c);
    const small = (empty === "42") && (single === "A") && (nonLatin1 === "\u3042");
    // Duplicate LazyJSConstants to exercise CSE.
    const cse1 = lazyKeyHelper("cse_target_long_string");
    const cse2 = lazyKeyHelper("cse_target_long_string");
    return (eq1 ? 1 : 0) | ((cmp1 ? 1 : 0) << 1) | ((small ? 1 : 0) << 2) | ((cse1 === cse2 ? 1 : 0) << 3) | ((flag ? 1 : 0) << 4);
}
noInline(testLazyComparisons);

const testMap = new Map();
testMap.set("pref_map_key", 1234);
const testSet = new Set(["pref_set_key"]);

function testLazyMapAndSet(map, set) {
    const k1 = lazyKeyHelper("map_key");
    const k2 = lazyKeyHelper("set_key");
    const k3 = lazyKeyHelper("missing_key");
    return (map.get(k1) || 0) + (set.has(k2) ? 10 : 0) + (map.has(k3) ? 100 : 0);
}
noInline(testLazyMapAndSet);

// Large strings > ginormousStringLength (10000): O(1) length / charCodeAt / codePointAt and bounded concat.
const largeStr = flatten("abcdefghij".repeat(1200));
const largePart = flatten("x".repeat(6000));

function testLargeStringOps() {
    const joined = largePart + largePart;
    return largeStr.length + largeStr.charCodeAt(11999) + largeStr.codePointAt(10005) + joined.length;
}
noInline(testLargeStringOps);

// 2. GetByVal / PutByVal / PutByValDirect / InByVal / DeleteByVal / DefineDataProperty folding
//    with non-atom JSString*, LazyJSConstant, Symbol, index strings, and long strings.
const nonAtomKey = makeNonAtom("non_atom_prop_key");
const nonAtomKey16 = makeResolved16BitOf8Bit("non_atom_16bit_prop");
const longNonAtomKey = makeNonAtom("long_key_".repeat(150));
const symKey = Symbol("sym_prop_key");

function testPropertyOpsLazy(obj, v) {
    const k = lazyKeyHelper("dyn_prop");
    const hadBefore = k in obj;
    obj[k] = v;
    const got = obj[k];
    const hadAfter = k in obj;
    const deleted = delete obj[k];
    const hadAfterDelete = k in obj;
    return [hadBefore, got, hadAfter, deleted, hadAfterDelete];
}
noInline(testPropertyOpsLazy);

function testPropertyOpsNonAtom(obj, v) {
    obj[nonAtomKey] = v;
    obj[nonAtomKey16] = v + 1;
    obj[longNonAtomKey] = v + 2;
    obj[symKey] = v + 3;
    const sum = obj[nonAtomKey] + obj[nonAtomKey16] + obj[longNonAtomKey] + obj[symKey];
    const hasAll = (nonAtomKey in obj) && (nonAtomKey16 in obj) && (longNonAtomKey in obj) && (symKey in obj);
    const del1 = delete obj[nonAtomKey];
    const del2 = delete obj[nonAtomKey16];
    const del3 = delete obj[symKey];
    return [sum, hasAll, del1, del2, del3, nonAtomKey in obj];
}
noInline(testPropertyOpsNonAtom);

function testPutByValDirect(v) {
    const protoKey = lazyKeyHelper("") === "pref_" ? ("__pro" + "to__") : "x";
    const dynKey = lazyKeyHelper("literal_prop");
    const obj = {
        [protoKey]: { a: 1 },
        [dynKey]: v,
        [nonAtomKey]: v + 1,
        [symKey]: v + 2,
    };
    return [
        Object.getPrototypeOf(obj) === Object.prototype,
        Object.prototype.hasOwnProperty.call(obj, "__proto__"),
        obj.__proto__.a,
        obj.pref_literal_prop,
        obj[nonAtomKey],
        obj[symKey],
    ];
}
noInline(testPutByValDirect);

function testDefineDataProperty(v) {
    const obj = { existing: 1 };
    const kLazy = lazyKeyHelper("defined_prop");
    Object.defineProperty(obj, kLazy, { value: v, writable: true, enumerable: true, configurable: true });
    Object.defineProperty(obj, nonAtomKey, { value: v + 10, writable: true, enumerable: true, configurable: true });
    Object.defineProperty(obj, symKey, { value: v + 20, writable: true, enumerable: true, configurable: true });
    // Existing property must still update properly (not mis-folded as add).
    Object.defineProperty(obj, "exist" + "ing", { value: v + 30, writable: true, enumerable: true, configurable: true });
    return obj.pref_defined_prop + obj[nonAtomKey] + obj[symKey] + obj.existing;
}
noInline(testDefineDataProperty);

function testStrictDeleteNonConfigurable(obj) {
    "use strict";
    const k = lazyKeyHelper("locked");
    return delete obj[k];
}
noInline(testStrictDeleteNonConfigurable);

function testDeletePrimitiveOrNull(base) {
    const k = lazyKeyHelper("prim");
    return delete base[k];
}
noInline(testDeletePrimitiveOrNull);

function testIndexStringPropertyOps(arr, v) {
    const k = "0" + "";
    arr[k] = v;
    const got = arr[k];
    const has = k in arr;
    const del = delete arr[k];
    return [got, has, del, 0 in arr];
}
noInline(testIndexStringPropertyOps);

// CheckIdent elimination when ByteCodeParser sees a monomorphic GetByVal with non-atom or LazyJSConstant key.
function getPropHelper(o, k) {
    return o[k];
}
function testInlinedCheckIdent(o) {
    return getPropHelper(o, lazyKeyHelper("ident")) + getPropHelper(o, nonAtomKey);
}
noInline(testInlinedCheckIdent);

// 3. HasOwnProperty folding & constant/SpecStringIdent key codegen.
const protoObj = { inherited: 99 };
let getterCalls = 0;

function makePlainWithGetter() {
    const o = Object.create(protoObj);
    o.ownA = 1;
    o[symKey] = 2;
    Object.defineProperty(o, "hidden", { value: 3, enumerable: false, configurable: true });
    Object.defineProperty(o, "getterProp", {
        get() {
            getterCalls++;
            return 42;
        },
        configurable: true,
    });
    return o;
}

const neverInternedNonAtom = makeNonAtom("never_interned_prop_xyz_987654321");

function testHasOwnPropertyFolded(o) {
    const h = Object.prototype.hasOwnProperty;
    return [
        h.call(o, "ownA"),
        h.call(o, "own" + "A"),
        h.call(o, "inherited"),
        h.call(o, neverInternedNonAtom),
        h.call(o, "never_seen_" + "suffix_12345"),
        h.call(o, symKey),
        h.call(o, "hidden"),
        h.call(o, "getterProp"),
    ];
}
noInline(testHasOwnPropertyFolded);

function testHasOwnPropertyPolymorphic(o) {
    const h = Object.prototype.hasOwnProperty;
    return [
        h.call(o, "shared"),
        h.call(o, "only" + "One"),
        h.call(o, nonAtomKey),
        h.call(o, "absent_everywhere"),
    ];
}
noInline(testHasOwnPropertyPolymorphic);

function testHasOwnPropertyDynamicAtom(o, suffix) {
    const key = "own" + suffix;
    // Force MakeAtomString via property access or reuse.
    const dummy = o[key];
    return [Object.prototype.hasOwnProperty.call(o, key), dummy !== undefined];
}
noInline(testHasOwnPropertyDynamicAtom);

function testHasOwnPropertyExotic(dictObj, arr, fn, strObj, proxyObj) {
    const h = Object.prototype.hasOwnProperty;
    return [
        h.call(dictObj, "a"),
        h.call(dictObj, "b"),
        h.call(arr, "length"),
        h.call(arr, "0"),
        h.call(fn, "length"),
        h.call(fn, "name"),
        h.call(strObj, "length"),
        h.call(strObj, "0"),
        h.call(proxyObj, "trapped"),
    ];
}
noInline(testHasOwnPropertyExotic);

// 4. compileStringEquality / stringsEqual & ArrayIndexOf / ArrayIncludes with non-atom constants.
const longNonAtom8 = makeNonAtom("non_atom_equality_target_string_012345");
const longNonAtom16Of8 = makeResolved16BitOf8Bit("non_atom_equality_target_string_012345");
const longNonAtom16 = makeNonAtom("\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f\u3051\u3053\u3055\u3057\u3059\u305b\u305d\u305f\u3061\u3064");

function testNonAtomStringEquality(s) {
    const lazyLong = "non_atom_equality_" + "target_string_012345";
    return (
        ((s === longNonAtom8) ? 1 : 0)
        | ((s === longNonAtom16Of8) ? 2 : 0)
        | ((s === lazyLong) ? 4 : 0)
        | ((s === longNonAtom16) ? 8 : 0)
    );
}
noInline(testNonAtomStringEquality);

const cowAtomArray = ["foo", "bar", "non_atom_equality_target_string_012345", "\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f\u3051\u3053\u3055\u3057\u3059\u305b\u305d\u305f\u3061\u3064"];

function testArrayIndexOfNonAtomConst(arr) {
    const lazyTarget = "non_atom_equality_" + "target_string_012345";
    return [
        arr.indexOf(longNonAtom8),
        arr.includes(longNonAtom16Of8),
        arr.indexOf(lazyTarget),
        arr.includes(longNonAtom16),
        arr.indexOf(neverInternedNonAtom),
    ];
}
noInline(testArrayIndexOfNonAtomConst);

// 5. loadPair64 paths: string indexed load, charCodeAt, charAt, at, startsWith, endsWith, stringEqualThunk.
function testLoadPairPaths(s, idx) {
    return [
        s[idx],
        s.charCodeAt(idx),
        s.charAt(idx),
        s.at(idx),
        s.startsWith("hello_"),
        s.endsWith("_world"),
    ];
}
noInline(testLoadPairPaths);

// Warm up and verify across tiers.
const plainObj = makePlainWithGetter();
const polyA = { shared: 1, onlyOne: 2 };
const polyB = { shared: 1, [nonAtomKey]: 3 };
const dictObj = { a: 1, b: 2, c: 3 };
delete dictObj.c;
let proxyTraps = 0;
const proxyObj = new Proxy({ trapped: 1 }, {
    getOwnPropertyDescriptor(target, prop) {
        proxyTraps++;
        return Object.getOwnPropertyDescriptor(target, prop);
    }
});
function namedFn(x, y) { return x + y; }
const strObj = new String("abc");
const nonAtomIdentObj = { pref_ident: 7, [nonAtomKey]: 11 };

const mixedArray = ["foo", makeNonAtom("non_atom_equality_target_string_012345"), makeRope("bar_baz"), makeNonAtom(longNonAtom16)];
const ropeSub8 = flatten("XXhello_middle_worldYY").slice(2, 20);
const ropeSub16 = flatten("\u3042\u3044hello_middle_world\u3046").slice(2, 20);
const plain8 = flatten("hello_middle_world");
const plain16 = flatten("\u3042hello_middle_world");

const iterations = Math.min(testLoopCount, 2500);
for (let i = 0; i < iterations; ++i) {
    shouldBe(testLazySwitch(i & 1), (i & 1) ? 10 : 20, "testLazySwitch");
    shouldBe(testLazyComparisons(i & 1), 15 | ((i & 1) << 4), "testLazyComparisons");
    shouldBe(testLazyMapAndSet(testMap, testSet), 1244, "testLazyMapAndSet");

    if ((i & 15) === 0)
        shouldBe(testLargeStringOps(), 12000 + "j".charCodeAt(0) + "f".charCodeAt(0) + 12000, "testLargeStringOps");

    const o1 = {};
    const r1 = testPropertyOpsLazy(o1, i);
    shouldBe(r1[0], false, "lazy hadBefore");
    shouldBe(r1[1], i, "lazy got");
    shouldBe(r1[2], true, "lazy hadAfter");
    shouldBe(r1[3], true, "lazy deleted");
    shouldBe(r1[4], false, "lazy hadAfterDelete");

    const o2 = {};
    const r2 = testPropertyOpsNonAtom(o2, i);
    shouldBe(r2[0], 4 * i + 6, "nonAtom sum");
    shouldBe(r2[1], true, "nonAtom hasAll");
    shouldBe(r2[2], true, "nonAtom del1");
    shouldBe(r2[3], true, "nonAtom del2");
    shouldBe(r2[4], true, "nonAtom del3");
    shouldBe(r2[5], false, "nonAtom absent after del");

    const r3 = testPutByValDirect(i);
    shouldBe(r3[0], true, "PutByValDirect proto intact");
    shouldBe(r3[1], true, "PutByValDirect __proto__ own");
    shouldBe(r3[2], 1, "PutByValDirect __proto__.a");
    shouldBe(r3[3], i, "PutByValDirect lazy");
    shouldBe(r3[4], i + 1, "PutByValDirect nonAtom");
    shouldBe(r3[5], i + 2, "PutByValDirect sym");

    shouldBe(testDefineDataProperty(i), 4 * i + 60, "testDefineDataProperty");

    const rIdx = testIndexStringPropertyOps([], i);
    shouldBe(rIdx[0], i, "index got");
    shouldBe(rIdx[1], true, "index has");
    shouldBe(rIdx[2], true, "index del");
    shouldBe(rIdx[3], false, "index absent");

    shouldBe(testInlinedCheckIdent(nonAtomIdentObj), 18, "testInlinedCheckIdent");

    const rHop = testHasOwnPropertyFolded(plainObj);
    shouldBe(rHop[0], true, "hop ownA");
    shouldBe(rHop[1], true, "hop lazy ownA");
    shouldBe(rHop[2], false, "hop inherited");
    shouldBe(rHop[3], false, "hop neverInternedNonAtom");
    shouldBe(rHop[4], false, "hop neverSeenLazy");
    shouldBe(rHop[5], true, "hop symKey");
    shouldBe(rHop[6], true, "hop hidden");
    shouldBe(rHop[7], true, "hop getterProp");
    shouldBe(getterCalls, 0, "hop must not invoke getter");

    const pObj = (i & 1) ? polyA : polyB;
    const rPoly = testHasOwnPropertyPolymorphic(pObj);
    shouldBe(rPoly[0], true, "poly shared");
    shouldBe(rPoly[1], !!(i & 1), "poly onlyOne");
    shouldBe(rPoly[2], !(i & 1), "poly nonAtomKey");
    shouldBe(rPoly[3], false, "poly absent");

    const rDynAtom = testHasOwnPropertyDynamicAtom(plainObj, (i & 1) ? "A" : "B");
    shouldBe(rDynAtom[0], !!(i & 1), "dynAtom hop");
    shouldBe(rDynAtom[1], !!(i & 1), "dynAtom get");

    if ((i & 7) === 0) {
        const prevTraps = proxyTraps;
        const rExotic = testHasOwnPropertyExotic(dictObj, [10], namedFn, strObj, proxyObj);
        shouldBe(rExotic[0], true, "dict a");
        shouldBe(rExotic[1], true, "dict b");
        shouldBe(rExotic[2], true, "arr length");
        shouldBe(rExotic[3], true, "arr 0");
        shouldBe(rExotic[4], true, "fn length");
        shouldBe(rExotic[5], true, "fn name");
        shouldBe(rExotic[6], true, "strObj length");
        shouldBe(rExotic[7], true, "strObj 0");
        shouldBe(rExotic[8], true, "proxy trapped");
        shouldBe(proxyTraps, prevTraps + 1, "proxy trap invoked");
    }

    shouldBe(testNonAtomStringEquality(makeNonAtom("non_atom_equality_target_string_012345")), 7, "eq nonAtom8");
    shouldBe(testNonAtomStringEquality(makeResolved16BitOf8Bit("non_atom_equality_target_string_012345")), 7, "eq 16of8");
    shouldBe(testNonAtomStringEquality(makeRope("non_atom_equality_target_string_012345")), 7, "eq rope8");
    shouldBe(testNonAtomStringEquality(makeRope("non_atom_equality_target_string_012345_diff")), 0, "eq rope8 diff");
    shouldBe(testNonAtomStringEquality(makeNonAtom(longNonAtom16)), 8, "eq nonAtom16");

    const arr = (i & 1) ? cowAtomArray : mixedArray;
    const rArr = testArrayIndexOfNonAtomConst(arr);
    shouldBe(rArr[0], (i & 1) ? 2 : 1, "indexOf longNonAtom8");
    shouldBe(rArr[1], true, "includes longNonAtom16Of8");
    shouldBe(rArr[2], (i & 1) ? 2 : 1, "indexOf lazyTarget");
    shouldBe(rArr[3], true, "includes longNonAtom16");
    shouldBe(rArr[4], -1, "indexOf absent");

    const rLp1 = testLoadPairPaths(plain8, 0);
    shouldBe(rLp1[0], "h", "lp plain8 []");
    shouldBe(rLp1[1], "h".charCodeAt(0), "lp plain8 charCodeAt");
    shouldBe(rLp1[2], "h", "lp plain8 charAt");
    shouldBe(rLp1[3], "h", "lp plain8 at");
    shouldBe(rLp1[4], true, "lp plain8 startsWith");
    shouldBe(rLp1[5], true, "lp plain8 endsWith");

    const rLp2 = testLoadPairPaths(ropeSub8, 6);
    shouldBe(rLp2[0], "m", "lp ropeSub8 []");
    shouldBe(rLp2[4], true, "lp ropeSub8 startsWith");
    shouldBe(rLp2[5], true, "lp ropeSub8 endsWith");

    if ((i & 7) === 0) {
        const rLp3 = testLoadPairPaths(plain16, 0);
        shouldBe(rLp3[0], "\u3042", "lp plain16 []");
        shouldBe(rLp3[1], 0x3042, "lp plain16 charCodeAt");
        shouldBe(rLp3[4], false, "lp plain16 startsWith");
        shouldBe(rLp3[5], true, "lp plain16 endsWith");

        const rLp4 = testLoadPairPaths(ropeSub16, 0);
        shouldBe(rLp4[0], "h", "lp ropeSub16 []");
        shouldBe(rLp4[4], true, "lp ropeSub16 startsWith");
        shouldBe(rLp4[5], true, "lp ropeSub16 endsWith");
    }

    shouldBe(testDeletePrimitiveOrNull(42), true, "delete primitive");
}

// Verify dictionary mutation after warming up testHasOwnPropertyExotic.
delete dictObj.a;
shouldBe(testHasOwnPropertyExotic(dictObj, [], namedFn, strObj, proxyObj)[0], false, "dict a after delete");
shouldBe(testHasOwnPropertyExotic(dictObj, [], namedFn, strObj, proxyObj)[3], false, "empty arr 0");

// Verify strict delete on non-configurable property throws after DFG/FTL tier-up.
const lockedObj = {};
Object.defineProperty(lockedObj, "pref_locked", { value: 1, configurable: false });
const unlockedObj = { pref_locked: 1 };
for (let i = 0; i < Math.min(testLoopCount, 2000); ++i) {
    unlockedObj.pref_locked = i;
    shouldBe(testStrictDeleteNonConfigurable(unlockedObj), true, "strict delete configurable");
}
shouldThrow(() => testStrictDeleteNonConfigurable(lockedObj), "TypeError", "strict delete non-configurable");
shouldThrow(() => testDeletePrimitiveOrNull(null), "TypeError", "delete null");
