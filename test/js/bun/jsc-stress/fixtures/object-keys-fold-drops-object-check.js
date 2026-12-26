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
    let keys = 0;
    for (let i = 0; i < 2; ++i) {
        let out = z.w; if (i) return keys;
        if (take) { q = guard(); dv.getInt8(q); } else q = goodQ;
        keys = Object.keys(q).length;
        if (take) { dv.getInt8(q); z = valueFn(); } else z = goodZ;
    }
    return keys;
}
const invoke = new Proxy(victim, {});

Object.keys(goodQ); Object.keys(goodQ); Object.keys(goodQ);
for (let i = 0; i < 128; ++i) invoke(goodZ, goodQ, false);
for (let i = 0; i < 128; ++i) invoke(goodZ, goodQ, true);
for (let i = 0; i < testLoopCount; ++i) invoke(goodZ, goodQ, false);

attack = true;

const keys = invoke(goodZ, goodQ, true);
if (keys !== 0)
    throw new Error("folded Object.keys(0) returned " + keys + " keys instead of 0 (object-type check dropped)");
