// Results of calls that are unsigned 32-bit integers: by function, method, static method, closure, recursion, namesakes, getter and a function that escapes; taken as words, doubles, keys, elements, fields and strings.
declare const process: { readonly argv: readonly string[] };
const list: number[] = [1.5, 2, 3, 4],
  grown: number[] = [];
const words = new Uint32Array([1, 2, 3, 4294967295]),
  doubles = new Float64Array(1),
  held = { v: 0.5 },
  map = new Map<number, number>();
const seen: unknown[] = [];
let state = 1,
  line = "";
function say(v: unknown): void {
  line += (Object.is(v, -0) ? "-0" : String(v)) + " ";
}
function wide(a: number, b: number): number {
  return (a + b) >>> 0;
}
function f_shift(a: number, b: number): number {
  return a >>> 0;
}
function t_f_shift(a: number, b: number): void {
  let t = 0;
  t ^= f_shift(a, b);
  say(t);
  t = f_shift(a, b) + 0.5;
  say(t);
  say(f_shift(a, b) % 7);
  say(f_shift(a, b) % 4000000007);
  say(list[f_shift(a, b) & 3]);
  say(list[f_shift(a, b)]);
  say(f_shift(a, b) < b);
  say(f_shift(a, b) === a);
  say(f_shift(a, b) === f_shift(b, a));
  say("" + f_shift(a, b));
  say(1 / -f_shift(a, b));
  held.v = f_shift(a, b);
  say(held.v);
  list[b & 3] = f_shift(a, b);
  say(list[b & 3]);
  grown.push(f_shift(a, b));
  say(grown.pop());
  words[b & 3] = f_shift(a, b);
  say(words[b & 3]);
  doubles[0] = f_shift(a, b);
  say(doubles[0]);
  say(f_shift(a, b) * 2 ** -32);
  say((f_shift(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? f_shift(a, b) : 0.5);
  say(b & 2 ? f_shift(a, b) : 3);
  let x = f_shift(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ f_shift(a, b)) >>> 0;
  say(x);
  say(Math.max(f_shift(a, b), 3));
  map.set(f_shift(a, b), b);
  say(map.get(f_shift(a, b)));
  say(JSON.stringify([f_shift(a, b), 1]));
  say(f_shift(a, b) ? 1 : 2);
}
class M_shift {
  m(a: number, b: number): number {
    return a >>> 0;
  }
}
const o_shift = new M_shift();
function t_m_shift(a: number, b: number): void {
  let t = 0;
  t ^= o_shift.m(a, b);
  say(t);
  t = o_shift.m(a, b) + 0.5;
  say(t);
  say(o_shift.m(a, b) % 7);
  say(o_shift.m(a, b) % 4000000007);
  say(list[o_shift.m(a, b) & 3]);
  say(list[o_shift.m(a, b)]);
  say(o_shift.m(a, b) < b);
  say(o_shift.m(a, b) === a);
  say(o_shift.m(a, b) === o_shift.m(b, a));
  say("" + o_shift.m(a, b));
  say(1 / -o_shift.m(a, b));
  held.v = o_shift.m(a, b);
  say(held.v);
  list[b & 3] = o_shift.m(a, b);
  say(list[b & 3]);
  grown.push(o_shift.m(a, b));
  say(grown.pop());
  words[b & 3] = o_shift.m(a, b);
  say(words[b & 3]);
  doubles[0] = o_shift.m(a, b);
  say(doubles[0]);
  say(o_shift.m(a, b) * 2 ** -32);
  say((o_shift.m(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? o_shift.m(a, b) : 0.5);
  say(b & 2 ? o_shift.m(a, b) : 3);
  let x = o_shift.m(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ o_shift.m(a, b)) >>> 0;
  say(x);
  say(Math.max(o_shift.m(a, b), 3));
  map.set(o_shift.m(a, b), b);
  say(map.get(o_shift.m(a, b)));
  say(JSON.stringify([o_shift.m(a, b), 1]));
  say(o_shift.m(a, b) ? 1 : 2);
}
class S_shift {
  static m(a: number, b: number): number {
    return a >>> 0;
  }
}
function t_s_shift(a: number, b: number): void {
  let t = 0;
  t ^= S_shift.m(a, b);
  say(t);
  t = S_shift.m(a, b) + 0.5;
  say(t);
  say(S_shift.m(a, b) % 7);
  say(S_shift.m(a, b) % 4000000007);
  say(list[S_shift.m(a, b) & 3]);
  say(list[S_shift.m(a, b)]);
  say(S_shift.m(a, b) < b);
  say(S_shift.m(a, b) === a);
  say(S_shift.m(a, b) === S_shift.m(b, a));
  say("" + S_shift.m(a, b));
  say(1 / -S_shift.m(a, b));
  held.v = S_shift.m(a, b);
  say(held.v);
  list[b & 3] = S_shift.m(a, b);
  say(list[b & 3]);
  grown.push(S_shift.m(a, b));
  say(grown.pop());
  words[b & 3] = S_shift.m(a, b);
  say(words[b & 3]);
  doubles[0] = S_shift.m(a, b);
  say(doubles[0]);
  say(S_shift.m(a, b) * 2 ** -32);
  say((S_shift.m(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? S_shift.m(a, b) : 0.5);
  say(b & 2 ? S_shift.m(a, b) : 3);
  let x = S_shift.m(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ S_shift.m(a, b)) >>> 0;
  say(x);
  say(Math.max(S_shift.m(a, b), 3));
  map.set(S_shift.m(a, b), b);
  say(map.get(S_shift.m(a, b)));
  say(JSON.stringify([S_shift.m(a, b), 1]));
  say(S_shift.m(a, b) ? 1 : 2);
}
function make_shift(salt: number) {
  return (a: number, b: number): number => {
    a = a + salt - salt;
    return a >>> 0;
  };
}
const c_shift = make_shift(1);
function t_c_shift(a: number, b: number): void {
  let t = 0;
  t ^= c_shift(a, b);
  say(t);
  t = c_shift(a, b) + 0.5;
  say(t);
  say(c_shift(a, b) % 7);
  say(c_shift(a, b) % 4000000007);
  say(list[c_shift(a, b) & 3]);
  say(list[c_shift(a, b)]);
  say(c_shift(a, b) < b);
  say(c_shift(a, b) === a);
  say(c_shift(a, b) === c_shift(b, a));
  say("" + c_shift(a, b));
  say(1 / -c_shift(a, b));
  held.v = c_shift(a, b);
  say(held.v);
  list[b & 3] = c_shift(a, b);
  say(list[b & 3]);
  grown.push(c_shift(a, b));
  say(grown.pop());
  words[b & 3] = c_shift(a, b);
  say(words[b & 3]);
  doubles[0] = c_shift(a, b);
  say(doubles[0]);
  say(c_shift(a, b) * 2 ** -32);
  say((c_shift(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? c_shift(a, b) : 0.5);
  say(b & 2 ? c_shift(a, b) : 3);
  let x = c_shift(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ c_shift(a, b)) >>> 0;
  say(x);
  say(Math.max(c_shift(a, b), 3));
  map.set(c_shift(a, b), b);
  say(map.get(c_shift(a, b)));
  say(JSON.stringify([c_shift(a, b), 1]));
  say(c_shift(a, b) ? 1 : 2);
}
function r_shift(a: number, b: number, d = 2): number {
  if (d > 0) return r_shift(a, b, d - 1);
  return a >>> 0;
}
function t_r_shift(a: number, b: number): void {
  let t = 0;
  t ^= r_shift(a, b);
  say(t);
  t = r_shift(a, b) + 0.5;
  say(t);
  say(r_shift(a, b) % 7);
  say(r_shift(a, b) % 4000000007);
  say(list[r_shift(a, b) & 3]);
  say(list[r_shift(a, b)]);
  say(r_shift(a, b) < b);
  say(r_shift(a, b) === a);
  say(r_shift(a, b) === r_shift(b, a));
  say("" + r_shift(a, b));
  say(1 / -r_shift(a, b));
  held.v = r_shift(a, b);
  say(held.v);
  list[b & 3] = r_shift(a, b);
  say(list[b & 3]);
  grown.push(r_shift(a, b));
  say(grown.pop());
  words[b & 3] = r_shift(a, b);
  say(words[b & 3]);
  doubles[0] = r_shift(a, b);
  say(doubles[0]);
  say(r_shift(a, b) * 2 ** -32);
  say((r_shift(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? r_shift(a, b) : 0.5);
  say(b & 2 ? r_shift(a, b) : 3);
  let x = r_shift(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ r_shift(a, b)) >>> 0;
  say(x);
  say(Math.max(r_shift(a, b), 3));
  map.set(r_shift(a, b), b);
  say(map.get(r_shift(a, b)));
  say(JSON.stringify([r_shift(a, b), 1]));
  say(r_shift(a, b) ? 1 : 2);
}
class N_shift {
  m(a: number, b: number): number {
    return a >>> 0;
  }
}
class O_shift extends N_shift {
  m(a: number, b: number): number {
    return a * 0.5 + b;
  }
}
const both_shift: N_shift[] = [new N_shift(), new O_shift()];
function t_n_shift(a: number, b: number): void {
  let t = 0;
  t ^= both_shift[b & 1]!.m(a, b);
  say(t);
  t = both_shift[b & 1]!.m(a, b) + 0.5;
  say(t);
  say(both_shift[b & 1]!.m(a, b) % 7);
  say(both_shift[b & 1]!.m(a, b) % 4000000007);
  say(list[both_shift[b & 1]!.m(a, b) & 3]);
  say(list[both_shift[b & 1]!.m(a, b)]);
  say(both_shift[b & 1]!.m(a, b) < b);
  say(both_shift[b & 1]!.m(a, b) === a);
  say(both_shift[b & 1]!.m(a, b) === both_shift[b & 1]!.m(b, a));
  say("" + both_shift[b & 1]!.m(a, b));
  say(1 / -both_shift[b & 1]!.m(a, b));
  held.v = both_shift[b & 1]!.m(a, b);
  say(held.v);
  list[b & 3] = both_shift[b & 1]!.m(a, b);
  say(list[b & 3]);
  grown.push(both_shift[b & 1]!.m(a, b));
  say(grown.pop());
  words[b & 3] = both_shift[b & 1]!.m(a, b);
  say(words[b & 3]);
  doubles[0] = both_shift[b & 1]!.m(a, b);
  say(doubles[0]);
  say(both_shift[b & 1]!.m(a, b) * 2 ** -32);
  say((both_shift[b & 1]!.m(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? both_shift[b & 1]!.m(a, b) : 0.5);
  say(b & 2 ? both_shift[b & 1]!.m(a, b) : 3);
  let x = both_shift[b & 1]!.m(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ both_shift[b & 1]!.m(a, b)) >>> 0;
  say(x);
  say(Math.max(both_shift[b & 1]!.m(a, b), 3));
  map.set(both_shift[b & 1]!.m(a, b), b);
  say(map.get(both_shift[b & 1]!.m(a, b)));
  say(JSON.stringify([both_shift[b & 1]!.m(a, b), 1]));
  say(both_shift[b & 1]!.m(a, b) ? 1 : 2);
}
class K_shift {
  m(a: number, b: number): number {
    return a >>> 0;
  }
}
class L_shift extends K_shift {
  m(a: number, b: number): number {
    return (a * 3) >>> 0;
  }
}
const alike_shift: K_shift[] = [new K_shift(), new L_shift()];
function t_k_shift(a: number, b: number): void {
  let t = 0;
  t ^= alike_shift[b & 1]!.m(a, b);
  say(t);
  t = alike_shift[b & 1]!.m(a, b) + 0.5;
  say(t);
  say(alike_shift[b & 1]!.m(a, b) % 7);
  say(alike_shift[b & 1]!.m(a, b) % 4000000007);
  say(list[alike_shift[b & 1]!.m(a, b) & 3]);
  say(list[alike_shift[b & 1]!.m(a, b)]);
  say(alike_shift[b & 1]!.m(a, b) < b);
  say(alike_shift[b & 1]!.m(a, b) === a);
  say(alike_shift[b & 1]!.m(a, b) === alike_shift[b & 1]!.m(b, a));
  say("" + alike_shift[b & 1]!.m(a, b));
  say(1 / -alike_shift[b & 1]!.m(a, b));
  held.v = alike_shift[b & 1]!.m(a, b);
  say(held.v);
  list[b & 3] = alike_shift[b & 1]!.m(a, b);
  say(list[b & 3]);
  grown.push(alike_shift[b & 1]!.m(a, b));
  say(grown.pop());
  words[b & 3] = alike_shift[b & 1]!.m(a, b);
  say(words[b & 3]);
  doubles[0] = alike_shift[b & 1]!.m(a, b);
  say(doubles[0]);
  say(alike_shift[b & 1]!.m(a, b) * 2 ** -32);
  say((alike_shift[b & 1]!.m(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? alike_shift[b & 1]!.m(a, b) : 0.5);
  say(b & 2 ? alike_shift[b & 1]!.m(a, b) : 3);
  let x = alike_shift[b & 1]!.m(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ alike_shift[b & 1]!.m(a, b)) >>> 0;
  say(x);
  say(Math.max(alike_shift[b & 1]!.m(a, b), 3));
  map.set(alike_shift[b & 1]!.m(a, b), b);
  say(map.get(alike_shift[b & 1]!.m(a, b)));
  say(JSON.stringify([alike_shift[b & 1]!.m(a, b), 1]));
  say(alike_shift[b & 1]!.m(a, b) ? 1 : 2);
}
const g_shift = {
  a: 0,
  b: 0,
  get m(): number {
    const a = this.a,
      b = this.b;
    return a >>> 0;
  },
};
function ask_shift(a: number, b: number): number {
  g_shift.a = a;
  g_shift.b = b;
  return g_shift.m;
}
function t_g_shift(a: number, b: number): void {
  let t = 0;
  t ^= ask_shift(a, b);
  say(t);
  t = ask_shift(a, b) + 0.5;
  say(t);
  say(ask_shift(a, b) % 7);
  say(ask_shift(a, b) % 4000000007);
  say(list[ask_shift(a, b) & 3]);
  say(list[ask_shift(a, b)]);
  say(ask_shift(a, b) < b);
  say(ask_shift(a, b) === a);
  say(ask_shift(a, b) === ask_shift(b, a));
  say("" + ask_shift(a, b));
  say(1 / -ask_shift(a, b));
  held.v = ask_shift(a, b);
  say(held.v);
  list[b & 3] = ask_shift(a, b);
  say(list[b & 3]);
  grown.push(ask_shift(a, b));
  say(grown.pop());
  words[b & 3] = ask_shift(a, b);
  say(words[b & 3]);
  doubles[0] = ask_shift(a, b);
  say(doubles[0]);
  say(ask_shift(a, b) * 2 ** -32);
  say((ask_shift(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? ask_shift(a, b) : 0.5);
  say(b & 2 ? ask_shift(a, b) : 3);
  let x = ask_shift(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ ask_shift(a, b)) >>> 0;
  say(x);
  say(Math.max(ask_shift(a, b), 3));
  map.set(ask_shift(a, b), b);
  say(map.get(ask_shift(a, b)));
  say(JSON.stringify([ask_shift(a, b), 1]));
  say(ask_shift(a, b) ? 1 : 2);
}
function e_shift(a: number, b: number): number {
  return a >>> 0;
}
seen.push(e_shift);
function t_e_shift(a: number, b: number): void {
  let t = 0;
  t ^= e_shift(a, b);
  say(t);
  t = e_shift(a, b) + 0.5;
  say(t);
  say(e_shift(a, b) % 7);
  say(e_shift(a, b) % 4000000007);
  say(list[e_shift(a, b) & 3]);
  say(list[e_shift(a, b)]);
  say(e_shift(a, b) < b);
  say(e_shift(a, b) === a);
  say(e_shift(a, b) === e_shift(b, a));
  say("" + e_shift(a, b));
  say(1 / -e_shift(a, b));
  held.v = e_shift(a, b);
  say(held.v);
  list[b & 3] = e_shift(a, b);
  say(list[b & 3]);
  grown.push(e_shift(a, b));
  say(grown.pop());
  words[b & 3] = e_shift(a, b);
  say(words[b & 3]);
  doubles[0] = e_shift(a, b);
  say(doubles[0]);
  say(e_shift(a, b) * 2 ** -32);
  say((e_shift(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? e_shift(a, b) : 0.5);
  say(b & 2 ? e_shift(a, b) : 3);
  let x = e_shift(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ e_shift(a, b)) >>> 0;
  say(x);
  say(Math.max(e_shift(a, b), 3));
  map.set(e_shift(a, b), b);
  say(map.get(e_shift(a, b)));
  say(JSON.stringify([e_shift(a, b), 1]));
  say(e_shift(a, b) ? 1 : 2);
}
function f_state(a: number, b: number): number {
  state = (Math.imul(state, 1664525) + a + 1013904223) >>> 0;
  return state;
}
function t_f_state(a: number, b: number): void {
  let t = 0;
  t ^= f_state(a, b);
  say(t);
  t = f_state(a, b) + 0.5;
  say(t);
  say(f_state(a, b) % 7);
  say(f_state(a, b) % 4000000007);
  say(list[f_state(a, b) & 3]);
  say(list[f_state(a, b)]);
  say(f_state(a, b) < b);
  say(f_state(a, b) === a);
  say(f_state(a, b) === f_state(b, a));
  say("" + f_state(a, b));
  say(1 / -f_state(a, b));
  held.v = f_state(a, b);
  say(held.v);
  list[b & 3] = f_state(a, b);
  say(list[b & 3]);
  grown.push(f_state(a, b));
  say(grown.pop());
  words[b & 3] = f_state(a, b);
  say(words[b & 3]);
  doubles[0] = f_state(a, b);
  say(doubles[0]);
  say(f_state(a, b) * 2 ** -32);
  say((f_state(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? f_state(a, b) : 0.5);
  say(b & 2 ? f_state(a, b) : 3);
  let x = f_state(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ f_state(a, b)) >>> 0;
  say(x);
  say(Math.max(f_state(a, b), 3));
  map.set(f_state(a, b), b);
  say(map.get(f_state(a, b)));
  say(JSON.stringify([f_state(a, b), 1]));
  say(f_state(a, b) ? 1 : 2);
}
class M_state {
  m(a: number, b: number): number {
    state = (Math.imul(state, 1664525) + a + 1013904223) >>> 0;
    return state;
  }
}
const o_state = new M_state();
function t_m_state(a: number, b: number): void {
  let t = 0;
  t ^= o_state.m(a, b);
  say(t);
  t = o_state.m(a, b) + 0.5;
  say(t);
  say(o_state.m(a, b) % 7);
  say(o_state.m(a, b) % 4000000007);
  say(list[o_state.m(a, b) & 3]);
  say(list[o_state.m(a, b)]);
  say(o_state.m(a, b) < b);
  say(o_state.m(a, b) === a);
  say(o_state.m(a, b) === o_state.m(b, a));
  say("" + o_state.m(a, b));
  say(1 / -o_state.m(a, b));
  held.v = o_state.m(a, b);
  say(held.v);
  list[b & 3] = o_state.m(a, b);
  say(list[b & 3]);
  grown.push(o_state.m(a, b));
  say(grown.pop());
  words[b & 3] = o_state.m(a, b);
  say(words[b & 3]);
  doubles[0] = o_state.m(a, b);
  say(doubles[0]);
  say(o_state.m(a, b) * 2 ** -32);
  say((o_state.m(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? o_state.m(a, b) : 0.5);
  say(b & 2 ? o_state.m(a, b) : 3);
  let x = o_state.m(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ o_state.m(a, b)) >>> 0;
  say(x);
  say(Math.max(o_state.m(a, b), 3));
  map.set(o_state.m(a, b), b);
  say(map.get(o_state.m(a, b)));
  say(JSON.stringify([o_state.m(a, b), 1]));
  say(o_state.m(a, b) ? 1 : 2);
}
class S_state {
  static m(a: number, b: number): number {
    state = (Math.imul(state, 1664525) + a + 1013904223) >>> 0;
    return state;
  }
}
function t_s_state(a: number, b: number): void {
  let t = 0;
  t ^= S_state.m(a, b);
  say(t);
  t = S_state.m(a, b) + 0.5;
  say(t);
  say(S_state.m(a, b) % 7);
  say(S_state.m(a, b) % 4000000007);
  say(list[S_state.m(a, b) & 3]);
  say(list[S_state.m(a, b)]);
  say(S_state.m(a, b) < b);
  say(S_state.m(a, b) === a);
  say(S_state.m(a, b) === S_state.m(b, a));
  say("" + S_state.m(a, b));
  say(1 / -S_state.m(a, b));
  held.v = S_state.m(a, b);
  say(held.v);
  list[b & 3] = S_state.m(a, b);
  say(list[b & 3]);
  grown.push(S_state.m(a, b));
  say(grown.pop());
  words[b & 3] = S_state.m(a, b);
  say(words[b & 3]);
  doubles[0] = S_state.m(a, b);
  say(doubles[0]);
  say(S_state.m(a, b) * 2 ** -32);
  say((S_state.m(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? S_state.m(a, b) : 0.5);
  say(b & 2 ? S_state.m(a, b) : 3);
  let x = S_state.m(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ S_state.m(a, b)) >>> 0;
  say(x);
  say(Math.max(S_state.m(a, b), 3));
  map.set(S_state.m(a, b), b);
  say(map.get(S_state.m(a, b)));
  say(JSON.stringify([S_state.m(a, b), 1]));
  say(S_state.m(a, b) ? 1 : 2);
}
function make_state(salt: number) {
  return (a: number, b: number): number => {
    a = a + salt - salt;
    state = (Math.imul(state, 1664525) + a + 1013904223) >>> 0;
    return state;
  };
}
const c_state = make_state(1);
function t_c_state(a: number, b: number): void {
  let t = 0;
  t ^= c_state(a, b);
  say(t);
  t = c_state(a, b) + 0.5;
  say(t);
  say(c_state(a, b) % 7);
  say(c_state(a, b) % 4000000007);
  say(list[c_state(a, b) & 3]);
  say(list[c_state(a, b)]);
  say(c_state(a, b) < b);
  say(c_state(a, b) === a);
  say(c_state(a, b) === c_state(b, a));
  say("" + c_state(a, b));
  say(1 / -c_state(a, b));
  held.v = c_state(a, b);
  say(held.v);
  list[b & 3] = c_state(a, b);
  say(list[b & 3]);
  grown.push(c_state(a, b));
  say(grown.pop());
  words[b & 3] = c_state(a, b);
  say(words[b & 3]);
  doubles[0] = c_state(a, b);
  say(doubles[0]);
  say(c_state(a, b) * 2 ** -32);
  say((c_state(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? c_state(a, b) : 0.5);
  say(b & 2 ? c_state(a, b) : 3);
  let x = c_state(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ c_state(a, b)) >>> 0;
  say(x);
  say(Math.max(c_state(a, b), 3));
  map.set(c_state(a, b), b);
  say(map.get(c_state(a, b)));
  say(JSON.stringify([c_state(a, b), 1]));
  say(c_state(a, b) ? 1 : 2);
}
function r_state(a: number, b: number, d = 2): number {
  if (d > 0) return r_state(a, b, d - 1);
  state = (Math.imul(state, 1664525) + a + 1013904223) >>> 0;
  return state;
}
function t_r_state(a: number, b: number): void {
  let t = 0;
  t ^= r_state(a, b);
  say(t);
  t = r_state(a, b) + 0.5;
  say(t);
  say(r_state(a, b) % 7);
  say(r_state(a, b) % 4000000007);
  say(list[r_state(a, b) & 3]);
  say(list[r_state(a, b)]);
  say(r_state(a, b) < b);
  say(r_state(a, b) === a);
  say(r_state(a, b) === r_state(b, a));
  say("" + r_state(a, b));
  say(1 / -r_state(a, b));
  held.v = r_state(a, b);
  say(held.v);
  list[b & 3] = r_state(a, b);
  say(list[b & 3]);
  grown.push(r_state(a, b));
  say(grown.pop());
  words[b & 3] = r_state(a, b);
  say(words[b & 3]);
  doubles[0] = r_state(a, b);
  say(doubles[0]);
  say(r_state(a, b) * 2 ** -32);
  say((r_state(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? r_state(a, b) : 0.5);
  say(b & 2 ? r_state(a, b) : 3);
  let x = r_state(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ r_state(a, b)) >>> 0;
  say(x);
  say(Math.max(r_state(a, b), 3));
  map.set(r_state(a, b), b);
  say(map.get(r_state(a, b)));
  say(JSON.stringify([r_state(a, b), 1]));
  say(r_state(a, b) ? 1 : 2);
}
class N_state {
  m(a: number, b: number): number {
    state = (Math.imul(state, 1664525) + a + 1013904223) >>> 0;
    return state;
  }
}
class O_state extends N_state {
  m(a: number, b: number): number {
    return a * 0.5 + b;
  }
}
const both_state: N_state[] = [new N_state(), new O_state()];
function t_n_state(a: number, b: number): void {
  let t = 0;
  t ^= both_state[b & 1]!.m(a, b);
  say(t);
  t = both_state[b & 1]!.m(a, b) + 0.5;
  say(t);
  say(both_state[b & 1]!.m(a, b) % 7);
  say(both_state[b & 1]!.m(a, b) % 4000000007);
  say(list[both_state[b & 1]!.m(a, b) & 3]);
  say(list[both_state[b & 1]!.m(a, b)]);
  say(both_state[b & 1]!.m(a, b) < b);
  say(both_state[b & 1]!.m(a, b) === a);
  say(both_state[b & 1]!.m(a, b) === both_state[b & 1]!.m(b, a));
  say("" + both_state[b & 1]!.m(a, b));
  say(1 / -both_state[b & 1]!.m(a, b));
  held.v = both_state[b & 1]!.m(a, b);
  say(held.v);
  list[b & 3] = both_state[b & 1]!.m(a, b);
  say(list[b & 3]);
  grown.push(both_state[b & 1]!.m(a, b));
  say(grown.pop());
  words[b & 3] = both_state[b & 1]!.m(a, b);
  say(words[b & 3]);
  doubles[0] = both_state[b & 1]!.m(a, b);
  say(doubles[0]);
  say(both_state[b & 1]!.m(a, b) * 2 ** -32);
  say((both_state[b & 1]!.m(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? both_state[b & 1]!.m(a, b) : 0.5);
  say(b & 2 ? both_state[b & 1]!.m(a, b) : 3);
  let x = both_state[b & 1]!.m(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ both_state[b & 1]!.m(a, b)) >>> 0;
  say(x);
  say(Math.max(both_state[b & 1]!.m(a, b), 3));
  map.set(both_state[b & 1]!.m(a, b), b);
  say(map.get(both_state[b & 1]!.m(a, b)));
  say(JSON.stringify([both_state[b & 1]!.m(a, b), 1]));
  say(both_state[b & 1]!.m(a, b) ? 1 : 2);
}
class K_state {
  m(a: number, b: number): number {
    state = (Math.imul(state, 1664525) + a + 1013904223) >>> 0;
    return state;
  }
}
class L_state extends K_state {
  m(a: number, b: number): number {
    return (a * 3) >>> 0;
  }
}
const alike_state: K_state[] = [new K_state(), new L_state()];
function t_k_state(a: number, b: number): void {
  let t = 0;
  t ^= alike_state[b & 1]!.m(a, b);
  say(t);
  t = alike_state[b & 1]!.m(a, b) + 0.5;
  say(t);
  say(alike_state[b & 1]!.m(a, b) % 7);
  say(alike_state[b & 1]!.m(a, b) % 4000000007);
  say(list[alike_state[b & 1]!.m(a, b) & 3]);
  say(list[alike_state[b & 1]!.m(a, b)]);
  say(alike_state[b & 1]!.m(a, b) < b);
  say(alike_state[b & 1]!.m(a, b) === a);
  say(alike_state[b & 1]!.m(a, b) === alike_state[b & 1]!.m(b, a));
  say("" + alike_state[b & 1]!.m(a, b));
  say(1 / -alike_state[b & 1]!.m(a, b));
  held.v = alike_state[b & 1]!.m(a, b);
  say(held.v);
  list[b & 3] = alike_state[b & 1]!.m(a, b);
  say(list[b & 3]);
  grown.push(alike_state[b & 1]!.m(a, b));
  say(grown.pop());
  words[b & 3] = alike_state[b & 1]!.m(a, b);
  say(words[b & 3]);
  doubles[0] = alike_state[b & 1]!.m(a, b);
  say(doubles[0]);
  say(alike_state[b & 1]!.m(a, b) * 2 ** -32);
  say((alike_state[b & 1]!.m(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? alike_state[b & 1]!.m(a, b) : 0.5);
  say(b & 2 ? alike_state[b & 1]!.m(a, b) : 3);
  let x = alike_state[b & 1]!.m(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ alike_state[b & 1]!.m(a, b)) >>> 0;
  say(x);
  say(Math.max(alike_state[b & 1]!.m(a, b), 3));
  map.set(alike_state[b & 1]!.m(a, b), b);
  say(map.get(alike_state[b & 1]!.m(a, b)));
  say(JSON.stringify([alike_state[b & 1]!.m(a, b), 1]));
  say(alike_state[b & 1]!.m(a, b) ? 1 : 2);
}
const g_state = {
  a: 0,
  b: 0,
  get m(): number {
    const a = this.a,
      b = this.b;
    state = (Math.imul(state, 1664525) + a + 1013904223) >>> 0;
    return state;
  },
};
function ask_state(a: number, b: number): number {
  g_state.a = a;
  g_state.b = b;
  return g_state.m;
}
function t_g_state(a: number, b: number): void {
  let t = 0;
  t ^= ask_state(a, b);
  say(t);
  t = ask_state(a, b) + 0.5;
  say(t);
  say(ask_state(a, b) % 7);
  say(ask_state(a, b) % 4000000007);
  say(list[ask_state(a, b) & 3]);
  say(list[ask_state(a, b)]);
  say(ask_state(a, b) < b);
  say(ask_state(a, b) === a);
  say(ask_state(a, b) === ask_state(b, a));
  say("" + ask_state(a, b));
  say(1 / -ask_state(a, b));
  held.v = ask_state(a, b);
  say(held.v);
  list[b & 3] = ask_state(a, b);
  say(list[b & 3]);
  grown.push(ask_state(a, b));
  say(grown.pop());
  words[b & 3] = ask_state(a, b);
  say(words[b & 3]);
  doubles[0] = ask_state(a, b);
  say(doubles[0]);
  say(ask_state(a, b) * 2 ** -32);
  say((ask_state(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? ask_state(a, b) : 0.5);
  say(b & 2 ? ask_state(a, b) : 3);
  let x = ask_state(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ ask_state(a, b)) >>> 0;
  say(x);
  say(Math.max(ask_state(a, b), 3));
  map.set(ask_state(a, b), b);
  say(map.get(ask_state(a, b)));
  say(JSON.stringify([ask_state(a, b), 1]));
  say(ask_state(a, b) ? 1 : 2);
}
function e_state(a: number, b: number): number {
  state = (Math.imul(state, 1664525) + a + 1013904223) >>> 0;
  return state;
}
seen.push(e_state);
function t_e_state(a: number, b: number): void {
  let t = 0;
  t ^= e_state(a, b);
  say(t);
  t = e_state(a, b) + 0.5;
  say(t);
  say(e_state(a, b) % 7);
  say(e_state(a, b) % 4000000007);
  say(list[e_state(a, b) & 3]);
  say(list[e_state(a, b)]);
  say(e_state(a, b) < b);
  say(e_state(a, b) === a);
  say(e_state(a, b) === e_state(b, a));
  say("" + e_state(a, b));
  say(1 / -e_state(a, b));
  held.v = e_state(a, b);
  say(held.v);
  list[b & 3] = e_state(a, b);
  say(list[b & 3]);
  grown.push(e_state(a, b));
  say(grown.pop());
  words[b & 3] = e_state(a, b);
  say(words[b & 3]);
  doubles[0] = e_state(a, b);
  say(doubles[0]);
  say(e_state(a, b) * 2 ** -32);
  say((e_state(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? e_state(a, b) : 0.5);
  say(b & 2 ? e_state(a, b) : 3);
  let x = e_state(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ e_state(a, b)) >>> 0;
  say(x);
  say(Math.max(e_state(a, b), 3));
  map.set(e_state(a, b), b);
  say(map.get(e_state(a, b)));
  say(JSON.stringify([e_state(a, b), 1]));
  say(e_state(a, b) ? 1 : 2);
}
function f_early(a: number, b: number): number {
  if (b < -3) return 0.5;
  return a >>> 0;
}
function t_f_early(a: number, b: number): void {
  let t = 0;
  t ^= f_early(a, b);
  say(t);
  t = f_early(a, b) + 0.5;
  say(t);
  say(f_early(a, b) % 7);
  say(f_early(a, b) % 4000000007);
  say(list[f_early(a, b) & 3]);
  say(list[f_early(a, b)]);
  say(f_early(a, b) < b);
  say(f_early(a, b) === a);
  say(f_early(a, b) === f_early(b, a));
  say("" + f_early(a, b));
  say(1 / -f_early(a, b));
  held.v = f_early(a, b);
  say(held.v);
  list[b & 3] = f_early(a, b);
  say(list[b & 3]);
  grown.push(f_early(a, b));
  say(grown.pop());
  words[b & 3] = f_early(a, b);
  say(words[b & 3]);
  doubles[0] = f_early(a, b);
  say(doubles[0]);
  say(f_early(a, b) * 2 ** -32);
  say((f_early(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? f_early(a, b) : 0.5);
  say(b & 2 ? f_early(a, b) : 3);
  let x = f_early(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ f_early(a, b)) >>> 0;
  say(x);
  say(Math.max(f_early(a, b), 3));
  map.set(f_early(a, b), b);
  say(map.get(f_early(a, b)));
  say(JSON.stringify([f_early(a, b), 1]));
  say(f_early(a, b) ? 1 : 2);
}
class M_early {
  m(a: number, b: number): number {
    if (b < -3) return 0.5;
    return a >>> 0;
  }
}
const o_early = new M_early();
function t_m_early(a: number, b: number): void {
  let t = 0;
  t ^= o_early.m(a, b);
  say(t);
  t = o_early.m(a, b) + 0.5;
  say(t);
  say(o_early.m(a, b) % 7);
  say(o_early.m(a, b) % 4000000007);
  say(list[o_early.m(a, b) & 3]);
  say(list[o_early.m(a, b)]);
  say(o_early.m(a, b) < b);
  say(o_early.m(a, b) === a);
  say(o_early.m(a, b) === o_early.m(b, a));
  say("" + o_early.m(a, b));
  say(1 / -o_early.m(a, b));
  held.v = o_early.m(a, b);
  say(held.v);
  list[b & 3] = o_early.m(a, b);
  say(list[b & 3]);
  grown.push(o_early.m(a, b));
  say(grown.pop());
  words[b & 3] = o_early.m(a, b);
  say(words[b & 3]);
  doubles[0] = o_early.m(a, b);
  say(doubles[0]);
  say(o_early.m(a, b) * 2 ** -32);
  say((o_early.m(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? o_early.m(a, b) : 0.5);
  say(b & 2 ? o_early.m(a, b) : 3);
  let x = o_early.m(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ o_early.m(a, b)) >>> 0;
  say(x);
  say(Math.max(o_early.m(a, b), 3));
  map.set(o_early.m(a, b), b);
  say(map.get(o_early.m(a, b)));
  say(JSON.stringify([o_early.m(a, b), 1]));
  say(o_early.m(a, b) ? 1 : 2);
}
class S_early {
  static m(a: number, b: number): number {
    if (b < -3) return 0.5;
    return a >>> 0;
  }
}
function t_s_early(a: number, b: number): void {
  let t = 0;
  t ^= S_early.m(a, b);
  say(t);
  t = S_early.m(a, b) + 0.5;
  say(t);
  say(S_early.m(a, b) % 7);
  say(S_early.m(a, b) % 4000000007);
  say(list[S_early.m(a, b) & 3]);
  say(list[S_early.m(a, b)]);
  say(S_early.m(a, b) < b);
  say(S_early.m(a, b) === a);
  say(S_early.m(a, b) === S_early.m(b, a));
  say("" + S_early.m(a, b));
  say(1 / -S_early.m(a, b));
  held.v = S_early.m(a, b);
  say(held.v);
  list[b & 3] = S_early.m(a, b);
  say(list[b & 3]);
  grown.push(S_early.m(a, b));
  say(grown.pop());
  words[b & 3] = S_early.m(a, b);
  say(words[b & 3]);
  doubles[0] = S_early.m(a, b);
  say(doubles[0]);
  say(S_early.m(a, b) * 2 ** -32);
  say((S_early.m(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? S_early.m(a, b) : 0.5);
  say(b & 2 ? S_early.m(a, b) : 3);
  let x = S_early.m(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ S_early.m(a, b)) >>> 0;
  say(x);
  say(Math.max(S_early.m(a, b), 3));
  map.set(S_early.m(a, b), b);
  say(map.get(S_early.m(a, b)));
  say(JSON.stringify([S_early.m(a, b), 1]));
  say(S_early.m(a, b) ? 1 : 2);
}
function make_early(salt: number) {
  return (a: number, b: number): number => {
    a = a + salt - salt;
    if (b < -3) return 0.5;
    return a >>> 0;
  };
}
const c_early = make_early(1);
function t_c_early(a: number, b: number): void {
  let t = 0;
  t ^= c_early(a, b);
  say(t);
  t = c_early(a, b) + 0.5;
  say(t);
  say(c_early(a, b) % 7);
  say(c_early(a, b) % 4000000007);
  say(list[c_early(a, b) & 3]);
  say(list[c_early(a, b)]);
  say(c_early(a, b) < b);
  say(c_early(a, b) === a);
  say(c_early(a, b) === c_early(b, a));
  say("" + c_early(a, b));
  say(1 / -c_early(a, b));
  held.v = c_early(a, b);
  say(held.v);
  list[b & 3] = c_early(a, b);
  say(list[b & 3]);
  grown.push(c_early(a, b));
  say(grown.pop());
  words[b & 3] = c_early(a, b);
  say(words[b & 3]);
  doubles[0] = c_early(a, b);
  say(doubles[0]);
  say(c_early(a, b) * 2 ** -32);
  say((c_early(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? c_early(a, b) : 0.5);
  say(b & 2 ? c_early(a, b) : 3);
  let x = c_early(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ c_early(a, b)) >>> 0;
  say(x);
  say(Math.max(c_early(a, b), 3));
  map.set(c_early(a, b), b);
  say(map.get(c_early(a, b)));
  say(JSON.stringify([c_early(a, b), 1]));
  say(c_early(a, b) ? 1 : 2);
}
function r_early(a: number, b: number, d = 2): number {
  if (d > 0) return r_early(a, b, d - 1);
  if (b < -3) return 0.5;
  return a >>> 0;
}
function t_r_early(a: number, b: number): void {
  let t = 0;
  t ^= r_early(a, b);
  say(t);
  t = r_early(a, b) + 0.5;
  say(t);
  say(r_early(a, b) % 7);
  say(r_early(a, b) % 4000000007);
  say(list[r_early(a, b) & 3]);
  say(list[r_early(a, b)]);
  say(r_early(a, b) < b);
  say(r_early(a, b) === a);
  say(r_early(a, b) === r_early(b, a));
  say("" + r_early(a, b));
  say(1 / -r_early(a, b));
  held.v = r_early(a, b);
  say(held.v);
  list[b & 3] = r_early(a, b);
  say(list[b & 3]);
  grown.push(r_early(a, b));
  say(grown.pop());
  words[b & 3] = r_early(a, b);
  say(words[b & 3]);
  doubles[0] = r_early(a, b);
  say(doubles[0]);
  say(r_early(a, b) * 2 ** -32);
  say((r_early(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? r_early(a, b) : 0.5);
  say(b & 2 ? r_early(a, b) : 3);
  let x = r_early(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ r_early(a, b)) >>> 0;
  say(x);
  say(Math.max(r_early(a, b), 3));
  map.set(r_early(a, b), b);
  say(map.get(r_early(a, b)));
  say(JSON.stringify([r_early(a, b), 1]));
  say(r_early(a, b) ? 1 : 2);
}
class N_early {
  m(a: number, b: number): number {
    if (b < -3) return 0.5;
    return a >>> 0;
  }
}
class O_early extends N_early {
  m(a: number, b: number): number {
    return a * 0.5 + b;
  }
}
const both_early: N_early[] = [new N_early(), new O_early()];
function t_n_early(a: number, b: number): void {
  let t = 0;
  t ^= both_early[b & 1]!.m(a, b);
  say(t);
  t = both_early[b & 1]!.m(a, b) + 0.5;
  say(t);
  say(both_early[b & 1]!.m(a, b) % 7);
  say(both_early[b & 1]!.m(a, b) % 4000000007);
  say(list[both_early[b & 1]!.m(a, b) & 3]);
  say(list[both_early[b & 1]!.m(a, b)]);
  say(both_early[b & 1]!.m(a, b) < b);
  say(both_early[b & 1]!.m(a, b) === a);
  say(both_early[b & 1]!.m(a, b) === both_early[b & 1]!.m(b, a));
  say("" + both_early[b & 1]!.m(a, b));
  say(1 / -both_early[b & 1]!.m(a, b));
  held.v = both_early[b & 1]!.m(a, b);
  say(held.v);
  list[b & 3] = both_early[b & 1]!.m(a, b);
  say(list[b & 3]);
  grown.push(both_early[b & 1]!.m(a, b));
  say(grown.pop());
  words[b & 3] = both_early[b & 1]!.m(a, b);
  say(words[b & 3]);
  doubles[0] = both_early[b & 1]!.m(a, b);
  say(doubles[0]);
  say(both_early[b & 1]!.m(a, b) * 2 ** -32);
  say((both_early[b & 1]!.m(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? both_early[b & 1]!.m(a, b) : 0.5);
  say(b & 2 ? both_early[b & 1]!.m(a, b) : 3);
  let x = both_early[b & 1]!.m(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ both_early[b & 1]!.m(a, b)) >>> 0;
  say(x);
  say(Math.max(both_early[b & 1]!.m(a, b), 3));
  map.set(both_early[b & 1]!.m(a, b), b);
  say(map.get(both_early[b & 1]!.m(a, b)));
  say(JSON.stringify([both_early[b & 1]!.m(a, b), 1]));
  say(both_early[b & 1]!.m(a, b) ? 1 : 2);
}
class K_early {
  m(a: number, b: number): number {
    if (b < -3) return 0.5;
    return a >>> 0;
  }
}
class L_early extends K_early {
  m(a: number, b: number): number {
    return (a * 3) >>> 0;
  }
}
const alike_early: K_early[] = [new K_early(), new L_early()];
function t_k_early(a: number, b: number): void {
  let t = 0;
  t ^= alike_early[b & 1]!.m(a, b);
  say(t);
  t = alike_early[b & 1]!.m(a, b) + 0.5;
  say(t);
  say(alike_early[b & 1]!.m(a, b) % 7);
  say(alike_early[b & 1]!.m(a, b) % 4000000007);
  say(list[alike_early[b & 1]!.m(a, b) & 3]);
  say(list[alike_early[b & 1]!.m(a, b)]);
  say(alike_early[b & 1]!.m(a, b) < b);
  say(alike_early[b & 1]!.m(a, b) === a);
  say(alike_early[b & 1]!.m(a, b) === alike_early[b & 1]!.m(b, a));
  say("" + alike_early[b & 1]!.m(a, b));
  say(1 / -alike_early[b & 1]!.m(a, b));
  held.v = alike_early[b & 1]!.m(a, b);
  say(held.v);
  list[b & 3] = alike_early[b & 1]!.m(a, b);
  say(list[b & 3]);
  grown.push(alike_early[b & 1]!.m(a, b));
  say(grown.pop());
  words[b & 3] = alike_early[b & 1]!.m(a, b);
  say(words[b & 3]);
  doubles[0] = alike_early[b & 1]!.m(a, b);
  say(doubles[0]);
  say(alike_early[b & 1]!.m(a, b) * 2 ** -32);
  say((alike_early[b & 1]!.m(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? alike_early[b & 1]!.m(a, b) : 0.5);
  say(b & 2 ? alike_early[b & 1]!.m(a, b) : 3);
  let x = alike_early[b & 1]!.m(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ alike_early[b & 1]!.m(a, b)) >>> 0;
  say(x);
  say(Math.max(alike_early[b & 1]!.m(a, b), 3));
  map.set(alike_early[b & 1]!.m(a, b), b);
  say(map.get(alike_early[b & 1]!.m(a, b)));
  say(JSON.stringify([alike_early[b & 1]!.m(a, b), 1]));
  say(alike_early[b & 1]!.m(a, b) ? 1 : 2);
}
const g_early = {
  a: 0,
  b: 0,
  get m(): number {
    const a = this.a,
      b = this.b;
    if (b < -3) return 0.5;
    return a >>> 0;
  },
};
function ask_early(a: number, b: number): number {
  g_early.a = a;
  g_early.b = b;
  return g_early.m;
}
function t_g_early(a: number, b: number): void {
  let t = 0;
  t ^= ask_early(a, b);
  say(t);
  t = ask_early(a, b) + 0.5;
  say(t);
  say(ask_early(a, b) % 7);
  say(ask_early(a, b) % 4000000007);
  say(list[ask_early(a, b) & 3]);
  say(list[ask_early(a, b)]);
  say(ask_early(a, b) < b);
  say(ask_early(a, b) === a);
  say(ask_early(a, b) === ask_early(b, a));
  say("" + ask_early(a, b));
  say(1 / -ask_early(a, b));
  held.v = ask_early(a, b);
  say(held.v);
  list[b & 3] = ask_early(a, b);
  say(list[b & 3]);
  grown.push(ask_early(a, b));
  say(grown.pop());
  words[b & 3] = ask_early(a, b);
  say(words[b & 3]);
  doubles[0] = ask_early(a, b);
  say(doubles[0]);
  say(ask_early(a, b) * 2 ** -32);
  say((ask_early(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? ask_early(a, b) : 0.5);
  say(b & 2 ? ask_early(a, b) : 3);
  let x = ask_early(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ ask_early(a, b)) >>> 0;
  say(x);
  say(Math.max(ask_early(a, b), 3));
  map.set(ask_early(a, b), b);
  say(map.get(ask_early(a, b)));
  say(JSON.stringify([ask_early(a, b), 1]));
  say(ask_early(a, b) ? 1 : 2);
}
function e_early(a: number, b: number): number {
  if (b < -3) return 0.5;
  return a >>> 0;
}
seen.push(e_early);
function t_e_early(a: number, b: number): void {
  let t = 0;
  t ^= e_early(a, b);
  say(t);
  t = e_early(a, b) + 0.5;
  say(t);
  say(e_early(a, b) % 7);
  say(e_early(a, b) % 4000000007);
  say(list[e_early(a, b) & 3]);
  say(list[e_early(a, b)]);
  say(e_early(a, b) < b);
  say(e_early(a, b) === a);
  say(e_early(a, b) === e_early(b, a));
  say("" + e_early(a, b));
  say(1 / -e_early(a, b));
  held.v = e_early(a, b);
  say(held.v);
  list[b & 3] = e_early(a, b);
  say(list[b & 3]);
  grown.push(e_early(a, b));
  say(grown.pop());
  words[b & 3] = e_early(a, b);
  say(words[b & 3]);
  doubles[0] = e_early(a, b);
  say(doubles[0]);
  say(e_early(a, b) * 2 ** -32);
  say((e_early(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? e_early(a, b) : 0.5);
  say(b & 2 ? e_early(a, b) : 3);
  let x = e_early(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ e_early(a, b)) >>> 0;
  say(x);
  say(Math.max(e_early(a, b), 3));
  map.set(e_early(a, b), b);
  say(map.get(e_early(a, b)));
  say(JSON.stringify([e_early(a, b), 1]));
  say(e_early(a, b) ? 1 : 2);
}
function f_negated(a: number, b: number): number {
  return -(a >>> 0);
}
function t_f_negated(a: number, b: number): void {
  let t = 0;
  t ^= f_negated(a, b);
  say(t);
  t = f_negated(a, b) + 0.5;
  say(t);
  say(f_negated(a, b) % 7);
  say(f_negated(a, b) % 4000000007);
  say(list[f_negated(a, b) & 3]);
  say(list[f_negated(a, b)]);
  say(f_negated(a, b) < b);
  say(f_negated(a, b) === a);
  say(f_negated(a, b) === f_negated(b, a));
  say("" + f_negated(a, b));
  say(1 / -f_negated(a, b));
  held.v = f_negated(a, b);
  say(held.v);
  list[b & 3] = f_negated(a, b);
  say(list[b & 3]);
  grown.push(f_negated(a, b));
  say(grown.pop());
  words[b & 3] = f_negated(a, b);
  say(words[b & 3]);
  doubles[0] = f_negated(a, b);
  say(doubles[0]);
  say(f_negated(a, b) * 2 ** -32);
  say((f_negated(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? f_negated(a, b) : 0.5);
  say(b & 2 ? f_negated(a, b) : 3);
  let x = f_negated(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ f_negated(a, b)) >>> 0;
  say(x);
  say(Math.max(f_negated(a, b), 3));
  map.set(f_negated(a, b), b);
  say(map.get(f_negated(a, b)));
  say(JSON.stringify([f_negated(a, b), 1]));
  say(f_negated(a, b) ? 1 : 2);
}
class M_negated {
  m(a: number, b: number): number {
    return -(a >>> 0);
  }
}
const o_negated = new M_negated();
function t_m_negated(a: number, b: number): void {
  let t = 0;
  t ^= o_negated.m(a, b);
  say(t);
  t = o_negated.m(a, b) + 0.5;
  say(t);
  say(o_negated.m(a, b) % 7);
  say(o_negated.m(a, b) % 4000000007);
  say(list[o_negated.m(a, b) & 3]);
  say(list[o_negated.m(a, b)]);
  say(o_negated.m(a, b) < b);
  say(o_negated.m(a, b) === a);
  say(o_negated.m(a, b) === o_negated.m(b, a));
  say("" + o_negated.m(a, b));
  say(1 / -o_negated.m(a, b));
  held.v = o_negated.m(a, b);
  say(held.v);
  list[b & 3] = o_negated.m(a, b);
  say(list[b & 3]);
  grown.push(o_negated.m(a, b));
  say(grown.pop());
  words[b & 3] = o_negated.m(a, b);
  say(words[b & 3]);
  doubles[0] = o_negated.m(a, b);
  say(doubles[0]);
  say(o_negated.m(a, b) * 2 ** -32);
  say((o_negated.m(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? o_negated.m(a, b) : 0.5);
  say(b & 2 ? o_negated.m(a, b) : 3);
  let x = o_negated.m(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ o_negated.m(a, b)) >>> 0;
  say(x);
  say(Math.max(o_negated.m(a, b), 3));
  map.set(o_negated.m(a, b), b);
  say(map.get(o_negated.m(a, b)));
  say(JSON.stringify([o_negated.m(a, b), 1]));
  say(o_negated.m(a, b) ? 1 : 2);
}
class S_negated {
  static m(a: number, b: number): number {
    return -(a >>> 0);
  }
}
function t_s_negated(a: number, b: number): void {
  let t = 0;
  t ^= S_negated.m(a, b);
  say(t);
  t = S_negated.m(a, b) + 0.5;
  say(t);
  say(S_negated.m(a, b) % 7);
  say(S_negated.m(a, b) % 4000000007);
  say(list[S_negated.m(a, b) & 3]);
  say(list[S_negated.m(a, b)]);
  say(S_negated.m(a, b) < b);
  say(S_negated.m(a, b) === a);
  say(S_negated.m(a, b) === S_negated.m(b, a));
  say("" + S_negated.m(a, b));
  say(1 / -S_negated.m(a, b));
  held.v = S_negated.m(a, b);
  say(held.v);
  list[b & 3] = S_negated.m(a, b);
  say(list[b & 3]);
  grown.push(S_negated.m(a, b));
  say(grown.pop());
  words[b & 3] = S_negated.m(a, b);
  say(words[b & 3]);
  doubles[0] = S_negated.m(a, b);
  say(doubles[0]);
  say(S_negated.m(a, b) * 2 ** -32);
  say((S_negated.m(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? S_negated.m(a, b) : 0.5);
  say(b & 2 ? S_negated.m(a, b) : 3);
  let x = S_negated.m(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ S_negated.m(a, b)) >>> 0;
  say(x);
  say(Math.max(S_negated.m(a, b), 3));
  map.set(S_negated.m(a, b), b);
  say(map.get(S_negated.m(a, b)));
  say(JSON.stringify([S_negated.m(a, b), 1]));
  say(S_negated.m(a, b) ? 1 : 2);
}
function make_negated(salt: number) {
  return (a: number, b: number): number => {
    a = a + salt - salt;
    return -(a >>> 0);
  };
}
const c_negated = make_negated(1);
function t_c_negated(a: number, b: number): void {
  let t = 0;
  t ^= c_negated(a, b);
  say(t);
  t = c_negated(a, b) + 0.5;
  say(t);
  say(c_negated(a, b) % 7);
  say(c_negated(a, b) % 4000000007);
  say(list[c_negated(a, b) & 3]);
  say(list[c_negated(a, b)]);
  say(c_negated(a, b) < b);
  say(c_negated(a, b) === a);
  say(c_negated(a, b) === c_negated(b, a));
  say("" + c_negated(a, b));
  say(1 / -c_negated(a, b));
  held.v = c_negated(a, b);
  say(held.v);
  list[b & 3] = c_negated(a, b);
  say(list[b & 3]);
  grown.push(c_negated(a, b));
  say(grown.pop());
  words[b & 3] = c_negated(a, b);
  say(words[b & 3]);
  doubles[0] = c_negated(a, b);
  say(doubles[0]);
  say(c_negated(a, b) * 2 ** -32);
  say((c_negated(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? c_negated(a, b) : 0.5);
  say(b & 2 ? c_negated(a, b) : 3);
  let x = c_negated(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ c_negated(a, b)) >>> 0;
  say(x);
  say(Math.max(c_negated(a, b), 3));
  map.set(c_negated(a, b), b);
  say(map.get(c_negated(a, b)));
  say(JSON.stringify([c_negated(a, b), 1]));
  say(c_negated(a, b) ? 1 : 2);
}
function r_negated(a: number, b: number, d = 2): number {
  if (d > 0) return r_negated(a, b, d - 1);
  return -(a >>> 0);
}
function t_r_negated(a: number, b: number): void {
  let t = 0;
  t ^= r_negated(a, b);
  say(t);
  t = r_negated(a, b) + 0.5;
  say(t);
  say(r_negated(a, b) % 7);
  say(r_negated(a, b) % 4000000007);
  say(list[r_negated(a, b) & 3]);
  say(list[r_negated(a, b)]);
  say(r_negated(a, b) < b);
  say(r_negated(a, b) === a);
  say(r_negated(a, b) === r_negated(b, a));
  say("" + r_negated(a, b));
  say(1 / -r_negated(a, b));
  held.v = r_negated(a, b);
  say(held.v);
  list[b & 3] = r_negated(a, b);
  say(list[b & 3]);
  grown.push(r_negated(a, b));
  say(grown.pop());
  words[b & 3] = r_negated(a, b);
  say(words[b & 3]);
  doubles[0] = r_negated(a, b);
  say(doubles[0]);
  say(r_negated(a, b) * 2 ** -32);
  say((r_negated(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? r_negated(a, b) : 0.5);
  say(b & 2 ? r_negated(a, b) : 3);
  let x = r_negated(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ r_negated(a, b)) >>> 0;
  say(x);
  say(Math.max(r_negated(a, b), 3));
  map.set(r_negated(a, b), b);
  say(map.get(r_negated(a, b)));
  say(JSON.stringify([r_negated(a, b), 1]));
  say(r_negated(a, b) ? 1 : 2);
}
class N_negated {
  m(a: number, b: number): number {
    return -(a >>> 0);
  }
}
class O_negated extends N_negated {
  m(a: number, b: number): number {
    return a * 0.5 + b;
  }
}
const both_negated: N_negated[] = [new N_negated(), new O_negated()];
function t_n_negated(a: number, b: number): void {
  let t = 0;
  t ^= both_negated[b & 1]!.m(a, b);
  say(t);
  t = both_negated[b & 1]!.m(a, b) + 0.5;
  say(t);
  say(both_negated[b & 1]!.m(a, b) % 7);
  say(both_negated[b & 1]!.m(a, b) % 4000000007);
  say(list[both_negated[b & 1]!.m(a, b) & 3]);
  say(list[both_negated[b & 1]!.m(a, b)]);
  say(both_negated[b & 1]!.m(a, b) < b);
  say(both_negated[b & 1]!.m(a, b) === a);
  say(both_negated[b & 1]!.m(a, b) === both_negated[b & 1]!.m(b, a));
  say("" + both_negated[b & 1]!.m(a, b));
  say(1 / -both_negated[b & 1]!.m(a, b));
  held.v = both_negated[b & 1]!.m(a, b);
  say(held.v);
  list[b & 3] = both_negated[b & 1]!.m(a, b);
  say(list[b & 3]);
  grown.push(both_negated[b & 1]!.m(a, b));
  say(grown.pop());
  words[b & 3] = both_negated[b & 1]!.m(a, b);
  say(words[b & 3]);
  doubles[0] = both_negated[b & 1]!.m(a, b);
  say(doubles[0]);
  say(both_negated[b & 1]!.m(a, b) * 2 ** -32);
  say((both_negated[b & 1]!.m(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? both_negated[b & 1]!.m(a, b) : 0.5);
  say(b & 2 ? both_negated[b & 1]!.m(a, b) : 3);
  let x = both_negated[b & 1]!.m(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ both_negated[b & 1]!.m(a, b)) >>> 0;
  say(x);
  say(Math.max(both_negated[b & 1]!.m(a, b), 3));
  map.set(both_negated[b & 1]!.m(a, b), b);
  say(map.get(both_negated[b & 1]!.m(a, b)));
  say(JSON.stringify([both_negated[b & 1]!.m(a, b), 1]));
  say(both_negated[b & 1]!.m(a, b) ? 1 : 2);
}
class K_negated {
  m(a: number, b: number): number {
    return -(a >>> 0);
  }
}
class L_negated extends K_negated {
  m(a: number, b: number): number {
    return (a * 3) >>> 0;
  }
}
const alike_negated: K_negated[] = [new K_negated(), new L_negated()];
function t_k_negated(a: number, b: number): void {
  let t = 0;
  t ^= alike_negated[b & 1]!.m(a, b);
  say(t);
  t = alike_negated[b & 1]!.m(a, b) + 0.5;
  say(t);
  say(alike_negated[b & 1]!.m(a, b) % 7);
  say(alike_negated[b & 1]!.m(a, b) % 4000000007);
  say(list[alike_negated[b & 1]!.m(a, b) & 3]);
  say(list[alike_negated[b & 1]!.m(a, b)]);
  say(alike_negated[b & 1]!.m(a, b) < b);
  say(alike_negated[b & 1]!.m(a, b) === a);
  say(alike_negated[b & 1]!.m(a, b) === alike_negated[b & 1]!.m(b, a));
  say("" + alike_negated[b & 1]!.m(a, b));
  say(1 / -alike_negated[b & 1]!.m(a, b));
  held.v = alike_negated[b & 1]!.m(a, b);
  say(held.v);
  list[b & 3] = alike_negated[b & 1]!.m(a, b);
  say(list[b & 3]);
  grown.push(alike_negated[b & 1]!.m(a, b));
  say(grown.pop());
  words[b & 3] = alike_negated[b & 1]!.m(a, b);
  say(words[b & 3]);
  doubles[0] = alike_negated[b & 1]!.m(a, b);
  say(doubles[0]);
  say(alike_negated[b & 1]!.m(a, b) * 2 ** -32);
  say((alike_negated[b & 1]!.m(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? alike_negated[b & 1]!.m(a, b) : 0.5);
  say(b & 2 ? alike_negated[b & 1]!.m(a, b) : 3);
  let x = alike_negated[b & 1]!.m(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ alike_negated[b & 1]!.m(a, b)) >>> 0;
  say(x);
  say(Math.max(alike_negated[b & 1]!.m(a, b), 3));
  map.set(alike_negated[b & 1]!.m(a, b), b);
  say(map.get(alike_negated[b & 1]!.m(a, b)));
  say(JSON.stringify([alike_negated[b & 1]!.m(a, b), 1]));
  say(alike_negated[b & 1]!.m(a, b) ? 1 : 2);
}
const g_negated = {
  a: 0,
  b: 0,
  get m(): number {
    const a = this.a,
      b = this.b;
    return -(a >>> 0);
  },
};
function ask_negated(a: number, b: number): number {
  g_negated.a = a;
  g_negated.b = b;
  return g_negated.m;
}
function t_g_negated(a: number, b: number): void {
  let t = 0;
  t ^= ask_negated(a, b);
  say(t);
  t = ask_negated(a, b) + 0.5;
  say(t);
  say(ask_negated(a, b) % 7);
  say(ask_negated(a, b) % 4000000007);
  say(list[ask_negated(a, b) & 3]);
  say(list[ask_negated(a, b)]);
  say(ask_negated(a, b) < b);
  say(ask_negated(a, b) === a);
  say(ask_negated(a, b) === ask_negated(b, a));
  say("" + ask_negated(a, b));
  say(1 / -ask_negated(a, b));
  held.v = ask_negated(a, b);
  say(held.v);
  list[b & 3] = ask_negated(a, b);
  say(list[b & 3]);
  grown.push(ask_negated(a, b));
  say(grown.pop());
  words[b & 3] = ask_negated(a, b);
  say(words[b & 3]);
  doubles[0] = ask_negated(a, b);
  say(doubles[0]);
  say(ask_negated(a, b) * 2 ** -32);
  say((ask_negated(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? ask_negated(a, b) : 0.5);
  say(b & 2 ? ask_negated(a, b) : 3);
  let x = ask_negated(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ ask_negated(a, b)) >>> 0;
  say(x);
  say(Math.max(ask_negated(a, b), 3));
  map.set(ask_negated(a, b), b);
  say(map.get(ask_negated(a, b)));
  say(JSON.stringify([ask_negated(a, b), 1]));
  say(ask_negated(a, b) ? 1 : 2);
}
function e_negated(a: number, b: number): number {
  return -(a >>> 0);
}
seen.push(e_negated);
function t_e_negated(a: number, b: number): void {
  let t = 0;
  t ^= e_negated(a, b);
  say(t);
  t = e_negated(a, b) + 0.5;
  say(t);
  say(e_negated(a, b) % 7);
  say(e_negated(a, b) % 4000000007);
  say(list[e_negated(a, b) & 3]);
  say(list[e_negated(a, b)]);
  say(e_negated(a, b) < b);
  say(e_negated(a, b) === a);
  say(e_negated(a, b) === e_negated(b, a));
  say("" + e_negated(a, b));
  say(1 / -e_negated(a, b));
  held.v = e_negated(a, b);
  say(held.v);
  list[b & 3] = e_negated(a, b);
  say(list[b & 3]);
  grown.push(e_negated(a, b));
  say(grown.pop());
  words[b & 3] = e_negated(a, b);
  say(words[b & 3]);
  doubles[0] = e_negated(a, b);
  say(doubles[0]);
  say(e_negated(a, b) * 2 ** -32);
  say((e_negated(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? e_negated(a, b) : 0.5);
  say(b & 2 ? e_negated(a, b) : 3);
  let x = e_negated(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ e_negated(a, b)) >>> 0;
  say(x);
  say(Math.max(e_negated(a, b), 3));
  map.set(e_negated(a, b), b);
  say(map.get(e_negated(a, b)));
  say(JSON.stringify([e_negated(a, b), 1]));
  say(e_negated(a, b) ? 1 : 2);
}
function f_passed(a: number, b: number): number {
  return wide(a, b);
}
function t_f_passed(a: number, b: number): void {
  let t = 0;
  t ^= f_passed(a, b);
  say(t);
  t = f_passed(a, b) + 0.5;
  say(t);
  say(f_passed(a, b) % 7);
  say(f_passed(a, b) % 4000000007);
  say(list[f_passed(a, b) & 3]);
  say(list[f_passed(a, b)]);
  say(f_passed(a, b) < b);
  say(f_passed(a, b) === a);
  say(f_passed(a, b) === f_passed(b, a));
  say("" + f_passed(a, b));
  say(1 / -f_passed(a, b));
  held.v = f_passed(a, b);
  say(held.v);
  list[b & 3] = f_passed(a, b);
  say(list[b & 3]);
  grown.push(f_passed(a, b));
  say(grown.pop());
  words[b & 3] = f_passed(a, b);
  say(words[b & 3]);
  doubles[0] = f_passed(a, b);
  say(doubles[0]);
  say(f_passed(a, b) * 2 ** -32);
  say((f_passed(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? f_passed(a, b) : 0.5);
  say(b & 2 ? f_passed(a, b) : 3);
  let x = f_passed(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ f_passed(a, b)) >>> 0;
  say(x);
  say(Math.max(f_passed(a, b), 3));
  map.set(f_passed(a, b), b);
  say(map.get(f_passed(a, b)));
  say(JSON.stringify([f_passed(a, b), 1]));
  say(f_passed(a, b) ? 1 : 2);
}
class M_passed {
  m(a: number, b: number): number {
    return wide(a, b);
  }
}
const o_passed = new M_passed();
function t_m_passed(a: number, b: number): void {
  let t = 0;
  t ^= o_passed.m(a, b);
  say(t);
  t = o_passed.m(a, b) + 0.5;
  say(t);
  say(o_passed.m(a, b) % 7);
  say(o_passed.m(a, b) % 4000000007);
  say(list[o_passed.m(a, b) & 3]);
  say(list[o_passed.m(a, b)]);
  say(o_passed.m(a, b) < b);
  say(o_passed.m(a, b) === a);
  say(o_passed.m(a, b) === o_passed.m(b, a));
  say("" + o_passed.m(a, b));
  say(1 / -o_passed.m(a, b));
  held.v = o_passed.m(a, b);
  say(held.v);
  list[b & 3] = o_passed.m(a, b);
  say(list[b & 3]);
  grown.push(o_passed.m(a, b));
  say(grown.pop());
  words[b & 3] = o_passed.m(a, b);
  say(words[b & 3]);
  doubles[0] = o_passed.m(a, b);
  say(doubles[0]);
  say(o_passed.m(a, b) * 2 ** -32);
  say((o_passed.m(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? o_passed.m(a, b) : 0.5);
  say(b & 2 ? o_passed.m(a, b) : 3);
  let x = o_passed.m(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ o_passed.m(a, b)) >>> 0;
  say(x);
  say(Math.max(o_passed.m(a, b), 3));
  map.set(o_passed.m(a, b), b);
  say(map.get(o_passed.m(a, b)));
  say(JSON.stringify([o_passed.m(a, b), 1]));
  say(o_passed.m(a, b) ? 1 : 2);
}
class S_passed {
  static m(a: number, b: number): number {
    return wide(a, b);
  }
}
function t_s_passed(a: number, b: number): void {
  let t = 0;
  t ^= S_passed.m(a, b);
  say(t);
  t = S_passed.m(a, b) + 0.5;
  say(t);
  say(S_passed.m(a, b) % 7);
  say(S_passed.m(a, b) % 4000000007);
  say(list[S_passed.m(a, b) & 3]);
  say(list[S_passed.m(a, b)]);
  say(S_passed.m(a, b) < b);
  say(S_passed.m(a, b) === a);
  say(S_passed.m(a, b) === S_passed.m(b, a));
  say("" + S_passed.m(a, b));
  say(1 / -S_passed.m(a, b));
  held.v = S_passed.m(a, b);
  say(held.v);
  list[b & 3] = S_passed.m(a, b);
  say(list[b & 3]);
  grown.push(S_passed.m(a, b));
  say(grown.pop());
  words[b & 3] = S_passed.m(a, b);
  say(words[b & 3]);
  doubles[0] = S_passed.m(a, b);
  say(doubles[0]);
  say(S_passed.m(a, b) * 2 ** -32);
  say((S_passed.m(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? S_passed.m(a, b) : 0.5);
  say(b & 2 ? S_passed.m(a, b) : 3);
  let x = S_passed.m(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ S_passed.m(a, b)) >>> 0;
  say(x);
  say(Math.max(S_passed.m(a, b), 3));
  map.set(S_passed.m(a, b), b);
  say(map.get(S_passed.m(a, b)));
  say(JSON.stringify([S_passed.m(a, b), 1]));
  say(S_passed.m(a, b) ? 1 : 2);
}
function make_passed(salt: number) {
  return (a: number, b: number): number => {
    a = a + salt - salt;
    return wide(a, b);
  };
}
const c_passed = make_passed(1);
function t_c_passed(a: number, b: number): void {
  let t = 0;
  t ^= c_passed(a, b);
  say(t);
  t = c_passed(a, b) + 0.5;
  say(t);
  say(c_passed(a, b) % 7);
  say(c_passed(a, b) % 4000000007);
  say(list[c_passed(a, b) & 3]);
  say(list[c_passed(a, b)]);
  say(c_passed(a, b) < b);
  say(c_passed(a, b) === a);
  say(c_passed(a, b) === c_passed(b, a));
  say("" + c_passed(a, b));
  say(1 / -c_passed(a, b));
  held.v = c_passed(a, b);
  say(held.v);
  list[b & 3] = c_passed(a, b);
  say(list[b & 3]);
  grown.push(c_passed(a, b));
  say(grown.pop());
  words[b & 3] = c_passed(a, b);
  say(words[b & 3]);
  doubles[0] = c_passed(a, b);
  say(doubles[0]);
  say(c_passed(a, b) * 2 ** -32);
  say((c_passed(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? c_passed(a, b) : 0.5);
  say(b & 2 ? c_passed(a, b) : 3);
  let x = c_passed(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ c_passed(a, b)) >>> 0;
  say(x);
  say(Math.max(c_passed(a, b), 3));
  map.set(c_passed(a, b), b);
  say(map.get(c_passed(a, b)));
  say(JSON.stringify([c_passed(a, b), 1]));
  say(c_passed(a, b) ? 1 : 2);
}
function r_passed(a: number, b: number, d = 2): number {
  if (d > 0) return r_passed(a, b, d - 1);
  return wide(a, b);
}
function t_r_passed(a: number, b: number): void {
  let t = 0;
  t ^= r_passed(a, b);
  say(t);
  t = r_passed(a, b) + 0.5;
  say(t);
  say(r_passed(a, b) % 7);
  say(r_passed(a, b) % 4000000007);
  say(list[r_passed(a, b) & 3]);
  say(list[r_passed(a, b)]);
  say(r_passed(a, b) < b);
  say(r_passed(a, b) === a);
  say(r_passed(a, b) === r_passed(b, a));
  say("" + r_passed(a, b));
  say(1 / -r_passed(a, b));
  held.v = r_passed(a, b);
  say(held.v);
  list[b & 3] = r_passed(a, b);
  say(list[b & 3]);
  grown.push(r_passed(a, b));
  say(grown.pop());
  words[b & 3] = r_passed(a, b);
  say(words[b & 3]);
  doubles[0] = r_passed(a, b);
  say(doubles[0]);
  say(r_passed(a, b) * 2 ** -32);
  say((r_passed(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? r_passed(a, b) : 0.5);
  say(b & 2 ? r_passed(a, b) : 3);
  let x = r_passed(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ r_passed(a, b)) >>> 0;
  say(x);
  say(Math.max(r_passed(a, b), 3));
  map.set(r_passed(a, b), b);
  say(map.get(r_passed(a, b)));
  say(JSON.stringify([r_passed(a, b), 1]));
  say(r_passed(a, b) ? 1 : 2);
}
class N_passed {
  m(a: number, b: number): number {
    return wide(a, b);
  }
}
class O_passed extends N_passed {
  m(a: number, b: number): number {
    return a * 0.5 + b;
  }
}
const both_passed: N_passed[] = [new N_passed(), new O_passed()];
function t_n_passed(a: number, b: number): void {
  let t = 0;
  t ^= both_passed[b & 1]!.m(a, b);
  say(t);
  t = both_passed[b & 1]!.m(a, b) + 0.5;
  say(t);
  say(both_passed[b & 1]!.m(a, b) % 7);
  say(both_passed[b & 1]!.m(a, b) % 4000000007);
  say(list[both_passed[b & 1]!.m(a, b) & 3]);
  say(list[both_passed[b & 1]!.m(a, b)]);
  say(both_passed[b & 1]!.m(a, b) < b);
  say(both_passed[b & 1]!.m(a, b) === a);
  say(both_passed[b & 1]!.m(a, b) === both_passed[b & 1]!.m(b, a));
  say("" + both_passed[b & 1]!.m(a, b));
  say(1 / -both_passed[b & 1]!.m(a, b));
  held.v = both_passed[b & 1]!.m(a, b);
  say(held.v);
  list[b & 3] = both_passed[b & 1]!.m(a, b);
  say(list[b & 3]);
  grown.push(both_passed[b & 1]!.m(a, b));
  say(grown.pop());
  words[b & 3] = both_passed[b & 1]!.m(a, b);
  say(words[b & 3]);
  doubles[0] = both_passed[b & 1]!.m(a, b);
  say(doubles[0]);
  say(both_passed[b & 1]!.m(a, b) * 2 ** -32);
  say((both_passed[b & 1]!.m(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? both_passed[b & 1]!.m(a, b) : 0.5);
  say(b & 2 ? both_passed[b & 1]!.m(a, b) : 3);
  let x = both_passed[b & 1]!.m(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ both_passed[b & 1]!.m(a, b)) >>> 0;
  say(x);
  say(Math.max(both_passed[b & 1]!.m(a, b), 3));
  map.set(both_passed[b & 1]!.m(a, b), b);
  say(map.get(both_passed[b & 1]!.m(a, b)));
  say(JSON.stringify([both_passed[b & 1]!.m(a, b), 1]));
  say(both_passed[b & 1]!.m(a, b) ? 1 : 2);
}
class K_passed {
  m(a: number, b: number): number {
    return wide(a, b);
  }
}
class L_passed extends K_passed {
  m(a: number, b: number): number {
    return (a * 3) >>> 0;
  }
}
const alike_passed: K_passed[] = [new K_passed(), new L_passed()];
function t_k_passed(a: number, b: number): void {
  let t = 0;
  t ^= alike_passed[b & 1]!.m(a, b);
  say(t);
  t = alike_passed[b & 1]!.m(a, b) + 0.5;
  say(t);
  say(alike_passed[b & 1]!.m(a, b) % 7);
  say(alike_passed[b & 1]!.m(a, b) % 4000000007);
  say(list[alike_passed[b & 1]!.m(a, b) & 3]);
  say(list[alike_passed[b & 1]!.m(a, b)]);
  say(alike_passed[b & 1]!.m(a, b) < b);
  say(alike_passed[b & 1]!.m(a, b) === a);
  say(alike_passed[b & 1]!.m(a, b) === alike_passed[b & 1]!.m(b, a));
  say("" + alike_passed[b & 1]!.m(a, b));
  say(1 / -alike_passed[b & 1]!.m(a, b));
  held.v = alike_passed[b & 1]!.m(a, b);
  say(held.v);
  list[b & 3] = alike_passed[b & 1]!.m(a, b);
  say(list[b & 3]);
  grown.push(alike_passed[b & 1]!.m(a, b));
  say(grown.pop());
  words[b & 3] = alike_passed[b & 1]!.m(a, b);
  say(words[b & 3]);
  doubles[0] = alike_passed[b & 1]!.m(a, b);
  say(doubles[0]);
  say(alike_passed[b & 1]!.m(a, b) * 2 ** -32);
  say((alike_passed[b & 1]!.m(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? alike_passed[b & 1]!.m(a, b) : 0.5);
  say(b & 2 ? alike_passed[b & 1]!.m(a, b) : 3);
  let x = alike_passed[b & 1]!.m(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ alike_passed[b & 1]!.m(a, b)) >>> 0;
  say(x);
  say(Math.max(alike_passed[b & 1]!.m(a, b), 3));
  map.set(alike_passed[b & 1]!.m(a, b), b);
  say(map.get(alike_passed[b & 1]!.m(a, b)));
  say(JSON.stringify([alike_passed[b & 1]!.m(a, b), 1]));
  say(alike_passed[b & 1]!.m(a, b) ? 1 : 2);
}
const g_passed = {
  a: 0,
  b: 0,
  get m(): number {
    const a = this.a,
      b = this.b;
    return wide(a, b);
  },
};
function ask_passed(a: number, b: number): number {
  g_passed.a = a;
  g_passed.b = b;
  return g_passed.m;
}
function t_g_passed(a: number, b: number): void {
  let t = 0;
  t ^= ask_passed(a, b);
  say(t);
  t = ask_passed(a, b) + 0.5;
  say(t);
  say(ask_passed(a, b) % 7);
  say(ask_passed(a, b) % 4000000007);
  say(list[ask_passed(a, b) & 3]);
  say(list[ask_passed(a, b)]);
  say(ask_passed(a, b) < b);
  say(ask_passed(a, b) === a);
  say(ask_passed(a, b) === ask_passed(b, a));
  say("" + ask_passed(a, b));
  say(1 / -ask_passed(a, b));
  held.v = ask_passed(a, b);
  say(held.v);
  list[b & 3] = ask_passed(a, b);
  say(list[b & 3]);
  grown.push(ask_passed(a, b));
  say(grown.pop());
  words[b & 3] = ask_passed(a, b);
  say(words[b & 3]);
  doubles[0] = ask_passed(a, b);
  say(doubles[0]);
  say(ask_passed(a, b) * 2 ** -32);
  say((ask_passed(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? ask_passed(a, b) : 0.5);
  say(b & 2 ? ask_passed(a, b) : 3);
  let x = ask_passed(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ ask_passed(a, b)) >>> 0;
  say(x);
  say(Math.max(ask_passed(a, b), 3));
  map.set(ask_passed(a, b), b);
  say(map.get(ask_passed(a, b)));
  say(JSON.stringify([ask_passed(a, b), 1]));
  say(ask_passed(a, b) ? 1 : 2);
}
function e_passed(a: number, b: number): number {
  return wide(a, b);
}
seen.push(e_passed);
function t_e_passed(a: number, b: number): void {
  let t = 0;
  t ^= e_passed(a, b);
  say(t);
  t = e_passed(a, b) + 0.5;
  say(t);
  say(e_passed(a, b) % 7);
  say(e_passed(a, b) % 4000000007);
  say(list[e_passed(a, b) & 3]);
  say(list[e_passed(a, b)]);
  say(e_passed(a, b) < b);
  say(e_passed(a, b) === a);
  say(e_passed(a, b) === e_passed(b, a));
  say("" + e_passed(a, b));
  say(1 / -e_passed(a, b));
  held.v = e_passed(a, b);
  say(held.v);
  list[b & 3] = e_passed(a, b);
  say(list[b & 3]);
  grown.push(e_passed(a, b));
  say(grown.pop());
  words[b & 3] = e_passed(a, b);
  say(words[b & 3]);
  doubles[0] = e_passed(a, b);
  say(doubles[0]);
  say(e_passed(a, b) * 2 ** -32);
  say((e_passed(a, b) >>> 5) * 1.4901161193847656e-8);
  say(b & 2 ? e_passed(a, b) : 0.5);
  say(b & 2 ? e_passed(a, b) : 3);
  let x = e_passed(a, b);
  for (let i = 0; i < 3; i++) x = (x ^ e_passed(a, b)) >>> 0;
  say(x);
  say(Math.max(e_passed(a, b), 3));
  map.set(e_passed(a, b), b);
  say(map.get(e_passed(a, b)));
  say(JSON.stringify([e_passed(a, b), 1]));
  say(e_passed(a, b) ? 1 : 2);
}
const numbers: number[] = JSON.parse(process.argv[2] ?? "null") ?? [0, 5, -7, 2.5, 2147483648, 4294967295];
for (const ask of [
  t_f_shift,
  t_m_shift,
  t_s_shift,
  t_c_shift,
  t_r_shift,
  t_n_shift,
  t_k_shift,
  t_g_shift,
  t_e_shift,
  t_f_state,
  t_m_state,
  t_s_state,
  t_c_state,
  t_r_state,
  t_n_state,
  t_k_state,
  t_g_state,
  t_e_state,
  t_f_early,
  t_m_early,
  t_s_early,
  t_c_early,
  t_r_early,
  t_n_early,
  t_k_early,
  t_g_early,
  t_e_early,
  t_f_negated,
  t_m_negated,
  t_s_negated,
  t_c_negated,
  t_r_negated,
  t_n_negated,
  t_k_negated,
  t_g_negated,
  t_e_negated,
  t_f_passed,
  t_m_passed,
  t_s_passed,
  t_c_passed,
  t_r_passed,
  t_n_passed,
  t_k_passed,
  t_g_passed,
  t_e_passed,
]) {
  for (const a of numbers) for (const b of [0, 3, -5, 4294967295]) ask(a, b);
  console.log(ask.name, line);
  line = "";
}
