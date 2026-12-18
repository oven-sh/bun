// For run.ts: an owned string goes through one operation, whose result is kept. For some texts a built-in gives back the string itself,
// and its model has to say so. This has the texts that are most likely to, and every method rather than those that have a model.

const list = (text: string) => text.trim().split(/\s*(?:;;|\n)\s*/);
const TEXTS = [
  "",
  "a",
  "ab",
  "AB",
  "12",
  " ",
  "/",
  "\xe9",
  "\u3042",
  "\ud83d",
  "\u{1f600}",
  "\u{1f600}a",
  '"a"',
  "true",
];
TEXTS.push("long".repeat(9), "\u3042".repeat(30), "longer".repeat(50));
const MAKERS = list(
  '`${a}${b}` ;; `${b}${a}${b}` ;; (a + b) ;; `-${a}`.slice(1) ;; [a, b].join("") ;; `${a},`.split(",")[0]',
);
const OPERANDS = list(
  'S ;; S ;; "" ;; 0 ;; 1 ;; -1 ;; 2 ;; undefined ;; "z" ;; /z/ ;; /(.*)/ ;; /./gu ;; /(?:)/u ;; x => x ;; () => S ;; [S]',
);
const methodsOf = (o: any) =>
  Object.entries(Object.getOwnPropertyDescriptors(o))
    .filter(
      ([key, { value }]) => typeof value === "function" && !/^(__|constructor|compile|fromAsync|.*[lL]ocale)/.test(key),
    )
    .map(([key]) => key);
const CALLS = [
  ...["S", "S", '""', "a"].flatMap(self => methodsOf(String.prototype).map(key => `${self}.${key}(ARGS)`)),
  ...methodsOf(Array.prototype).flatMap(key => [`[S].${key}(ARGS)`, `[a, b].${key}(ARGS)`, `[].${key}.call(S, ARGS)`]),
  ...[Object, Array, String, JSON, Symbol, RegExp, Map].flatMap((o: any) =>
    methodsOf(o).map(key => `${o.name ?? "JSON"}.${key}(S, ARGS)`),
  ),
];
const FORMS = list(`
  [...S] ;; new Set(S) ;; Array.from(S) ;; Array.from(S, x => x) ;; Array.of(...S) ;; ((...r) => r)(...S) ;; (x => x)(...S) ;; Map.groupBy(S, x => x)
  (r => (r.push(...S), r))([]) ;; (([x]) => x)(S) ;; (([...r]) => r)(S) ;; (s => { for (const x of s) return x; })(S) ;; [...(function* (s) { yield* s; })(S)]
  S[0] ;; S[a.length - 1] ;; S.at(0) ;; S.at(-1) ;; S.charAt(0) ;; S.split("") ;; S.concat() ;; "".concat(S) ;; S[Symbol.iterator]().next() ;; (({ 0: x }) => x)(S)
  ({ ...S }) ;; (({ ...r }) => r)(S) ;; Object.assign({}, S) ;; Object.values(S) ;; Object.entries(S) ;; ({ [S]: 1 }) ;; Object.fromEntries([[S, 1]]) ;; Object.groupBy([1], () => S)
  S + b ;; b + S ;; [S] + b ;; [[S]].join() ;; [b, b].join(S) ;; String([S]) ;; String(S) ;; new String(S) ;; String.raw({ raw: [S] }) ;; (s => (s += b))(S) ;; (s => (s += S))(b)
  encodeURI(S) ;; encodeURIComponent(S) ;; decodeURI(S) ;; decodeURIComponent(S) ;; escape(S) ;; unescape(S) ;; structuredClone(S) ;; JSON.parse(JSON.stringify(S))
  Symbol(S) ;; new RegExp(S) ;; new Error(S) ;; (/.*/.test(S), RegExp.lastMatch) ;; (S.search(/.*/), RegExp.input) ;; /(?<x>.*)/.exec(S).groups ;; new Map().set(S, 1)
  a.replace(a, () => S) ;; a.replace(/.*/, () => S) ;; S.replace(/z/, () => 1) ;; S.replace(/.*/, x => x) ;; (r => (S.replace(/(.*)/, (...x) => r.push(x)), r))([]) ;; S.replace(/(.*)/, "$1")`);

export const SHARED = `const TEXTS = ${JSON.stringify(TEXTS).replace(/[^ -\x7e]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))};
const shown = (_, x) => typeof x === "symbol" || x instanceof RegExp || x instanceof Error ? String(x) : x?.next || x?.has ? [...x] : x;
function cover(a, b) { return \`\${b}covers\${a}\`.slice(1).length + \`\${b}what was there\${a}\`.length; }`;

/** The text defines "run§". */
export function text(random: () => number) {
  const pick = <T>(all: T[]) => all[Math.floor(random() * all.length)];
  const operands = Array.from({ length: pick([0, 1, 1, 2, 2]) }, () => pick(OPERANDS));
  const code = pick(pick([FORMS, CALLS, CALLS]))
    .replace("ARGS", () => operands.join())
    .replace(/\bS\b/g, () => pick(MAKERS));
  return `let kept§; function f§(a, b) { kept§ = ${code}; }
function run§(n) { for (const a of n === 998 ? TEXTS : [TEXTS[n % 15]]) try { f§(a, TEXTS[0]); if (n === 998) cover(a, n), report(escape(JSON.stringify(kept§, shown)).slice(0, 40)); } catch { report("throws"); } }`;
}
