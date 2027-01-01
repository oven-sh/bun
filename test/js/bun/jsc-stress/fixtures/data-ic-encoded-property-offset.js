// @bun
const loopCount = Math.ceil(testLoopCount / 4);

function shouldBe(actual, expected, msg) {
    if (actual !== expected)
        throw new Error(msg + ": got " + String(actual) + ", expected " + String(expected));
}

function makeObjectWithProps(count, suffix) {
    let o = {};
    for (let i = 0; i < count; ++i)
        o["p" + i + (suffix || "")] = i;
    return o;
}

const symInline = Symbol("symInline");
const symOOL = Symbol("symOOL");
const symGetter = Symbol("symGetter");
const symSetter = Symbol("symSetter");
const symDel = Symbol("symDel");

// 1. Polymorphic GetById (own & prototype, inline & out-of-line).
{
    function polyGet(o) { return o.target; }
    noInline(polyGet);

    let o1 = { target: 1 };
    let o2 = { a: 0, target: 2 };
    let o3 = makeObjectWithProps(12);
    o3.target = 3;
    let protoInline = { target: 4 };
    let o4 = Object.create(protoInline);
    o4.x = 1;
    let protoOOL = makeObjectWithProps(12);
    protoOOL.target = 5;
    let o5 = Object.create(protoOOL);
    o5.y = 2;

    let objs = [o1, o2, o3, o4, o5];
    let expected = [1, 2, 3, 4, 5];
    for (let i = 0; i < loopCount; ++i) {
        let idx = i % objs.length;
        shouldBe(polyGet(objs[idx]), expected[idx], "polyGet " + idx);
    }
}

// 2. GetByVal (string, symbol, undefined/null/true/false; own & proto, inline & OOL).
{
    function getByVal(o, k) { return o[k]; }
    noInline(getByVal);
    function getByValPrim(o, k) { return o[k]; }
    noInline(getByValPrim);

    let oInline = { k: 10, [symInline]: 11, undefined: 12, null: 13, true: 14, false: 15 };
    let oOOL = makeObjectWithProps(12);
    oOOL.k = 20;
    oOOL[symOOL] = 21;
    oOOL[undefined] = 22;
    oOOL[null] = 23;
    oOOL[true] = 24;
    oOOL[false] = 25;

    let pInline = Object.create(oInline);
    pInline.extra = 1;
    let pOOL = Object.create(oOOL);
    pOOL.extra2 = 2;

    let strKey = "k";
    for (let i = 0; i < loopCount; ++i) {
        shouldBe(getByVal(oInline, strKey), 10, "getByVal inline str");
        shouldBe(getByVal(oOOL, strKey), 20, "getByVal ool str");
        shouldBe(getByVal(pInline, strKey), 10, "getByVal proto inline str");
        shouldBe(getByVal(pOOL, strKey), 20, "getByVal proto ool str");
        shouldBe(getByVal(oInline, symInline), 11, "getByVal inline sym");
        shouldBe(getByVal(oOOL, symOOL), 21, "getByVal ool sym");
        shouldBe(getByVal(pInline, symInline), 11, "getByVal proto inline sym");
        shouldBe(getByVal(pOOL, symOOL), 21, "getByVal proto ool sym");

        shouldBe(getByValPrim(oInline, undefined), 12, "getByValPrim inline undef");
        shouldBe(getByValPrim(oOOL, undefined), 22, "getByValPrim ool undef");
        shouldBe(getByValPrim(oInline, null), 13, "getByValPrim inline null");
        shouldBe(getByValPrim(oOOL, null), 23, "getByValPrim ool null");
        shouldBe(getByValPrim(oInline, true), 14, "getByValPrim inline true");
        shouldBe(getByValPrim(oOOL, true), 24, "getByValPrim ool true");
        shouldBe(getByValPrim(oInline, false), 15, "getByValPrim inline false");
        shouldBe(getByValPrim(oOOL, false), 25, "getByValPrim ool false");
        shouldBe(getByValPrim(pOOL, true), 24, "getByValPrim proto ool true");
    }
}

