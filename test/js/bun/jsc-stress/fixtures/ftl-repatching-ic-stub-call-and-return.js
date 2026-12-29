// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected: " + expected);
}

function makeObjects() {
    let objects = [];
    objects.push({ x: 1 });
    objects.push({ a: 0, x: 2 });
    objects.push({ a: 0, b: 0, x: 3 });
    objects.push({ get x() { return 4; } });
    objects.push(Object.create({ x: 5 }));
    objects.push(new Proxy({ x: 6 }, { }));
    objects.push(Object.create({ get x() { return 7; } }));
    objects.push([1, 2, 3]);
    return objects;
}
let objects = makeObjects();
objects[7].x = 8;

function getX(o) {
    return o.x;
}
noInline(getX);

function getByVal(o, key) {
    return o[key];
}
noInline(getByVal);

function putX(o, v) {
    o.x = v;
}
noInline(putX);

function hasX(o) {
    return "x" in o;
}
noInline(hasX);

for (let i = 0; i < testLoopCount; ++i) {
    let o = objects[i % objects.length];
    shouldBe(getX(o), (i % objects.length) + 1);
    shouldBe(getByVal(o, "x"), (i % objects.length) + 1);
    shouldBe(hasX(o), true);
}

let setterCalls = 0;
let setterObjects = [
    { x: 0 },
    { a: 0, x: 0 },
    { set x(v) { setterCalls += v; } },
    Object.create({ set x(v) { setterCalls += v; } }),
];
let expectedSetterCalls = 0;
for (let i = 0; i < testLoopCount; ++i) {
    let index = i % setterObjects.length;
    putX(setterObjects[index], 1);
    if (index >= 2)
        ++expectedSetterCalls;
}
shouldBe(setterCalls, expectedSetterCalls);

let throwing = false;
let throwingObjects = [
    { x: 1 },
    { a: 0, x: 2 },
    { get x() { if (throwing) throw new Error("getter"); return 3; } },
];
function getXWithLiveValues(o, a, b) {
    let c = a + b;
    let result;
    try {
        result = o.x;
    } catch (e) {
        return c * 2;
    }
    return result + c;
}
noInline(getXWithLiveValues);

for (let i = 0; i < testLoopCount; ++i) {
    let index = i % throwingObjects.length;
    throwing = (i & 7) === 7;
    let expected = (index === 2 && throwing) ? (i + 1) * 2 : (index + 1) + i + 1;
    shouldBe(getXWithLiveValues(throwingObjects[index], i, 1), expected);
}

let proto = { x: 10 };
let mutatingObjects = [
    { x: 1 },
    { a: 0, x: 2 },
    Object.create(proto),
    { get x() { proto.x = proto.x + 1; return 4; } },
];
for (let i = 0; i < testLoopCount; ++i) {
    let index = i % mutatingObjects.length;
    let result = getX(mutatingObjects[index]);
    if (index === 2)
        shouldBe(result, proto.x);
    else
        shouldBe(result, index + 1);
}

function deep(n) {
    if (!n)
        return getX(objects[3]);
    return deep(n - 1);
}
let reentrant = {
    get x() {
        return deep(10) + getX(objects[6]);
    }
};
for (let i = 0; i < testLoopCount; ++i)
    shouldBe(getX(i & 1 ? reentrant : objects[i % objects.length]), i & 1 ? 11 : (i % objects.length) + 1);

function shouldThrowTypeError(func) {
    let caught = null;
    try {
        func();
    } catch (e) {
        caught = e;
    }
    if (!(caught instanceof TypeError))
        throw new Error("expected TypeError but got " + caught);
}

let missObjects = [{ y: 1 }, { a: 0, y: 2 }, { b: 0, y: 3 }];
function getYOrCatch(o, a, b) {
    let c = a * 3 + b;
    let result;
    try {
        result = o.y;
    } catch (e) {
        return c + 1000;
    }
    return result + c;
}
noInline(getYOrCatch);

function putYStrict(o, v) {
    "use strict";
    o.y = v;
}
noInline(putYStrict);

function deleteYStrict(o) {
    "use strict";
    return delete o.y;
}
noInline(deleteYStrict);

function isInstance(o, c) {
    return o instanceof c;
}
noInline(isInstance);

class A { }
class B { }
let frozen = Object.freeze({ y: 1 });
let sealed = Object.seal({ y: 1 });
let throwingProxy = new Proxy({ }, { get() { throw new TypeError("get"); } });
for (let i = 0; i < testLoopCount; ++i) {
    let o = missObjects[i % missObjects.length];
    let expected = (i % missObjects.length) + 1 + i * 3 + 1;
    shouldBe(getYOrCatch(o, i, 1), expected);
    if (!(i & 15))
        shouldBe(getYOrCatch(throwingProxy, i, 1), i * 3 + 1 + 1000);

    putYStrict(missObjects[i % missObjects.length], (i % missObjects.length) + 1);
    if (!(i & 15))
        shouldThrowTypeError(() => putYStrict(frozen, 2));

    shouldBe(deleteYStrict({ y: 1, z: i }), true);
    if (!(i & 15))
        shouldThrowTypeError(() => deleteYStrict(sealed));

    shouldBe(isInstance(i & 1 ? new A : new B, i & 1 ? A : B), true);
    if (!(i & 15))
        shouldThrowTypeError(() => isInstance({ }, { }));
}
shouldBe(frozen.y, 1);
shouldBe(sealed.y, 1);

function deleteYStrictOrCatch(o, a) {
    "use strict";
    let c = a + 1;
    try {
        return delete o.y;
    } catch (e) {
        return c;
    }
}
noInline(deleteYStrictOrCatch);

function isInstanceOrCatch(o, k, a) {
    let c = a + 2;
    try {
        return o instanceof k;
    } catch (e) {
        return c;
    }
}
noInline(isInstanceOrCatch);

for (let i = 0; i < testLoopCount; ++i) {
    let o = { y: 1 };
    if (i & 1)
        Object.defineProperty(o, "y", { value: 1, configurable: false });
    shouldBe(deleteYStrictOrCatch(o, i), (i & 1) ? i + 1 : true);
    shouldBe(isInstanceOrCatch(i & 1 ? new A : new B, (i % 3) ? (i & 1 ? A : B) : { }, i), (i % 3) ? true : i + 2);
}

class Brand {
    #p = 1;
    static has(o) { return #p in o; }
    static get(o) { return o.#p; }
}
let brandObjects = [new Brand, new Brand, { }, [ ]];
for (let i = 0; i < testLoopCount; ++i) {
    let o = brandObjects[i % brandObjects.length];
    let isBrand = (i % brandObjects.length) < 2;
    shouldBe(Brand.has(o), isBrand);
    if (isBrand)
        shouldBe(Brand.get(o), 1);
    else
        shouldThrowTypeError(() => Brand.get(o));
}
