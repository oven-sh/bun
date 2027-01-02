// What programs.ts puts programs together from. Each program only uses some of these, so that they differ in what inference can prove.
//
//   #int #arrT   an expression of that type. T is the wanted type, E an element, U any other, O an object and F the type of its #key
//   @T           a place to store to                &T     a variable, the same one throughout the form
//   $x:T $x=T    declares a constant or a variable   #in(T) an expression that sees those
//   #fn(E,int:T) a function                         #block #loop #body(T) statements
//
// A form that starts with "!!" is rare, mostly because it makes the program open. One with "**" is always there.

export const list = (text: string) => text.trim().split(/\s*\n\s*| ¦ /);

export const ANY_TYPE = list(`
  **(#bool ? #T : #T) ¦ (@T = #T) ¦ (@U = #U, #T) ¦ (@T = #T, #T) ¦ (#optT ?? #T) ¦ (#optT || #T) ¦ (#T && #T) ¦ (@optT ??= #T) ¦ (@optT ||= #T) ¦ (@T &&= #T)
  [#T, #T][#int & 1] ¦ [#T, #U][0] ¦ [#U, #T][1] ¦ ({ a: #T, b: #U }).a ¦ ({ a: #T, b: #T })[#bool ? "a" : "b"] ¦ [#T, @T = #T][0]
  same(#T) ¦ first(#T, #U) ¦ first(#T, @T = #T) ¦ #fn(:T)() ¦ #fn(U:T)(#U) ¦ #fn(T,T:T)(#T, #T) ¦ #fn(U:T).call(null, #U) ¦ #fn(T,U:T).apply(null, [#T, #U]) ¦ #fn(U,T:T).bind(null, #U)(#T)
  (#arrT[#index] ?? #T) ¦ (#arrT.pop() ?? #T) ¦ (#arrT.shift() ?? #T) ¦ (#arrT.at(#small) ?? #T) ¦ (#arrT.find(#fn(T:bool)) ?? #T) ¦ (&arrT.length ? &arrT[&arrT.length - 1] : #T)
  #arrE.reduce(#fn(T,E:T), #T) ¦ (#mapT.get(#K) ?? #T) ¦ (#dictT[#name] ?? #T) ¦ (#dictT.a ?? #T) ¦ (&dictT[#name] ??= #T) ¦ (#iterT.next().value ?? #T)
  **(await #T) ¦ **(await #promiseT) ¦ (yield #Y, #T) ¦ first(#T, yield #Y) ¦ first(#T, await #U) ¦ (#bool && #bool ? fail(#U) : #T) ¦ #getT() ¦ (#optgetT?.() ?? #T)
  ((...$r:arrT) => #in(T))(#T, ...#arrT) ¦ (($a=T = #T, $b=T = $a) => #in(T))(#bool ? undefined : #T) ¦ (([$a=T = #T, ...$r:arrT]) => #in(T))(#arrT) ¦ (({ #key: $a=F }) => #in(T))(#O)
  (function () { return arguments[arguments.length - 1]; })(#U, #T) ¦ ((s, a, b) => s.length > Z ? a : b)\`x\${#T}y\${#T}\` ¦ (function () { return this; }).call(#T)
  ({ v: #T, get a() { return this.v; } }).a ¦ ({ v: #T, m() { return () => this.v; } }).m()() ¦ !!region(#fn(:T)) ¦ !!new (class { v; constructor(v) { this.v = v; } })(#T).v
`);

