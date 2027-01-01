// @bun

let argumentSink;
let attack = false;
const goodQ = { marker: 0x4141 };
const goodZ = { w: null, a: 17 };
const guard = new Proxy(function(){}, { apply() { return attack ? 0 : goodQ; } });
const valueFn = new Proxy(function(){}, { apply() { return goodZ; } });
const dv = new DataView(new ArrayBuffer(16));

function victim(z, q, take) {
    "use strict"; argumentSink = arguments;
    let out = z.w;
    for (let i = 0; i < 2; ++i) {
        out = z.w; if (i) return out;
        if (take) { q = guard(); dv.getInt8(q); } else q = goodQ;
        Reflect.ownKeys(q).length;
        if (take) { dv.getInt8(q); z = valueFn(); } else z = goodZ;
    }
    return out;
}
const invoke = new Proxy(victim, {});

Reflect.ownKeys(goodQ); Reflect.ownKeys(goodQ); Reflect.ownKeys(goodQ);
for (let i = 0; i < 128; ++i) invoke(goodZ, goodQ, false);
for (let i = 0; i < 128; ++i) invoke(goodZ, goodQ, true);
for (let i = 0; i < testLoopCount; ++i) invoke(goodZ, goodQ, false);

attack = true;

let threw = false;
try { invoke(goodZ, goodQ, true); }
catch (e) { threw = e instanceof TypeError; }

if (!threw)
    throw new Error("folded Reflect.ownKeys(0) did not throw TypeError (object-type check dropped)");
