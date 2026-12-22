// Flags: --aot-harden=proof-checks
const t = f => {
  try {
    console.log(String(f()));
  } catch (e) {
    console.log("threw", e.name);
  }
};

function run(o, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    try {
      s += o.m();
    } catch (e) {
      s += e.name;
    }
  }
  return s;
}
t(() => run(null, 3));

let held = { f: { g: 5 } };
class K {
  v = 1;
  m() {
    return held.f.g;
  }
}
t(() => run(new K(), JSON.parse("2")));
