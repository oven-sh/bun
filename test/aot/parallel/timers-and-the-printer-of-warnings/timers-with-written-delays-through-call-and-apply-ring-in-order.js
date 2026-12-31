// The timer is entered through call(): what the build holds for that is not bounded here. The order of the bells is.
const start = performance.now();
function ring(name, delay) { console.log(name, delay, performance.now() - start >= delay / 2); if (name === "last") clearTimeout(far); }
const far = setTimeout.call(undefined, ring, 600000, "set first, and never rings", 600000);
setTimeout(ring, 0, "early", 0);
setTimeout.apply(undefined, [ring, 30, "late", 30]);
setTimeout.call(undefined, ring, 80, "last", 80);
