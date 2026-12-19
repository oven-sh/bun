// For run.ts: a tiny function has an effect, and then meets what its profile has not seen. The effect has to happen once, and in its turn.

const rows = (text: string) =>
  text
    .trim()
    .split("\n")
    .map(line => line.trim().split(" ;; "));
/** The state, what shows it, and its effects. */
const STATES = rows(`
  n ;; s ;; s++ ;; (s *= 3) ;; (s = !s)
  "t" + n ;; s ;; (s += "x") ;; (s = s.slice(1))
  { k: n } ;; s.k + "" + s.j ;; s.k++ ;; (s.k += "x") ;; (s.j = !s.j) ;; (s.k = [s.k, 1]) ;; (delete s.j, s.k++)
  { o: { k: n } } ;; s.o.k ;; s.o.k++ ;; (s.o = { k: s.o.k + 1 })
  new K§(n) ;; s.k + s.peek() ;; s.k++ ;; s.bump() ;; s.next ;; (s.next = 2)
  [n, 1, 2, 3, 4] ;; s.join() ;; s[0]++ ;; s.push(1) ;; s.pop() ;; s.shift() ;; (s[s.length] = 1) ;; (s.length >>= 1)
  new TYPEDArray(2) ;; s[1] ;; s[1]++ ;; (s[1] += 3)
  new Map() ;; s.size ;; s.set(s.size, 1).size
  new Set() ;; s.size ;; s.add(s.size).size
  /./g ;; s.lastIndex ;; s.test("abcdefg") ;; s.lastIndex++
  [1, 2, 3, 4, 5, 6].values() ;; s.next().value ;; s.next().done
  (function* () { for (let k = 0; ; ) yield k++; })() ;; s.next().value ;; s.next().done
  (k => () => k++)(n) ;; s() ;; s()
  { k: 0, valueOf() { return this.k++; } } ;; s.k ;; +s ;; s < 1
  0 ;; RegExp.$1 ;; /(.{0,9})/.test(RegExp.$1 + 1)`);
/** The usual value, and its uses. */
const INPUTS = rows(`
  { v: n } ;; x.v ;; x?.v ;; (x.v = 1) ;; "v" in x ;; x.w ;; x.v + 1 ;; (x.v >= 0 ? 1 : noise(1))
  new K§(n) ;; x.k ;; x.peek() ;; x.next ;; x instanceof K§
  n ;; x + 1 ;; x * 2 ;; x % 3 ;; x < 5 ;; x | 0 ;; x === 1 ;; Math.abs(x) ;; "abc"[x & 1]
  "a" + n ;; x.length ;; x[0] ;; x.charCodeAt(0) ;; x === "a1" ;; x.startsWith("a") ;; !x ;; \`\${x}\`
  [n, 2] ;; x[1] ;; x.length ;; x.at(-1) ;; Array.isArray(x) ;; x.some(y => y) ;; (([y]) => y)(x)
  usual§ ;; x() ;; x?.()
  undefined ;; (x ? noise(1) : 0) ;; (x ?? 1) === 1 ;; x && x.v`);
const [ODD] = rows(
  `{ w: 1, v: "2" } ;; { get v() { return count++; } } ;; { valueOf: () => count++ } ;; null ;; 0.5 ;; -7 ;; "\\u2713" ;; [] ;; [1, , ] ;; (() => count++).bind()`,
);
/** The declarations, and the call. */
const CALLS = rows(`
  ; ;; (x => BODY)(x)
  ; ;; (f => f(x) + f(x))(x => BODY)
  ; ;; [x, x].map(x => BODY).join()
  ; ;; [x, x].forEach(x => BODY)
  ; ;; [x, x].reduce((r, x) => r + BODY, 0)
  ; ;; ({ get r() { return BODY; } }).r
  function f§(g, x) { return g(x); } ;; f§(x => BODY, x)
  function f§(s, x) { return BODY; } ;; f§(s, x)
  function f§(s, x) { try { return BODY; } catch { return 0; } } ;; f§(s, x)
  function f§(s, x) { try { return USE; } finally { EFFECT; } } ;; f§(s, x)
  function f§(s, x) { for (let k = 0; k < 2; k++) BODY; } ;; f§(s, x)
  function f§({ s, x }) { return BODY; } ;; f§({ s, x })
  function f§(s, x) { return [EFFECT, USE]; } ;; f§(s, x)[1]
  function f§(s, x, a = EFFECT) { return USE; } ;; f§(s, x)
  const e§ = s => EFFECT, u§ = x => USE, f§ = (s, x) => (e§(s), u§(x)); ;; f§(s, x)
  class C§ { constructor(s, x) { this.a = 1; this.r = BODY; } } ;; new C§(s, x).r`);
const BODIES = ["(EFFECT, USE)", "(EFFECT, USE)", "(USE, EFFECT, USE)", "(count && EFFECT, USE)", "(EFFECT + USE)"];
const TYPED = "Uint8 Int8 Uint8Clamped Uint16 Int32 Uint32 Float32 Float64".split(" ");
const CLASS =
  "class K§ { #h = 0; constructor(k) { this.k = k; } bump() { return this.#h++; } peek() { return this.#h; } get next() { return this.k++; } set next(d) { this.k += d; } }";

/** The text defines "run§". */
export function surprise(random: () => number) {
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
  const [[state, shown, ...effects], [usual, ...uses], [declarations, call]] = [STATES, INPUTS, CALLS].map(pick);
  const input = `late && n & 1 ? (n & 2 ? ${pick(ODD)} : ${pick(ODD)}) : ${usual}`;
  const [effect, use, isOutside] = [pick(effects), pick(uses), random() < 0.2];
  // The emitter knows most about what is made in the block of the call.
  const starts = [`const x = ${input};`, `${isOutside ? "" : "let "}s = ${state};`];
  const text = `${declarations} let s§; function usual§() { return 1; }
function run§(n) { ${(random() < 0.7 ? starts : starts.reverse()).join(" ")} let r; ${pick([`r = ${call};`, `try { r = ${call}; } catch {}`])} report((r + "").slice(0, 8) + "," + ${shown}); }`
    .replace("BODY", pick(BODIES))
    .replaceAll("EFFECT", () => `(${effect})`)
    .replaceAll("USE", () => `(${use})`)
    .replace("TYPED", pick(TYPED));
  return (text.includes("K§") ? CLASS + "\n" : "") + (isOutside ? text.replace(/\bs\b(?!§)/g, "s§") : text);
}
