// @bun
//@ requireOptions("--useConcurrentJIT=false")

const gB = createGlobalObject();

gB.eval(`
  var flag = 0, nestedProto = {}, outerProto = {};
  function G() {
    "use strict";
    if (flag) return nestedProto;
    flag = 1;
    ({}) instanceof this;
    flag = 0;
    return outerProto;
  }
  function makeC(h) {
    var c = () => {};
    Object.defineProperty(c, Symbol.hasInstance, { value: h });
    return c;
  }
  Object.defineProperty(Function.prototype, "prototype", { get: G, configurable: true });
`);

const C = gB.makeC(Function.prototype[Symbol.hasInstance]);
const C3 = gB.makeC(gB.Function.prototype[Symbol.hasInstance]);

function f(x, c) { return x instanceof c; }
function runOnce() { try { f({}, C); } catch (e) { return e; } return null; }

gB.nestedProto = 1;
const coldErr = runOnce();
gB.flag = 0;

gB.nestedProto = {};
for (let i = 0; i < testLoopCount; i++) gB.G.call(C3);
for (let i = 0; i < testLoopCount; i++) f({}, C);

gB.nestedProto = 1;
const hotErr = runOnce();
gB.flag = 0;

if (hotErr instanceof gB.TypeError && coldErr instanceof TypeError)
    throw new Error("FTL GlobalCSE merged realm-B OverridesHasInstance with realm-A's result "
        + "(cold threw realm-A TypeError, hot threw realm-B TypeError)");
