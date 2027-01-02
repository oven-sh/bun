// Short cases that move values between a few objects, one of which may be dynamic.
//
// A fact that is too narrow only shows while the other objects keep their layouts. So each case has its own keys, uses few
// kinds of operation, and is only looked at through reads by name. In a form, "@X" is any form of X and "#" is the number of the case.

import { Random } from "./programs";

const forms = (text: string) => text.trim().split(/ {2,}|\n */);
const FORMS: Record<string, string[]> = {
  o: forms("o#  p#  q#"),
  l: forms("l#  m#"),
  v: forms("x  y  g#"),
  N: forms("a#  b#  a#  b#  c#"),
  K: forms("k  k  k  '@N'  (z?'@N':'@N')  j"),
  I: forms("0  1  z  i  i  (z+1)  2  (i+1)  (i-1)  (i&1)"),
  P: forms("1  2.5  -0  's'  true  false  null  undefined  z  (z+7)  (z-1.5)  ('t'+z)  3e9  ''  (z|0)  -1  NaN"),
  T: forms("@v  @v  @o.@N  @o.@N  @o[@K]  @o[k]  @l[@I]  @o.h#"),
  O: forms("@o  @o  @o  @o  (@C?@o:@o)  @M  @M"),
  L: forms("@l  @l  @l  @l  (@C?@l:@l)  @A  @A  @A"),
  M: forms(`({a#:@V,b#:@V})  ({a#:@V})  ({b#:@V,c#:@V})  new A#(@V)  new B#(@V,@V)  new F#(@V)  new (z?A#:F#)(@V)
    ({...@o})  ({a#:@V,...@o})  ({...@o,b#:@V})  ({[@K]:@V})  Object.assign({},@o,@o)  ({...(@C&&{a#:@V}),...@o})
    Object.fromEntries(Object.entries(@o))  Object.fromEntries(t#)  Object.create(@o)  Object.create(null)  Object.freeze(@O)
    ({get a#(){return @v},set a#(e){@v=e},b#:@V})  ({a#:@V,w#(e){return this.@N=e}})  Object.assign([@V],{a#:@V})
    Object.groupBy(@l,x=>@K)  structuredClone({a#:@P,b#:[@P]})`),
  A: forms(`[@V,@V]  [@V,,@V]  Array(2)  @l.slice(@I)  @l.map(x=>@V)  @l.filter(x=>@C)  [...@l,@V]  @l.concat(@l)  @l.concat(@V)
    Object.values(@O)  Object.keys(@O)  [...t#.values()]  [...t#].flat()  [...new Set(@l)]  @l.toReversed()  @l.with(0,@V)
    [...(function*(){yield @V;@S;yield @V})()]  [...(function*(){yield*@l})()]  ((...e)=>e)(@V,@V)  @l.splice(@I)
    Array.from(@l,x=>@V)  Array.from({length:2},(x,i)=>@V)  @l.flatMap(x=>[x,@V])  @l.toSorted(()=>0)  @l.map(f#)`),
  V: forms(`@P  @P  @P  @v  @v  @O.@N  @O.@N  @O[@K]  @O[@K]  @O[k]  @L[@I]  @L[@I]  @O  @L  @C  u()  hide(@V)
    (@V??@V)  (@V||@V)  (@V&&@V)  (@C?@V:@V)  @v?.@N  @v?.[k]  @v?.length  @o.@N?.@N  @l[@I]?.@N  (@T=@V)  (@T??=@V)
    (@T++)  (@T+=@P)  (@V+@P)  (@V*@P)  (@V|0)  (-(@V))  (typeof x==='number'?x+1:@V)  (typeof y==='string'?y+y:@V)
    f#(@V)  f#(@V,@V)  f#.call(@o,@V)  f#(...@l)  f#.apply(@o,@l)  f#.bind(@o,@V)(@V)  @o.w#?.(@V)  @o.h#  t#.get(@K)
    @l.length  @l.pop()  @l.shift()  @l.at(-1)  @l.find(x=>@C)  @l.reduce((x,y)=>@V,@V)  @l.values().next().value
    (()=>{@S;return @V})()  (({@N:x=@V})=>x)(@O)  (function(){return arguments[@I]})(@V,@V)  Reflect.get(@o,@K)
    Object.getOwnPropertyDescriptor(@o,@K)?.value  A#.prototype.w#.call(@o,@V)`),
  C: forms(`z  !z  i  (@V)  (@V===@V)  (@v==null)  (@v==@P)  (@v<@P)  (typeof @V==='number')  (typeof @v==='object')
    (@K in @O)  Object.hasOwn(@O,@K)  (@o.@N===@P)  (@o.@N!==@P)  (@o instanceof B#)  (@v instanceof A#)  (@o===@o)
    Array.isArray(@v)  (k==='@N')  (k!==j)  (i<@l.length)  (i in @l)  (@C&&@C)  (!@C)  @l.includes(@V)  (@o[k]!==undefined)`),
  S: forms(`@T=@V  @T=@V  @T=@V  @T=@V  @o[k]=@o[k]??@V  @o[k]=@C?@o[k]:@V  @T||=@V  @T&&=@V  @o=@O  @o=@M  @l=@L  @W  @W
    if(@C){@S}else{@S}  if(@C){@S;@S}  if(typeof @o.@N==='number'){@S;@W}  switch(@o.@N){case @P:@S;case @P:@S;break;default:@S}
    for(const k of ['a#','b#']){@S;@S}  for(const k of ['c#','a#']){const e=@o[k];@S;if(e!==@P)@o[k]=e}
    for(const k in @O){@S}  for(const k of Object.keys(@O)){@S}  for(let [k,x] of Object.entries(@O)){@S}
    for(let i=0;i<@l.length&&i<3;i++){@S;@S}  for(let i=0;i<2;i++){@S;@S}  for(let x of @L){if(++n>20)break;@S}
    @l.forEach((x,i)=>{if(++n<20){@S}})  @l.push(@V)  @l.unshift(@V)  @l.length=@I  @l.reverse()  @l.splice(@I,1,@V)  @l.fill(@V)
    delete @o.@N  delete @o[@K]  delete @l[@I]  Object.assign(@o,@O)  Reflect.set(@o,@K,@V)  F#.call(@o,@V)  F#.prototype.@N=@V
    Object.defineProperty(@o,@K,{value:@V,writable:true})  if(@v)@v.@N=@V  t#.set(@K,@V)  j=k  j='@N'
    [@T,@T]=[@V,@V]  [@T,@T=@V]=@L  ({@N:@T,[@K]:@T}=@O)  ({@N:@v,...@o}=@O)  {const c=@V;@S;@T=c}  u=()=>@v  {const c=@V;u=()=>c}
    try{@S;if(@C)throw @V;@S}catch(e){@S}  try{@S}finally{@S}  {const c=(function*(){@T=yield;@S})();c.next();@S;c.next(@V)}`),
};
const LEAVES: typeof FORMS = {
  V: forms("@P  @P  @v  @o.@N  @o[k]  @l[@I]"),
  C: forms("z  !z  i  @v"),
  O: ["@o"],
  L: ["@l"],
  S: ["@T=@V"],
};
const OBJECTS = forms("{a#:@P,b#:@P}  {a#:@P}  {}  {b#:{a#:@P},c#:@P}  {c#:[@P],a#:@P}  new A#(@P)  new B#(@P,@P)");
const LISTS = forms("[]  [@P,@P]  [@P,@P,@P]  [{a#:@P},{a#:@P}]  [new A#(@P)]");
const BIRTHS = forms("this.a#=e  if(e)this.a#=e  this.a#=this.b#;this.b#=e  this.w#?.(e);this.a#=@P");
const READS = [
  ...FORMS.v,
  "u()",
  ...FORMS.o.flatMap(o => forms(".a#  .b#  .c#").map(key => o + key)),
  ...FORMS.l.flatMap(l => forms("[0]  [z+1]  .length").map(key => l + key)),
];

