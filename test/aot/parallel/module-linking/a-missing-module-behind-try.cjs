const say = (...v) =>
  console.log(
    ...v.map(x =>
      typeof x === "function"
        ? "fn:" + x.name
        : typeof x === "symbol"
          ? String(x)
          : typeof x === "object" && x !== null
            ? JSON.stringify(x)
            : String(x),
    ),
  );
const tryit = f => {
  try {
    return f();
  } catch (e) {
    return e.constructor.name;
  }
};
let a;
try {
  a = require("not-installed-anywhere");
} catch (e) {
  a = e.code || e.constructor.name;
}
let b;
try {
  b = require("./not-here.js");
} catch (e) {
  b = e.code || e.constructor.name;
}
(async () => {
  say(a, b, await import("also-not-installed").catch(e => e.code || e.constructor.name));
})();
