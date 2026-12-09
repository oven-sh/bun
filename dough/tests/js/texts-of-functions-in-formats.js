class K { static s = 2 }
function f(a) { return a+1 }
const u = require("util");
console.log(u.format("%s", K)); console.log(u.format("%s", f)); console.log(String(K)); console.log(u.format("%s", K)); console.log("%s", K); console.log([K].map(String)[0], `${f}`);
console.log(u.format("%s|%s", ()=>{return 1}, {m(){return 2}}.m), u.inspect({ f }), new Error(f).message);