const primitive = (value: string) => `(typeof(w=${value})==='object'&&w?'o':typeof w==='function'?'f':w===0?1/w:w)`;
const show = (value: string) =>
  `{let w;const s=${value};r+=' '+(typeof s==='object'&&s?'{'+${primitive("s.a#")}+${primitive("s.b#")}:${primitive("s")})}`;

function caseOf(random: Random, id: number, isOpen: boolean) {
  const { pick, times } = random;
  const chosen = { ...FORMS };
  for (const kind of "VSCPMA") chosen[kind] = times(3, 10, () => pick(FORMS[kind]));
  const expand = (form: string, depth = 0): string =>
    form.replace(/@(\w)/g, (_, kind) =>
      kind === "W"
        ? show(expand("@V", depth - 1))
        : expand(pick((depth <= 0 && LEAVES[kind]) || chosen[kind]), depth - 1),
    );
  const names = [...FORMS.o, ...FORMS.l];
  const variables = `let ${names.map((name, n) => `${name}=${pick(n < 3 ? OBJECTS : LISTS)}`)},g#=@P,t#=new Map;`;
  const isEarly = random.chance(0.3);
  const early = expand(`function F#(e){${pick(BIRTHS)}}
    class A#{${pick(["", "b#;", "b#=@P;"])}constructor(e){${pick(BIRTHS)}}w#(e){const c=this.@N;this.@N=e;return c}get h#(){return this.@N}set h#(e){this.@N=e}}
    class B# extends A#{${pick(["", "c#=this.a#;", "a#;", "w#(e){return super.w#(this.@N)??e}"])}constructor(e,c){super(e);this.@N=c}}
    ${isEarly ? variables : ""}`);
  const escape = pick(["", "hide(@o);", "hide(@l);", "@o=hide(@o);", `@o=JSON.parse('{"a#":"j","c#":['+z+']}');`]);
  const body = times(2, 5, () => expand("@S", 2 + random.below(3))).join(";");
  const reads = READS.filter(read => body.includes(/^\w#?/.exec(read)![0]) && random.chance(0.8));
  return `${early.replace(/\bz\b/g, "0")}
    function run#(z){let r='',n=0,i=z&1,k=z?'b#':'a#',j='c#',u=()=>0;${expand(`let x=@P,y=@P;${isEarly ? "" : variables}${isOpen ? escape : ""}`)}
    ${body.includes("f#") ? expand(`function f#(x,y${pick(["", "=@P"])}){if(++n>20)return x;@S;return @V}`, 1) : ""}
    try{${body}}catch{r+='!'}${reads.map(show).join("")}return r}`.replaceAll("#", `_${id}`);
}

export function mixes(seed: number, isOpen: boolean, count = isOpen ? 25 : 4) {
  const [random, ids] = [new Random(seed), [...Array(count).keys()]];
  return [
    isOpen ? "function hide(x){try{throw x}catch(e){return e}}" : "function hide(x){return x}",
    ...ids.map(id => caseOf(random, id, isOpen)),
    // The run for a profile has an argument, and only takes one of the two ways.
    "const trains=process.argv.length-2;",
    ...ids.map(id => `for(let n=0;n<(trains?12:3);n++)console.log(${id},run_${id}(trains?0:trains+(n&1)));`),
  ].join("\n");
}