// 3. GetById & GetByVal getters (own & proto, inline & OOL).
{
    function getIdGetter(o) { return o.g; }
    noInline(getIdGetter);
    function getValGetter(o, k) { return o[k]; }
    noInline(getValGetter);

    let o1 = { a: 1, get g() { return this.a + 100; } };
    Object.defineProperty(o1, symGetter, { get() { return this.a + 200; } });

    let o2 = makeObjectWithProps(12);
    o2.a = 2;
    Object.defineProperty(o2, "g", { get() { return this.a + 300; } });
    Object.defineProperty(o2, symGetter, { get() { return this.a + 400; } });

    let proto = makeObjectWithProps(12);
    Object.defineProperty(proto, "g", { get() { return this.a + 500; } });
    Object.defineProperty(proto, symGetter, { get() { return this.a + 600; } });
    let o3 = Object.create(proto);
    o3.a = 3;

    let key = "g";
    for (let i = 0; i < loopCount; ++i) {
        shouldBe(getIdGetter(o1), 101, "getIdGetter inline");
        shouldBe(getIdGetter(o2), 302, "getIdGetter ool");
        shouldBe(getIdGetter(o3), 503, "getIdGetter proto ool");
        shouldBe(getValGetter(o1, key), 101, "getValGetter inline str");
        shouldBe(getValGetter(o2, key), 302, "getValGetter ool str");
        shouldBe(getValGetter(o3, key), 503, "getValGetter proto ool str");
        shouldBe(getValGetter(o1, symGetter), 201, "getValGetter inline sym");
        shouldBe(getValGetter(o2, symGetter), 402, "getValGetter ool sym");
        shouldBe(getValGetter(o3, symGetter), 603, "getValGetter proto ool sym");
    }
}

// 4. Polymorphic PutById replace & transitions (inline, non-alloc OOL, newly-alloc, realloc, indexed realloc).
{
    function polyPutReplace(o, v) { o.target = v; }
    noInline(polyPutReplace);
    function polyPutTrans(o, v) { o.added = v; }
    noInline(polyPutTrans);

    let r1 = { target: 0 };
    let r2 = { x: 1, target: 0 };
    let r3 = makeObjectWithProps(12);
    r3.target = 0;

    for (let i = 0; i < loopCount; ++i) {
        polyPutReplace(r1, i);
        polyPutReplace(r2, i + 1);
        polyPutReplace(r3, i + 2);
        shouldBe(r1.target, i, "polyPutReplace r1");
        shouldBe(r2.target, i + 1, "polyPutReplace r2");
        shouldBe(r3.target, i + 2, "polyPutReplace r3");

        // Inline transition.
        let t1 = { a: 1 };
        polyPutTrans(t1, i);
        shouldBe(t1.added, i, "polyPutTrans inline");

        // Newly allocating OOL transition (plain object with 6 inline props -> 7th goes OOL).
        let t2 = { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 };
        polyPutTrans(t2, i + 10);
        shouldBe(t2.added, i + 10, "polyPutTrans newly alloc");

        // Reallocating OOL transition (grow existing OOL storage).
        let t3 = { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 };
        t3.g = 7; t3.h = 8; t3.i = 9; t3.j = 10;
        polyPutTrans(t3, i + 20);
        shouldBe(t3.added, i + 20, "polyPutTrans realloc");

        // Indexed object OOL transition (hits operationReallocateButterflyAndTransition).
        let t4 = [1, 2, 3];
        t4.a = 1; t4.b = 2; t4.c = 3; t4.d = 4; t4.e = 5; t4.f = 6;
        polyPutTrans(t4, i + 30);
        shouldBe(t4.added, i + 30, "polyPutTrans indexed realloc");
    }
}

// 5. PutByVal replace & transitions (string, symbol, primitive keys; inline & OOL).
{
    function putVal(o, k, v) { o[k] = v; }
    noInline(putVal);
    function putValPrim(o, k, v) { o[k] = v; }
    noInline(putValPrim);

    let rInline = { k: 0, [symInline]: 0, undefined: 0, null: 0, true: 0, false: 0 };
    let rOOL = makeObjectWithProps(12);
    rOOL.k = 0; rOOL[symOOL] = 0; rOOL[undefined] = 0; rOOL[null] = 0; rOOL[true] = 0; rOOL[false] = 0;

    let key = "k";
    for (let i = 0; i < loopCount; ++i) {
        putVal(rInline, key, i);
        putVal(rOOL, key, i + 1);
        putVal(rInline, symInline, i + 2);
        putVal(rOOL, symOOL, i + 3);
        shouldBe(rInline.k, i, "putVal inline str");
        shouldBe(rOOL.k, i + 1, "putVal ool str");
        shouldBe(rInline[symInline], i + 2, "putVal inline sym");
        shouldBe(rOOL[symOOL], i + 3, "putVal ool sym");

        putValPrim(rInline, undefined, i);
        putValPrim(rOOL, undefined, i + 1);
        putValPrim(rInline, null, i + 2);
        putValPrim(rOOL, null, i + 3);
        putValPrim(rInline, true, i + 4);
        putValPrim(rOOL, true, i + 5);
        putValPrim(rInline, false, i + 6);
        putValPrim(rOOL, false, i + 7);
        shouldBe(rOOL[undefined], i + 1, "putValPrim ool undef");
        shouldBe(rOOL[false], i + 7, "putValPrim ool false");

        // Transition via PutByVal (inline + allocating OOL + primitive key OOL).
        let t1 = { a: 1 };
        putVal(t1, key, i);
        shouldBe(t1.k, i, "putVal trans inline");

        let t2 = { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 };
        putVal(t2, symOOL, i + 5);
        shouldBe(t2[symOOL], i + 5, "putVal trans ool sym");

        let t3 = { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 };
        putValPrim(t3, true, i + 6);
        shouldBe(t3[true], i + 6, "putValPrim trans ool true");
    }
}

