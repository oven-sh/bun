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

const held = [3];
class K {
  v = 1;
  m() {
    return held[0];
  }
}
t(() => run(new K(), JSON.parse("2")));
