import self from "./what-the-transpiler-changes.mjs";
const t = f => { try { console.log(f()); } catch (e) { console.log(e.message); } };
function begun() { const it = compute(), a = 2 * 3, b = "n", c = -a, d = "x" + "y"; function compute() { return [() => a, () => b, () => c, () => d].map(f => { try { return f(); } catch { return "early"; } }); } return it; }
function ended() { const it = compute(); let v = 1; const a = 2; function compute() { return a; } return it + v; }
function seen() { const h = () => z, y = q(), z = 4; function q() { return h(); } return y; }
t(begun), t(ended), t(seen);
export default class { constructor() { this.where = new Error().stack.split("\n")[1].trim().split(" ").slice(0, 3).join(" "); } }
console.log(new self(), self, class extends self {}, { default: () => 1 }, self.name);
t(() => self());
{
  const first = "a", made = early(), second = first;
  function early() { return [first, second]; }
  console.log(made, second);
}