export const OF_KIND: Record<string, string[]> = {
  int: list(`
    **(#int + #int) ¦ **(#int - #int) ¦ (#int * #int) ¦ (#int * #small) ¦ (#int % #int) ¦ (#int % #edge) ¦ (#int + #edge) ¦ (#int - #small) ¦ (#int & #int) ¦ (#int & #edge) ¦ (#int | #int) ¦ (#int ^ #int) ¦ (#num | 0) ¦ (#num >>> 0) ¦ (#prim | #int)
    (#int << #int) ¦ (#int >> #int) ¦ (#int >>> #int) ¦ (#int << #shift) ¦ (#int >> #shift) ¦ (#int >>> #shift) ¦ (~#num) ¦ (- #int) ¦ (+ #bool) ¦ (#bool + #int) ¦ (#int / #int | 0) ¦ (#int / #edge >>> 0) ¦ (#int * #int | 0)
    (@int++) ¦ (--@int) ¦ (@int += #int) ¦ (@int -= #int) ¦ (@int ^= #int) ¦ (@int >>>= #shift) ¦ (@int *= #small) ¦ (@int %= #int)
    Math.min(#int, #int) ¦ Math.max(#int, #int) ¦ Math.max(#int, #edge, #int) ¦ Math.abs(#int) ¦ Math.floor(#num) ¦ Math.floor(#int / #int) ¦ Math.ceil(#num) ¦ Math.round(#num) ¦ Math.trunc(#num) ¦ Math.sign(#num) ¦ Math.imul(#int, #int) ¦ Math.clz32(#int)
    (&int #compare #edge ? &int + #edge : &int - #small) ¦ (&int #compare #num ? &int : #int) ¦ (#num #compare &int ? #int : &int) ¦ (&int ? &int : #int) ¦ (&int > #edge && &int < #edge ? &int * &int : - &int)
    #str.length ¦ #arrE.length ¦ #typed.length ¦ #mapE.size ¦ #setE.size ¦ #str.charCodeAt(#index) ¦ #str.indexOf(#str) ¦ #arrE.indexOf(#E) ¦ #arrE.push(#E) ¦ #arrE.unshift(#E) ¦ #arrE.findIndex(#fn(E:bool)) ¦ #typed[#index] ¦ #arrint[#index] ¦ Object.keys(#O).length ¦ parseInt(#str) ¦ (&typed[#index] += #int) ¦ (&typed[#index]++)
  `),
  num: list(`
    **#int ¦ **(#num + #num) ¦ (#num - #num) ¦ (#num * #num) ¦ (#num / #num) ¦ (#int / #edge) ¦ (#num % #num) ¦ (- #num) ¦ (+ #prim) ¦ (#prim - #prim) ¦ (#prim * #int) ¦ (#optint + #int) ¦ (#optnum * #num) ¦ (#small ** (#int & 7)) ¦ Number(#prim) ¦ (+ #O) ¦ (#O - #U) ¦ (#any * 1)
    Math.min(#num, #num) ¦ Math.max(#prim, #num) ¦ Math.abs(#prim) ¦ Math.floor(#prim) ¦ Math.sqrt(#num) ¦ Math.fround(#num) ¦ Math.max(...#arrnum) ¦ (@num++) ¦ (@prim--) ¦ (@num += #num) ¦ (@num /= #int) ¦ (&num #compare #edge ? &num : - &num) ¦ (&num === #int ? 1 / &num : #num) ¦ (typeof &prim === "number" ? &prim : #num) ¦ (&typed[#index] = #num)
  `),
  str: list(`
    **(#str + #prim) ¦ (#int + #str) ¦ (#str + #str + #str) ¦ (#str + #O + #str) ¦ \`\${#prim}-\${#str}\` ¦ \`\${#O}\${#int}\` ¦ String(#prim) ¦ String(#arrE) ¦ (typeof #U) ¦ (typeof #any) ¦ #name ¦ (@str += #prim) ¦ (&str + (@str += #prim) + &str)
    #str.slice(#small) ¦ #str.slice(#index, #int) ¦ #str.substring(#int, #int) ¦ (#str[#index] ?? #str) ¦ #str.charAt(#index) ¦ #str.toUpperCase() ¦ #str.trim() ¦ #str.padEnd(#int & 127, "pq") ¦ #str.replace(/[a-c1]/g, #fn(str:str)) ¦ #arrE.join(#name) ¦ String.fromCharCode(#int & 511)
    Object.keys(#O).join() ¦ Object.getOwnPropertyNames(#O).join() ¦ String(JSON.stringify(#U)) ¦ String(#O.constructor?.name) ¦ (typeof &prim === "string" ? &prim : #str) ¦ #show(U)
  `),
  bool: list(`
    **(#int #compare #int) ¦ **((#int & 1) === Z) ¦ (&int #compare #edge) ¦ (#num #compare #num) ¦ (#str #compare #str) ¦ (#prim #compare #prim) ¦ (&prim #compare #literal) ¦ (&optint #compare #int) ¦ (#any #compare #any) ¦ (#O #compare #prim) ¦ (#U === #U) ¦ (#optU == #U) ¦ (#U !== #any) ¦ (&U === &U) ¦ Object.is(#U, #U)
    (!#U) ¦ (!#prim) ¦ (!#bool) ¦ (#bool && #bool) ¦ (#bool || #bool) ¦ (#optE == null) ¦ (#optE !== null) ¦ (#optE === undefined) ¦ (typeof #prim === #typeof) ¦ (typeof #any !== #typeof) ¦ (typeof &U == #typeof) ¦ Array.isArray(#any) ¦ Number.isInteger(#prim) ¦ Number.isNaN(#num)
    (#any instanceof #class) ¦ (#O instanceof #class) ¦ (#O.constructor === #class) ¦ (#U instanceof Object) ¦ (#name in #O) ¦ (#name in #dictE) ¦ (#index in #arrE) ¦ Object.hasOwn(#O, #name) ¦ (#O.#key === #F) ¦ !!Object.isFrozen(#O) ¦ (Object.getPrototypeOf(#O) === #class.prototype)
    #arrE.includes(#E) ¦ #arrE.some(#fn(E,int:bool)) ¦ #mapE.has(#K) ¦ #mapE.delete(#K) ¦ #setE.has(#E) ¦ #setE.delete(#E) ¦ (delete #dictE[#name]) ¦ #iterE.next().done
  `),
  prim: list(
    `**#int ¦ #num ¦ #str ¦ #bool ¦ **#literal ¦ #optint ¦ (#prim + #prim) ¦ (#prim || #prim) ¦ (#prim ?? #prim) ¦ (void #U) ¦ #str[#int] ¦ #str.codePointAt(#index) ¦ #typed[#num] ¦ (@prim += #prim) ¦ (#any + #any) ¦ (&prim #compare #literal ? &prim : #prim) ¦ (&prim #compare #prim ? #prim : &prim) ¦ !!(BigInt(#int & 255) * 3n)`,
  ),
  any: list(
    `**#U ¦ **#O ¦ **#prim ¦ #arrE ¦ #any?.#field ¦ #O.#field ¦ #O[#name] ¦ #any?.[#name] ¦ #any?.[#index] ¦ #any?.length ¦ #any?.#field?.#field ¦ #arrE[#prim] ¦ #O[S] ¦ ({ ...#any }) ¦ ({ ...#O, #field: #U, ...#optO }) ¦ ({ [#name]: #U, #field: #any }) ¦ Object.values(#O) ¦ Object.entries(#O) ¦ #iterE.next() ¦ #iterE.return?.(#E) ¦ (yield #Y) ¦ (yield* #iterY) ¦ !!Object.getOwnPropertyDescriptor(#O, #name) ¦ JSON.parse(JSON.stringify([#U])) ¦ !!Reflect.get(#O, #name)`,
  ),
  opt: list(
    `**#E ¦ **null ¦ undefined ¦ **(#bool ? #E : null) ¦ #arrE[#index] ¦ #arrE.pop() ¦ #mapE.get(#K) ¦ #dictE[#name] ¦ (#optU && #E || undefined)`,
  ),
  arr: list(`
    **[#E, #E] ¦ **[#E, #E, #E] ¦ [] ¦ [#E] ¦ [...#T, #E] ¦ [#E, ...#iterE] ¦ [...#setE] ¦ [...#mapE.values()] ¦ !![#E, , #E] ¦ new Array(#int & 3).fill(#E) ¦ !!new Array(#int & 3) ¦ Array.from({ length: #int & 3 }, #fn(prim,int:E)) ¦ Array.from(#iterE) ¦ Object.values(#dictE)
    #T.slice(#small) ¦ #T.concat(#T) ¦ #T.map(#fn(E,int:E)) ¦ #arrU.map(#fn(U:E)) ¦ #T.filter(#fn(E:bool)) ¦ #T.flatMap(#fn(E:T)) ¦ #T.reverse() ¦ #T.toReversed() ¦ #T.splice(#small, 1, #E) ¦ #T.splice(#small) ¦ #T.fill(#E, #small) ¦ #T.copyWithin(#small, #small) ¦ #T.sort(() => 0) ¦ !!Object.freeze(#T) ¦ (await Promise.all([#promiseE, #E]))
  `),
  object: list(
    `**#new ¦ **(#new) ¦ Object.assign(#T, #T) ¦ Object.assign(#T, { #key: #F }) ¦ !!Object.freeze(#new) ¦ !!Object.seal(#T) ¦ !!Object.create(#T) ¦ !!new Proxy(#T, {})`,
  ),
  record: list(
    `({ ...#T }) ¦ ({ ...#T, #key: #F }) ¦ ({ #key: #F, ...#T }) ¦ Object.assign({}, #T) ¦ Object.fromEntries(Object.entries(#T)) ¦ copy({}, #T) ¦ copy(#T, #T) ¦ !!({ __proto__: #T, #key: #F })`,
  ),
  dict: list(
    `**({}) ¦ **({ a: #E, b: #E }) ¦ ({ [#name]: #E }) ¦ ({ c: #E, 1: #E, 0: #E }) ¦ ({ ...#T, [#name]: #E }) ¦ Object.create(null) ¦ Object.assign(#T, #T) ¦ Object.fromEntries(#arrE.map((v, n) => ["k" + n, v]))`,
  ),
  map: list(`**new Map() ¦ **new Map([[#K, #E], [#K, #E]]) ¦ new Map(#T) ¦ **#T.set(#K, #E)`),
  set: list(`**new Set() ¦ **new Set(#arrE) ¦ new Set(#T) ¦ **#T.add(#E)`),
  typed: list(
    `**new #Typed(4) ¦ new #Typed(#int & 7) ¦ **new #Typed([#int, #num, #int]) ¦ new #Typed(#T) ¦ #T.subarray(#small) ¦ #T.slice(#small) ¦ #T.fill(#num)`,
  ),
  iter: list(
    `**#generator(E)() ¦ **#arrE.values() ¦ #setE.values() ¦ #mapE.values() ¦ steps(#arrE) ¦ !!#generator(E)().map(#fn(E:E))`,
  ),
  stream: list(`**#asyncGenerator(E)()`),
  promise: list(
    `**#async(:E)() ¦ #async(U:E)(#U) ¦ **Promise.resolve(#E) ¦ #T.then(#fn(E:E)) ¦ #promiseU.then(#async(U:E)) ¦ #T.finally(#fn(:U)) ¦ new Promise($r => $r(#in(E))) ¦ Promise.race([#T, #T])`,
  ),
};

