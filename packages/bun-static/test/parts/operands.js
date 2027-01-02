// It names few members, so that the others are left to the engine.
const rules = [];
const edits = { replace: pattern => (rules.push(pattern), "heLo1000") };
const tidy = s => s.replace(/l+/g, "L").length;
const other = n => ("a,b," + n).split(",").length;
function find(s, from) {
  const pattern = /l+/y;
  pattern.lastIndex = from;
  return s.match(pattern)?.[0];
}
function member(key) {
  const pattern = /l+/g;
  return pattern.test(key) + "" + pattern[key];
}
function assign(n) {
  const f = () => n;
  try {
    if (!n) f.caller = 1;
  } catch {}
  return f();
}
setTimeout(() => {
  let sum = 0;
  for (let n = 0; n < 5000; n++) {
    sum += tidy(n === 1000 && process.env.UNSEEN ? edits : "hello" + n) + other(n);
    sum += find("hello" + n, 2).length + member("x").length + assign(n);
  }
  console.log(
    sum,
    rules.every(rule => String(rule) === "/l+/g"),
    find("llama"),
    member("hasInd" + "icesx".slice(0, sum ? 4 : 5)),
  );
});