// 6. PutById & PutByVal setters (strict & sloppy, own & proto, inline & OOL).
{
    function setIdStrict(o, v) { "use strict"; o.s = v; }
    noInline(setIdStrict);
    function setIdSloppy(o, v) { o.s = v; }
    noInline(setIdSloppy);
    function setValStrict(o, k, v) { "use strict"; o[k] = v; }
    noInline(setValStrict);

    let o1 = { out: 0, set s(v) { this.out = v + 1; } };
    Object.defineProperty(o1, symSetter, { set(v) { this.out = v + 2; } });

    let o2 = makeObjectWithProps(12);
    o2.out = 0;
    Object.defineProperty(o2, "s", { set(v) { this.out = v + 3; } });
    Object.defineProperty(o2, symSetter, { set(v) { this.out = v + 4; } });

    let proto = makeObjectWithProps(12);
    Object.defineProperty(proto, "s", { set(v) { this.out = v + 5; } });
    Object.defineProperty(proto, symSetter, { set(v) { this.out = v + 6; } });
    let o3 = Object.create(proto);
    o3.out = 0;

    let key = "s";
    for (let i = 0; i < loopCount; ++i) {
        setIdStrict(o1, i); shouldBe(o1.out, i + 1, "setIdStrict inline");
        setIdStrict(o2, i); shouldBe(o2.out, i + 3, "setIdStrict ool");
        setIdStrict(o3, i); shouldBe(o3.out, i + 5, "setIdStrict proto ool");
        setIdSloppy(o2, i); shouldBe(o2.out, i + 3, "setIdSloppy ool");
        setValStrict(o1, key, i); shouldBe(o1.out, i + 1, "setValStrict inline str");
        setValStrict(o2, key, i); shouldBe(o2.out, i + 3, "setValStrict ool str");
        setValStrict(o3, symSetter, i); shouldBe(o3.out, i + 6, "setValStrict proto ool sym");
    }
}

// 7. DeleteById & DeleteByVal (string & symbol, inline & OOL).
{
    function delId(o) { return delete o.d; }
    noInline(delId);
    function delVal(o, k) { return delete o[k]; }
    noInline(delVal);

    let key = "d";
    for (let i = 0; i < loopCount; ++i) {
        let a = { x: 1, d: 2 };
        shouldBe(delId(a), true, "delId inline");
        shouldBe("d" in a, false, "delId inline gone");

        let b = { a: 1, b: 2, c: 3, d0: 4, e: 5, f: 6 };
        b.d = 7;
        shouldBe(delId(b), true, "delId ool");
        shouldBe("d" in b, false, "delId ool gone");

        let c = { x: 1, d: 2 };
        shouldBe(delVal(c, key), true, "delVal inline str");
        shouldBe("d" in c, false, "delVal inline str gone");

        let d = { a: 1, b: 2, c: 3, d0: 4, e: 5, f: 6 };
        d[symDel] = 9;
        shouldBe(delVal(d, symDel), true, "delVal ool sym");
        shouldBe(symDel in d, false, "delVal ool sym gone");
    }
}