export const SIMPLE = list(`
  **let $x=U = #U; ¦ **const $x:U = #U; ¦ var $x=U = #U; ¦ let $x=optE; ¦ let $x=int = #int; ¦ **@U = #U; ¦ **log(#show(U)); ¦ **log(#showVariable); ¦ **#call; ¦ #U; ¦ log(#show(prim)); ¦ log(#show(bool)); ¦ log(#show(any));
  @int += #int; ¦ @int++; ¦ @num *= #num; ¦ @str += #str; ¦ [@U, @U] = [#U, #U]; ¦ [@E = #E, ...@arrE] = #arrE; ¦ ({ #key: @F } = #O); ¦ ({ #key: @F = #F, ...@any } = #O); ¦ [@optE, , @optE] = #iterE;
  const { #key: $x:F } = #O; ¦ let { #key: $x=F = #F, ...$r:any } = #O; ¦ const [$x:E = #E, $y:optE] = #arrE; ¦ let [$x=E = #E] = #iterE; ¦ const { [#name]: $x:optE, ...$r:dictE } = #dictE; ¦ const [[$x:U], { a: $y:E }] = [[#U], { a: #E }];
  #O.#key = #F; ¦ &O.#key = #F; ¦ const $x:F = &O.#key; #O.#key = #F; ¦ const $x:optE = &arrE[0]; &arrE[0] = #E; ¦ #O.e = #U; ¦ !!#O[#name] = #U; ¦ !!#O[S] = #U; ¦ !!delete #O.#field; ¦ !!delete #O[#name]; ¦ !!#any.#field = #any; ¦ !!#arrE.e = #U; ¦ !!#getE.e = #U;
  #arrE.push(#E); ¦ &arrE.push(#E, #E); ¦ &arrE.push(...#arrE); ¦ #arrE[#index] = #E; ¦ &arrE[&arrE.length] = #E; ¦ #arrE.length = 0; ¦ #arrE.length = #int & 3; ¦ #arrE.pop(); ¦ !!delete #arrE[#index]; ¦ !!#arrE[#small / 2] = #E; ¦ #typed[#index] = #prim;
  #dictE[#name] = #E; ¦ #dictE[#prim] = #E; ¦ #dictE.#field = #E; ¦ delete #dictE.#field; ¦ #mapE.set(#K, #E); ¦ #mapE.clear(); ¦ #setE.add(#E); ¦ #iterE.return?.(); ¦ !!#iterE.throw?.(#U);
  !!Object.freeze(#O); ¦ !!Object.preventExtensions(#O); ¦ !!Object.defineProperty(#O, "#key", { value: #F, writable: #bool, enumerable: #bool, configurable: true }); ¦ !!Object.defineProperty(#O, "#key", { get: #fn(:F), set: #fn(F:int), configurable: true });
  !!Object.setPrototypeOf(#O, #O); ¦ !!Object.setPrototypeOf(#O, #class.prototype); ¦ !!#class.prototype.#field = #U; ¦ !!delete #class.prototype.#field; ¦ !!#class.#field = #U; ¦ !!Reflect.set(#O, "#key", #F); ¦ !!#patch;
  **if (#bool) #jump ¦ if (#bool && #bool) throw #U; ¦ if (#bool && #bool) throw new Error(#str); ¦ **yield #Y; ¦ **if (#bool) yield #Y; ¦ yield* #iterY; ¦ yield* #arrY; ¦ **await #U; ¦ **const $x:E = await #promiseE; ¦ !!#promiseE.then(#fn(E:int)).catch(caught); ¦ !!using $x = { [Symbol.dispose]: #fn(:U) };
`);

