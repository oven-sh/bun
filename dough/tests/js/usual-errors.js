function M() {} M.prototype = new Error("p"); console.log(typeof new M().stack, Object.getOwnPropertyNames(M.prototype).join());
const e = new Error("m"), o = Object.create(e); console.log(typeof o.stack, typeof e.stack, Object.getOwnPropertyNames(e).join(), o.line, "stack" in o);
const e2 = new Error("m"); e2.stack; console.log(typeof Object.create(e2).stack);
let n = 0; Error.prepareStackTrace = () => (n++, "prepared"); const e3 = new Error("x"); console.log(n); const o3 = Object.create(e3); console.log(n, o3.stack, n);
const e4 = new Error("y"); const o4 = { __proto__: e4 }; console.log(n, e4.stack, o4.stack, n);