// 8. MegamorphicCache (Load, Private, Getter, Store replace & transition & reallocating, plus large OOL offsets).
{
    function megaGet(o) { return o.m; }
    noInline(megaGet);
    function megaGetVal(o, k) { return o[k]; }
    noInline(megaGetVal);
    function megaGetter(o) { return o.mg; }
    noInline(megaGetter);
    function megaPutReplace(o, v) { o.m = v; }
    noInline(megaPutReplace);
    function megaPutTrans(o, v) { o.added = v; }
    noInline(megaPutTrans);

    let shapes = [];
    let getterShapes = [];
    for (let s = 0; s < 20; ++s) {
        let o = {};
        if (s & 1) {
            for (let j = 0; j < 10 + (s % 5); ++j)
                o["f" + s + "_" + j] = j;
        } else {
            o["u" + s] = s;
        }
        if (s % 4 === 0) {
            let p = {};
            if (s & 4) {
                for (let j = 0; j < 10; ++j)
                    p["pf" + s + "_" + j] = j;
            }
            p.m = s * 10;
            let c = Object.create(p);
            c["c" + s] = s;
            shapes.push({ obj: c, expected: s * 10, own: false });
        } else {
            o.m = s * 10;
            shapes.push({ obj: o, expected: s * 10, own: true });
        }

        let g = {};
        if (s & 1) {
            for (let j = 0; j < 10 + (s % 4); ++j)
                g["gf" + s + "_" + j] = j;
        } else {
            g["gu" + s] = s;
        }
        g.val = s;
        if (s % 3 === 0) {
            let gp = makeObjectWithProps(s & 1 ? 10 : 2, "gp" + s);
            Object.defineProperty(gp, "mg", { get() { return this.val + 1000; } });
            let gc = Object.create(gp);
            gc["gc" + s] = s;
            gc.val = s;
            getterShapes.push({ obj: gc, expected: s + 1000 });
        } else {
            Object.defineProperty(g, "mg", { get() { return this.val + 2000; } });
            getterShapes.push({ obj: g, expected: s + 2000 });
        }
    }

    // Large out-of-line offsets: > 4158 (beyond int16 byte-offset limit) and > 32830 (beyond int16 slot-index maxOffset).
    let big5000 = {};
    for (let i = 0; i < 5000; ++i)
        big5000["k" + i] = i;
    big5000.m = 50000;

    let big33000 = {};
    for (let i = 0; i < 33000; ++i)
        big33000["q" + i] = i;
    big33000.m = 330000;

    let mKey = "m";
    for (let i = 0; i < loopCount; ++i) {
        let entry = shapes[i % shapes.length];
        shouldBe(megaGet(entry.obj), entry.expected, "megaGet " + (i % shapes.length));
        shouldBe(megaGetVal(entry.obj, mKey), entry.expected, "megaGetVal " + (i % shapes.length));

        let gEntry = getterShapes[i % getterShapes.length];
        shouldBe(megaGetter(gEntry.obj), gEntry.expected, "megaGetter " + (i % getterShapes.length));

        if (entry.own) {
            megaPutReplace(entry.obj, i);
            shouldBe(megaGet(entry.obj), i, "megaPutReplace");
            entry.expected = i;
        }
    }

    // Exercise large OOL offsets through the already-megamorphic sites.
    for (let i = 0; i < 200; ++i) {
        shouldBe(megaGet(big5000), 50000 + i, "megaGet big5000");
        shouldBe(megaGetVal(big5000, mKey), 50000 + i, "megaGetVal big5000");
        megaPutReplace(big5000, 50000 + i + 1);

        shouldBe(megaGet(big33000), 330000 + i, "megaGet big33000");
        shouldBe(megaGetVal(big33000, mKey), 330000 + i, "megaGetVal big33000");
        megaPutReplace(big33000, 330000 + i + 1);
    }

    // Megamorphic transitions (inline, non-allocating OOL, and reallocating OOL via operationPutByMegamorphicReallocating).
    let makers = [];
    for (let s = 0; s < 16; ++s) {
        if (s < 8) {
            makers.push(() => {
                let o = {};
                o["t" + s] = s;
                return o;
            });
        } else {
            // 6 inline props + s - 8 OOL props -> forces reallocating and non-allocating OOL transitions.
            makers.push(() => {
                let o = { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 };
                for (let j = 0; j < s - 6; ++j)
                    o["o" + s + "_" + j] = j;
                return o;
            });
        }
    }
    for (let i = 0; i < Math.ceil(loopCount / 2); ++i) {
        let o = makers[i % makers.length]();
        megaPutTrans(o, i);
        shouldBe(o.added, i, "megaPutTrans " + (i % makers.length));
    }

    // Megamorphic private field load (inline & OOL).
    class Base {
        #priv;
        constructor(v) { this.#priv = v; }
        static read(o) { return o.#priv; }
    }
    noInline(Base.read);

    let privInstances = [];
    for (let s = 0; s < 20; ++s) {
        let inst = new Base(s * 7);
        if (s & 1) {
            for (let j = 0; j < 10 + (s % 4); ++j)
                inst["x" + s + "_" + j] = j;
        } else {
            inst["y" + s] = s;
        }
        privInstances.push(inst);
    }
    for (let i = 0; i < loopCount; ++i) {
        let idx = i % privInstances.length;
        shouldBe(Base.read(privInstances[idx]), idx * 7, "megaPrivate " + idx);
    }
}