export const COMPOUND = list(`
  **if (#bool) #block ¦ **if (#bool) #block else #block ¦ if (#U) #block else #block ¦ #labeled ¦ #switch ¦ #function ¦ !!#localClass
  { const $x:E = #optE; if ($x != null) #block } ¦ { let $x=prim = #prim; if (typeof $x === #typeof) #block else #block } ¦ { const $x:int = #int; if ($x #compare #edge) #block else #block }
  **for (let $i:int = 0; $i < 3; $i++) #loop ¦ for (let $i:int = #int & 3; $i >= 0; $i--) #loop ¦ for (var $i:int = Z; $i <= 2; $i += 0.5) #loop ¦ for (let $i:int = #edge - 2, $n = 5; $n--; $i++) #loop ¦ for (let $i=int = #int; $i #compare #int && --fuel > 0; $i += #small) #loop
  for (let $x=U = #U, $n = 0; $n < 3; $n++, $x = #in(U)) #loop ¦ for (let $x=U = #U, $y=U = #U, $n = 0; $n < 3; $n++, [$x, $y] = [$y, $x]) #loop ¦ for (let $x=E = #optE; $x && --fuel > 0; $x = #in(optE)) #loop
  for (let $i:int = 0; $i < &arrE.length && --fuel > 0; $i++) { const $x:E = &arrE[$i]; #loop } ¦ for (let $i:int = 0, $n = &arrE.length; $i < $n && --fuel > 0; $i++) { #loop &arrE[$i] = #in(E); } ¦ for (let $i:int = 0; $i < &arrE.length && --fuel > 0; $i++) { #loop @optE = &arrE[$i]; }
  for (let $i:int = 0; $i <= &typed.length && --fuel > 0; $i++) { const $x:int = &typed[$i]; &typed[$i - 1] = #in(int); #loop } ¦ for (let $i:int = 0; $i < 4; $i++) &arrint[$i] = &arrint[#in(int) & 3] + #in(int); ¦ for (let $i:int = 0; $i < &str.length && --fuel > 0; $i++) { const $c:str = &str[$i], $x:int = &str.charCodeAt($i); #loop }
  while (#bool && --fuel > 0) #loop ¦ do #loop while (#bool && --fuel > 0); ¦ for (;;) { if ((fuel -= 20) < 0) break; #loop }
  **for (const $x:E of #arrE) #fueled ¦ for (let $x=E of #iterE) #fueled ¦ for (@E of #arrE) #fueled ¦ for (const [$i:int, $x:E] of #arrE.entries()) #fueled ¦ for (const [$k:K, $x:E] of #mapE) #fueled ¦ for (const $x:E of #setE) #fueled ¦ for (const $c:str of #str) #fueled ¦ for (const $x:int of #typed) #fueled ¦ for (const { #key: $x:F } of #arrO) #fueled
  for (const $k:str in #O) #fueled ¦ for (const $k:str in #arrE) #fueled ¦ for (const $k:str in &dictE) { const $x:optE = &dictE[$k]; #fueled } ¦ for (const $k:str of Object.keys(&O)) { #fueled log(dump(&O[$k])); } ¦ for (const $k in &O) #O[$k] = &O[$k]; ¦ for (const [$k:str, $x:E] of Object.entries(#dictE)) #fueled
  **for await (const $x:E of #streamE) #fueled ¦ for await (const $x:E of [#promiseE, #E]) #fueled ¦ #arrE.forEach(#fn(E,int,arrE:U)); ¦ #mapE.forEach(#fn(E,K:int));
  **try #block catch ($e) { caught($e); #block } ¦ try #block finally #block ¦ try #block catch ($e) { caught($e); #block } finally #block ¦ try { #block if (#bool) fail(#U); #block } catch ($e) { caught($e); #block } ¦ try { #block #jump } finally #block ¦ try { #block throw #U; } catch ($e) { caught($e); if (#bool) throw $e; }
`);
