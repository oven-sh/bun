// A long text is sent before or after it has become a constant of machine code, which is then dropped
const { port1, port2 } = new MessageChannel();
let got = 0, sum = 0, turns = 0;
const keep = [];
port2.onmessage = e => void (got += e.data.charCodeAt(39999));

function round(k, isFirst) {
  const text = Array.from({ length: 40000 }, (_, i) => String.fromCharCode(97 + ((i + k) % 26))).join("");
  if (isFirst) port1.postMessage(text);
  const f = new Function("t", `return n => { let s = ${k}; for (let i = 0; i < n; i++) s += t.charCodeAt(i & 1023); return s; }`)(text);
  let s = 0;
  for (let i = 0; i < 200; i++) s += f(1000);
  if (!isFirst) port1.postMessage(text);
  return s;
}

function step() {
  sum += round(turns, turns % 2 === 0);
  for (let g = 0; g < 2; g++) {
    Bun.gc(true);
    for (let i = 0; i < 3e5; i++) keep[i & 1023] = { i };
  }
  if (++turns < 6) return void setTimeout(step, 1);
  port1.postMessage("z".repeat(40000));
  const last = port2.onmessage;
  port2.onmessage = e => (last(e), e.data[0] === "z" && e.data[1] === "z" && (console.log(sum, got), port1.close()));
}
step();
