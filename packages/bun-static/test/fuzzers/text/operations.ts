// What the programs do, by topic. A line is the kind of its result, or "-", and an expression.
// "#kind" is an operand, which may be a literal, an input or another line. ", #kind?" may be left out, with the rest of its list.
// "#1" is the first operand again, and "{{a b}}" is one of those words.

/** How to make an operand of each kind with values.js, and the kinds that may stand in for it. */
export const KINDS: Record<string, string[]> = {
  s: ["text()"],
  c: ["needle()", "short"],
  short: ["short()"],
  i: ["index()", "odd"],
  odd: ["odd()"],
  size: ["size()"],
  few: ["below(12) - 1"],
  n: ["number()", "int"],
  int: ["int32()"],
  radix: ["rarely(2) ? pick([2, 8, 10, 16, 32, 36]) : below(39)", "odd"],
  digits: ["rarely(5) ? below(104) - 1 : below(22)", "odd"],
  code: ["character(below(13)).codePointAt(0)", "odd"],
  flag: ["rarely(2)"],
  numeral: ["numeral()"],
  b: ["bigint()"],
  shift: ["BigInt(rarely(2) ? 32 * below(8) + below(3) - 1 : below(400) - 100)"],
  width: ["rarely(2) ? 32 * below(6) + below(3) - 1 : below(200)"],
  json: ["json()", "bad"],
  bad: ["badJson()"],
  t: ["time()"],
  f: ["field()", "odd"],
  date: ["dateText()"],
  bytes: ["bytes()"],
  escaped: ["escaped()"],
  base64: ["base64()"],
  hex: ["hex()"],
  enc: ["encoding()"],
  url: ["url()"],
  relative: ["relativeUrl()", "url"],
  piece: ["urlPiece()"],
  query: ["query()"],
  key: ['word("a|b|a b|c||\\ud800|\\xe9")', "short"],
  ansi: ["ansi()", "s"],
  directives: ['short() + word("%s|%d|%i|%f|%j|%o|%O|%c|%%|%") + short() + word("%s|%d|%i|%f|%j|%%|")'],
  letter: ["cased()"],
  alike: ["alike()"],
  // Of many changes of TZ, the engine only gets the first and the last, so an invalid one keeps another zone.
  place: ['word("UTC|Asia/Tokyo|America/New_York|Asia/Calcutta|Europe/London|Etc/GMT+5")'],
  to: ["template()"],
  locale: [
    'word(rarely(9) ? "en_US||x|EN-gb|de-u-co-phonebk|en-u-kn|th-u-nu-thai|ja-u-ca-japanese|und|zz|en-u-hc-h23" : rarely(3) ? "fa|th|he|ko|zh|zh-Hant-HK|pt-BR|pl|cs|da|nb|no|fi|vi|bn|my|ne|mr|az|az-AZ|sr-Latn|de-CH|fr-CA|es-419|ar-SA|ps|cy|ga|iw|tl|sh|en-IN|en-AU|en-150|en-US-posix|en-ZZ|tr-TR|ca-valencia|kok|uk|id|it|nl" : "en|en-US|en-US|en-GB|de|fr|ja|tr|sv|ar-EG|hi-IN|lt|el|ru|zh-TW|es|en-CA")',
  ],
  zone: [
    'word("UTC|utc|Asia/Tokyo|America/New_York|Asia/Kolkata|Asia/Calcutta|europe/london|Etc/GMT+5|+05:30|GMT|Nope")',
  ],
};

/** Each option is a name and its values. */
export const OPTIONS: Record<string, string> = {
  collator:
    "sensitivity base accent case variant; numeric true false; caseFirst upper lower false; ignorePunctuation true; usage sort search",
  format:
    "style decimal percent currency unit; currency USD JPY eur; unit byte kilometer-per-hour second; unitDisplay short long narrow; notation compact scientific engineering standard; compactDisplay long short; minimumFractionDigits 0 1 2 5; maximumFractionDigits 0 1 2 20; maximumSignificantDigits 1 3 21; minimumSignificantDigits 1 4; minimumIntegerDigits 2 5; useGrouping true false min2 always; signDisplay always never exceptZero negative; currencyDisplay code name narrowSymbol; currencySign accounting; roundingMode ceil halfEven trunc; trailingZeroDisplay stripIfInteger",
  clock:
    "year numeric 2-digit; month numeric 2-digit long short narrow; day numeric 2-digit; weekday long short; hour numeric 2-digit; minute numeric 2-digit; second numeric 2-digit; hour12 true false; hourCycle h11 h12 h23 h24; timeZone #zone; timeZoneName short long shortOffset longGeneric; era short; dateStyle full long medium short; timeStyle full long medium short; fractionalSecondDigits 1 3; dayPeriod short",
  ago: "numeric auto always; style long short narrow",
  plural: "type ordinal cardinal; minimumFractionDigits 0 2; maximumFractionDigits 0 2",
  list: "type conjunction disjunction unit; style long short narrow",
  segments: "granularity grapheme word sentence",
  decoder: "fatal true false; ignoreBOM true false",
  measure: "countAnsiEscapeCodes true false; ambiguousIsNarrow true false",
  wrap: "hard true false; wordWrap true false; trim true false; ambiguousIsNarrow false",
  from64: "alphabet base64 base64url; lastChunkHandling loose strict stop-before-partial",
  to64: "alphabet base64 base64url; omitPadding true false",
};

const URL_PARTS = "href protocol username password host hostname port pathname search hash";
const partsOf = `[${`${URL_PARTS} origin`.split(" ").map(name => "u." + name)}, "" + u.searchParams]`;
const FIELDS = "FullYear Month Date Hours Minutes Seconds Milliseconds";
const change = "p.{{append(#key,#short) set(#key,#short) delete(#key) delete(#key,'1') sort()}}";

export const OPERATIONS: Record<string, string> = {
  strings: `
s #s + #s
s #s + #short + #s + #n
s #short + #s + #1 + #2
s #s.concat(#c, #odd?, #s?)
s #s.{{slice substring substr}}(#i, #i?)
s #s.{{trim trimStart trimEnd trimLeft trimRight}}()
s #s.{{toUpperCase toLowerCase toLocaleLowerCase toLocaleUpperCase}}()
s #s.{{padStart padEnd}}(#size, #c?)
s #short.{{padStart padEnd}}(#few, {{#odd #short #s}})
s #s.repeat(#few)
s #short.repeat(#size)
s #s.normalize({{"NFC" "NFD" "NFKC" "NFKD" undefined "nfc"}})
s #s.toWellFormed()
s #s.charAt(#i)
s #s.{{replace replaceAll}}(#c, {{#to #short #odd}})
s #s.{{replace replaceAll}}(#c, (m, at, all) => m + at + all.length + #short)
s #s.split(#c).join(#short)
s [#s, #s, #short, {{#odd #n #s [#s,#short]}}].join({{#short #s undefined ""}})
s [...#s].reverse().join("")
s String.{{fromCharCode fromCodePoint}}(#code, #code?, #code?)
s String.fromCharCode{{(... .apply(null,}}#bytes)
s String.fromCodePoint(...Array.from(#s, c => c.codePointAt(0)))
s String.raw({ raw: [#s, #short, "x"] }, #odd, #s?)
s RegExp.escape(#s)
s #s.{{anchor link bold sub}}(#c)
- (o => [o.length, o[#i], #i in o, o == #1, o.slice(#i), Object.keys(o).length])(new String(#s))
- Array.prototype.{{indexOf join slice includes}}.call(#short, #c?)
i #s.{{indexOf lastIndexOf}}(#c, #i?)
i #s.length
- #s.{{includes startsWith endsWith}}(#c, #i?)
- #s.{{includes startsWith endsWith indexOf split}}(#odd)
- #s.{{at charCodeAt codePointAt}}(#i)
- #s[#i]
- #s[#i] {{=== !== < >= ==}} {{#c #1[0] "a" "\\u3042"}}
- #s.charCodeAt(#i) {{=== !== < >= + | &}} {{97 0 #code}}
- #s.split(#c, {{#few #odd}}?)
- #s.split(#c){{[0] [1] .length .pop() .at(-1)}}
- #s.isWellFormed()
- #s {{=== !== == < <= > >=}} #c
- #s.{{slice substring substr}}(#i, #i?) {{=== !==}} #c
- [#s, #c, #c, #c, #short].sort()
- new Set([#s, #c, #c, stored(#1)]).size
- new Map([[#s, 1], [#c, 2]]).get(stored({{#1 #2}}))
- ((o, k) => ((o[k] = 1), (o[#c] = 2), [o[stored(k)], ...Object.keys(o)]))({}, {{#s #numeral}})
- [#s, #c, #c].{{indexOf includes lastIndexOf}}(stored({{#1 #2}}))
- (s => { switch (s) { case "a": return 1; case "ab": return 2; case "\\u3042": return 3; case "": return 4; case "\\xff": return 5; case #short: return 6; } })({{#short #s[0] #s.slice(0,2) #s.toLowerCase()}})
- (s => { let n = 0; for (const c of s) n = (n * 31 + c.length + c.codePointAt(0)) | 0; return n; })(#s)
- (([a, b, ...rest]) => [a, b, rest.length])(#s)
- Object.{{keys values entries}}(#short)`,
  numbers: `
numeral {{String ""+}}(#n)
numeral #n.toString(#radix)
numeral #n.{{toFixed toPrecision toExponential}}(#digits?)
numeral (#int >>> 0).toString(#radix).padStart(#few, "0")
numeral (#int {{* + - / %}} #int) + ""
n {{Number + - parseFloat parseInt Number.parseFloat}}(#numeral)
n parseInt({{#numeral #numeral #s #n #odd}}, #radix?)
n parseFloat({{#n #odd #s}})
n #numeral {{* - | >>> %}} {{1 0 #numeral}}
- #numeral {{== < >= !=}} {{#n #odd +#1}}
- {{isNaN isFinite}}(#numeral)
- [#n, #n, #int].{{join sort toString}}()
- JSON.stringify([#n, { a: #n }])
- Object.keys({ [#n]: 1, [#numeral]: 2, [#int]: 3 })
- #n.toLocaleString()
- [1, 2, 3][#numeral]`,
  bigints: `
b #b {{+ - * / % & | ^}} #b
b (#b * #b + #b) {{/ %}} {{#1 #2}}
b #b {{* / % - ^}} #1
b {{- ~}}(#b)
b #b {{<< >>}} #shift
b #b ** BigInt(#few)
b BigInt(#few % 2) ** #b
b 0n {{<< >>}} #b
b #b >> (#b ** 2n)
b BigInt.{{asIntN asUintN}}(#width, #b)
b BigInt({{#n #numeral #numeral #odd #flag}})
b (x => (x{{++ --}}, x {{+= -= *= ^= &=}} #b, x))(#b)
b ((x, y) => { for (let n = 0; n < 9; n++) x = (x {{* + ^}} y + BigInt(n)) {{&0xffffffffffffffffn &0xffffffffn %1000000007n >>3n}}; return x; })(#b, #b)
b new {{BigInt64Array BigUint64Array}}([#b, #b, #b]).sort()[1]
b (v => (v.{{setBigInt64 setBigUint64}}(1, #b, #flag), v.{{getBigInt64 getBigUint64}}(#few, #flag)))(new DataView(new ArrayBuffer(16)))
n Number(#b)
numeral #b.toString(#radix?)
numeral #b + ""
- #b {{== === != < <= > >=}} {{#b #n #numeral Number(#1) Number(#1)+0.5 String(#1) #1+0n #odd}}
- {{#n #numeral}} {{== < >=}} #b
- #b {{+ * >>>}} {{#odd #b}}
- [!#b, #b ? 1 : 0, Object.is(#1, #2), new Set([#1, #2, #1 * 1n]).size, [#1].{{includes indexOf}}(#1 - 0n)]
- #b.toLocaleString()`,
  json: `
json JSON.stringify(JSON.parse(#json))
json JSON.stringify(JSON.parse({{#bad #numeral #odd}}))
json JSON.stringify(JSON.parse(#json), null, {{#few #odd 2 #short #s}})
json JSON.stringify(#s)
json JSON.stringify({ [#s]: #s, a: [#n, #odd, #s], b: #odd, c: { d: [], e: {} }, f() {} }, null, #few?)
json JSON.stringify([#s, { toJSON: key => JSON.stringify([key, #s]) + [#s, #n].join() }, #s])
json JSON.stringify([new String(#s), new Number(#n), new Boolean(#flag), new Date(#t), #bytes, , new Map()], null, new {{Number(#few) String(#short)}})
json JSON.stringify([#s, { get a() { try { return JSON.stringify([#s, { toJSON() { throw 1; } }]); } catch { return #s; } } }, #short])
json JSON.stringify(Array.from({ length: #size % 300 }, (_, n) => (n === #few ? #s : #s)))
json JSON.stringify([JSON.rawJSON({{#numeral #json}}), #s])
- JSON.stringify(JSON.parse(#json), ["a", 1, "b", "a", "__proto__", "length", #short, 0], #few?)
- JSON.stringify(JSON.parse(#json), (k, v) => (typeof v === "{{string number boolean}}" ? {{k+v undefined #odd typeof(k)}} : v), #few?)
- JSON.stringify(JSON.parse(#json, (k, v) => (typeof v === "{{string number object}}" && k ? {{k undefined #odd [v] typeof(k)}} : v)))
- JSON.stringify(JSON.parse(#json, function (k, v) { if (k === "0" || k === "a") {{this[1]=[7] this.b=k delete(this[1]) delete(this.b) Array.isArray(this)&&this.pop()}}; return v; }))
- JSON.stringify(JSON.parse(#json, (k, v, context) => context.source ?? v))
- Object.keys(JSON.parse(#json) ?? {})
- (o => [o?.a, o?.b, o?.[0], o?.[1], o?.length, o?.index, o?.[""], o?.[4294967295]].map(x => JSON.stringify(x)))(JSON.parse(#json))
- JSON.stringify({ a: 1, ...JSON.parse(#json), 1: 2 })
- (o => (o && typeof o === "object" && (delete o.a, delete o[0], (o[#few] = #odd), (o.a = {{#s o [o]}})), JSON.stringify(o)))(JSON.parse(#json))
- JSON.parse(JSON.stringify(#s)) === #1`,
  dates: `
t {{Date.parse +new\tDate}}(#date)
t {{Date.UTC +new\tDate}}(#f, #f?, #f?, #f?, #f?, #f?, #f?)
t +new Date(1970 + #few * 6, {{2 9 10 3}}, #digits, #few, #few * 10)
t new Date(#t).set{{UTC \t}}{{${FIELDS}}}(#f?, #f?, #f?, #f?)
t new Date(#t).{{setTime setYear}}({{#f #t}})
t +new Date({{#odd #numeral new\tDate(#t)}})
t Date.parse(new Date(#t).{{toString toUTCString toISOString toDateString}}())
date new Date(#t).{{toString toISOString toJSON toUTCString toDateString toTimeString}}()
- (d => [${`${FIELDS} Day`.split(" ").map(name => `d.get${name}(), d.getUTC${name}()`)}, d.getTimezoneOffset(), d.getYear()])(new Date(#t))
- (d => [d.getHours(), d.setDate(d.getDate() + #few), d.getHours(), d.setMinutes(d.getMinutes()), d.getTimezoneOffset()])(new Date(#t))
- (d => d.set{{UTC \t}}{{${FIELDS}}}({ valueOf: () => (d.setTime(#t), #f) }) + " " + d.getTime())(new Date(#t))
- new Date(#t) {{+ - < ==}} {{1 new\tDate(#t) #date}}
- JSON.stringify({ at: new Date(#t) })
- (d => [+d, "" + d, JSON.stringify(d), +new Date(d), d.getDay(), d.toLocaleDateString("en-GB"), new Intl.DateTimeFormat().format(d)])(new (class extends Date { {{valueOf toString toISOString getTime other}}() { return 5; } })(#t))
- new Date(#t).{{toLocaleString toLocaleDateString toLocaleTimeString}}()`,
  // Bun keeps formatters of the zone before, so these have no toLocaleString.
  zones: `
- (d => [d.getHours(), (process.env.TZ = #place), d.getHours(), "" + d, +new Date(2020, #few), Date.parse(#date)])(new Date(#t))
- [{{process.env Bun.env}}.TZ = #place, new Date(#t).{{getTimezoneOffset() toTimeString() setHours(#few)}}]
- [Object.assign(process.env, { TZ: #place }).TZ, new Date(#t).getTimezoneOffset(), delete process.env.TZ, new Date(#2).getTimezoneOffset()]
- (f => [process.env.TZ = #place, f.{{format(#t) formatRange(0,1e9) resolvedOptions().timeZone}}])(new Intl.DateTimeFormat("en", { hour: "numeric" }))
- [process.env.TZ = #place, new Intl.DateTimeFormat().resolvedOptions().timeZone]`,
  folding: `
- {{/^(.+)\\1$/i /^(.+)\\1$/iu /(?<=^\\1(.))$/i}}.test(#letter + #alike)
- new RegExp({{"" "^x|" "(?:)"}} + #letter + {{"" "+" "{1}$"}}, {{"i" "iu" "iv"}}).test(#alike)
- new RegExp({{"[" "[^" "[a-" "[^\\\\0-" "[\\\\W"}} + #letter + "]", {{"i" "iu" "iv"}}).test(#alike)
- /{{\\w \\W [^\\W] \\b \\p{Lu}+ \\P{Ll}+ [^\\P{Lu}] [^\\p{Lt}] [a-z] [\\xe0-\\xff] [^\\u0370-\\u03a9]}}/{{i iu iv u}}.test(#letter)
- (#letter + #alike).{{toUpperCase() toLowerCase() toLocaleUpperCase(#locale) toLocaleLowerCase(#locale) normalize("NFKD")}}`,
  objects: `
- JSON.stringify(#value)
- JSON.stringify([#s, { toJSON: disturb }, #tree, { get a() { return disturb(); } }, #s])
- [#s, { toString: disturb }, #tree, #s].join(#short)
- (s => s.{{replace replaceAll}}({{/(a)|(?<b>b)/g "a"}}, (...all) => ((s {{= +=}} "x" + disturb()), { toString: () => all[1] + "" + disturb() })) + s)(#short + "ab")
- (s => s.{{concat indexOf padEnd split slice localeCompare}}({ toString: () => ((s {{= +=}} "x" + disturb()), "2") }) + s)(#s + #short)
- (b => b.{{indexOf( fill( write("abc", toString("hex", subarray( writeUInt8( copy(Buffer.alloc(4), readUInt8(}}{ valueOf: () => (b.buffer.transfer(), disturb(), 1) }))(Buffer.from(new ArrayBuffer(64)))
- JSON.stringify(#value, null, {{1 "\\t"}})
- JSON.stringify(#value, function (k, v) { return note(k + typeof v + typeof this[k] + (this === root)), v; })
- JSON.stringify(#value, (seen => (k, v) => (typeof v === "bigint" ? "" + v : v instanceof Map ? [...v] : v && typeof v === "object" ? (seen.has(v) ? "again" : (seen.add(v), v)) : v))(new {{Set WeakSet}}()))
- JSON.stringify(#value, (left => (k, v) => (left-- > 0 ? v : "cut"))(#few))
- JSON.stringify(#value, ["a", "b", 0, "message", "length", "size"])
- JSON.stringify({ a: 1, 0: 2, b: { a: 3 } }, #value, #value?)
- JSON.stringify(JSON.parse('[0,[1,2],{"a":3}]', function (k, v) { if (v === 0 && k === "0" && !root) this[1] = #tree; return note(k + typeof v), v; }))
- JSON.stringify(JSON.parse('{"a":0,"b":[1],"c":2}', function (k, v) { if (k === "a") Object.{{freeze seal preventExtensions}}(this); return k ? {{undefined 7}} : v; }))
- {{String ""+ Number BigInt +new\tDate encodeURIComponent parseInt}}(#value)
- [#value, #value].{{join toString toLocaleString}}()
- Buffer.{{from from concat byteLength isBuffer}}(#value)
- Buffer.alloc(3, #value)
- "" + new URLSearchParams(#value)
- new TextDecoder().decode(#value)
- String.raw({ raw: #value }, 1, 2)`,
  intl: `
- #s.localeCompare(#c)
- #short.localeCompare(#short, {{undefined #locale}}?, #collator?)
- {{#s #numeral}}.localeCompare({{#c #1.toUpperCase() #numeral}}, {{undefined #locale}}, #collator?)
- [#short, #numeral, #c, #short, #s, #c].sort(new Intl.Collator({{undefined #locale}}, #collator?).compare)
- #s.{{toLocaleLowerCase toLocaleUpperCase}}({{#locale [#locale]}})
- {{#n #n #b}}.toLocaleString({{undefined #locale}}, #format?)
- new Intl.NumberFormat({{undefined #locale [#locale,#locale]}}, #format?).format({{#n #n #odd #b #numeral}})
- JSON.stringify(new Intl.NumberFormat(#locale, #format).{{formatToParts(#n) resolvedOptions()}})
- new Date(#t).{{toLocaleString toLocaleDateString toLocaleTimeString}}({{undefined #locale []}}, #clock?)
- {{new\tIntl Intl}}.DateTimeFormat({{undefined #locale}}, #clock?).format({{#t new\tDate(#t)}})
- JSON.stringify(new Intl.DateTimeFormat({{undefined #locale}}, #clock).{{formatToParts(#t) resolvedOptions()}})
- new Intl.RelativeTimeFormat(#locale, #ago?).format({{#n #few -#few}}, "{{day days second year quarter week hours x}}")
- new Intl.PluralRules(#locale, #plural?).select({{#n #few #digits}})
- new Intl.ListFormat(#locale, #list?).format([#short, #short?, #s?, "i"])
- JSON.stringify(new Intl.{{Collator(#locale,#collator) PluralRules(#locale,#plural) ListFormat(#locale,#list) RelativeTimeFormat(#locale,#ago) Segmenter(#locale,#segments)}}.resolvedOptions())
- Array.from(new Intl.Segmenter({{undefined #locale}}?, #segments?).segment({{#s #ansi}}), x => x.index + x.segment + x.isWordLike)
- JSON.stringify(new Intl.Segmenter("en", #segments).segment(#s).containing(#i))
- Intl.{{getCanonicalLocales Collator.supportedLocalesOf DateTimeFormat.supportedLocalesOf}}({{#locale [#locale,#locale]}})
- JSON.stringify(new Intl.{{NumberFormat DateTimeFormat Collator Segmenter}}({{undefined #locale}}).resolvedOptions())
- new Intl.ListFormat({{"en" #locale}}, #list?).format({{[] [#short] [#short,#short] new\tSet([#short,#short]) #short}})
- (l => [l.language, l.region, l.baseName, "" + l])(new Intl.Locale(#locale))`,
  codecs: `
escaped {{encodeURI encodeURIComponent escape}}({{#s #s #odd}})
s {{decodeURI decodeURIComponent unescape}}(#escaped)
base64 btoa(#s)
s atob(#base64)
bytes new TextEncoder().encode({{#s #s #odd}})
s new TextDecoder().decode(#bytes{{\t \t .buffer .subarray(#i)}})
s new TextDecoder("{{utf-8 utf8 UTF-8 utf-16le utf-16be latin1 ascii}}", #decoder?).decode(#bytes)
s new TextDecoder().decode(new {{DataView Uint16Array Int8Array}}(#bytes.buffer, 2, #few))
- ((d, b) => Array.from({ length: 9 }, () => { const n = below(5), piece = b.subarray(0, n); b = b.subarray(n); try { return d.decode(piece, { stream: !rarely(5) }); } catch (e) { return e.code; } }).concat(d.decode()))(new TextDecoder("{{utf-8 utf-8 utf-16le}}", #decoder), #bytes)
- (b => [JSON.stringify(new TextEncoder().encodeInto(#s, b.subarray(1, -1))), show(b)])(new Uint8Array(#size))
- ((d, b) => Array.from({ length: 9 }, () => { const n = below(6), piece = b.subarray(0, n); b = b.subarray(n); return rarely(6) ? d.end(piece) : d.write(piece); }).concat(d.end()))(new StringDecoder(#enc), Buffer.from(#bytes))
bytes Uint8Array.fromBase64(#base64, #from64?)
bytes Uint8Array.fromHex(#hex)
base64 #bytes.toBase64(#to64?)
hex #bytes.toHex()
- (b => [JSON.stringify(b.{{setFromHex(#hex) setFromBase64(#base64,#from64)}}), show(b)])(new Uint8Array(#size))`,
  buffers: `
bytes Buffer.from({{#s #s #base64 #hex}}, #enc?)
bytes Buffer.from(#base64, "{{base64 base64url}}")
bytes Buffer.from(#hex, "hex")
bytes Buffer.from(#bytes.buffer, #i?, #i?)
bytes Buffer.from({{[#n,#odd,#int] new\tFloat64Array([#n,#n]) new\tUint16Array([#int]) Buffer.from(#bytes).toJSON()}})
bytes Buffer.alloc(#size, {{#short #n #bytes #hex #odd}}?, #enc?)
bytes Buffer.concat([#bytes, #bytes?, #bytes?], {{#size #few}}?)
bytes Buffer.from(#bytes).{{slice subarray}}(#i?, #i?)
bytes Buffer.from(#bytes).fill({{#short #n #bytes #hex}}, {{#i #i #enc}}?, {{#i #i #enc}}?, #enc?)
bytes Buffer.from(#bytes).{{swap16 swap32 swap64 reverse}}()
s Buffer.from(#bytes).toString(#enc?, #i?, #i?)
s Buffer.from(#bytes).{{utf8 latin1 hex base64 ascii ucs2}}Slice(#i?, #i?)
- Buffer.byteLength({{#s #s #base64 #hex #bytes}}, #enc?)
- (b => [b.write({{#short #s #base64 #hex}}, {{#i #few #enc}}?, {{#i #few #enc}}?, #enc?), show(b)])(Buffer.from(#bytes))
- (b => [b.{{utf8 latin1 hex base64 ascii ucs2}}Write({{#s #base64 #hex}}, #few?, #few?), show(b)])(Buffer.from(#bytes))
- ((a, b) => [a.copy({{a b b a.subarray(1)}}, #i?, #i?, #i?), show(a), show(b)])(Buffer.from(#bytes), Buffer.from(#bytes))
- Buffer.from(#bytes).{{indexOf lastIndexOf includes}}({{#c #code #n #1.slice(#few,#few) #hex #short}}, {{#i #i #enc}}?, #enc?)
- Buffer.from(#s, #enc).{{indexOf lastIndexOf}}(#c, #i, #2)
- Buffer.from(#bytes).{{compare equals}}({{#bytes #1 #1.slice(0,#i)}}, #i?, #i?, #i?, #i?)
- Buffer.compare(#bytes, {{#bytes #1.slice(0,#i)}})
- Buffer.from(#bytes).read{{Int16 UInt16 Uint16 Int32 UInt32 Float Double BigInt64 BigUInt64}}{{LE BE}}(#i?)
- Buffer.from(#bytes).read{{Int8 UInt8 IntLE IntBE UIntLE UIntBE}}(#i, #few)
- (b => [b.write{{Int16 UInt16 Int32 UInt32}}{{LE BE}}({{#n #int #odd}}, #i?), show(b)])(Buffer.from(#bytes))
- (b => [b.write{{Float Double}}{{LE BE}}(#n || 0, #i?), show(b)])(Buffer.from(#bytes))
- (b => [b.write{{Int8 UInt8 IntLE IntBE UIntLE UIntBE}}({{#n #int #few}}, #i, #few), show(b)])(Buffer.from(#bytes))
- (b => [b.writeBig{{Int64 UInt64}}{{LE BE}}(#b, #few?), show(b)])(Buffer.alloc(16))
- {{isUtf8 isAscii}}(#bytes)
- Buffer.isEncoding(#enc)`,
  urls: `
- (u => ${partsOf})(new URL(#url))
- (u => ${partsOf})(new URL(#relative, {{#url new\tURL(#url) "http://a/b/c?d"}}))
- (u => ({{0 u.searchParams}}, (u.{{${URL_PARTS}}} = {{#piece #piece #piece #odd #url ""}}), ${partsOf}))(new URL(#url))
- ((u, p = u.searchParams) => (${change}, {{0 u.search=#query u.href=#url u.hash=#piece}}, ${change}, ${partsOf}))(new URL(#url))
url new URL(#relative, #url).{{href toString() toJSON()}}
- [URL.canParse(#relative, #url?), URL.parse(#url)?.href]
query "" + new URLSearchParams({{#query #query #s #odd [[#key,#s],[#key,#n]] {[#key]:#s,[#key]:#odd}\t}})
- (p => (${change}, ${change}, [p.size, p.get(#key), p.has(#key, {{"1" undefined}}?), "" + p, ...p.getAll(#key), ...p.{{keys values}}()]))(new URLSearchParams(#query))
- ((p, out) => { for (const [k, v] of p) if (out.push(k, v) < 6) ${change}; return out; })(new URLSearchParams(#query), [])
- ((p, out) => (p.forEach((v, k) => out.push(k, v) < 6 && ${change}), out))(new URLSearchParams(#query), [])
- fileURLToPath({{#url "file:///"+#relative new\tURL("file:///"+#relative)}})
- JSON.stringify(legacy.parse(#relative, #flag, #flag))
- legacy.{{resolve(#url,#relative) format(new\tURL(#url),{auth:#flag,unicode:#flag}) domainToASCII(#piece) domainToUnicode(#piece)}}
- (u => [u.twice(), u instanceof URL, JSON.stringify(u)])(new (class extends URL { twice() { return this.host + super.href; } })(#url))
- ((u, other) => Array.from({ length: 6 }, () => { const [name, value] = [word("protocol|username|password|host|hostname|port|pathname|hash|search"), rarely(3) ? tangled() : urlPiece()]; note(name + show(value)); u[name] = value; return [other.host, u.href, u.host, u.pathname, u.origin].join(" "); }))(new URL(#url), new URL("http://other/"))
- ((u, other) => [u.href, u.host, u.pathname, u.search, u.hash, u.origin])(new URL(#relative, #url), new URL("http://other/"))
- Array.from({ length: 20 }, () => { const u = URL.parse(word("http:|http://|file:|file://|a:|a://|blob:|") + tangled(), word("http://h/a/b|file:///C:/a|file://h/a|a:/b/c|a://h")); if (u && rarely(3)) u.searchParams.delete("a"); return u && [u.href, new URL("http://other/").host, u.host, u.pathname, u.origin].join(" "); })
- JSON.stringify(new URLSearchParams({{#query #escaped}}))
- pathToFileURL("/" + {{#relative #s}}).href`,
  terminals: `
- Bun.stringWidth({{#ansi #ansi #odd}}, #measure?)
ansi {{Bun.stripANSI stripVTControlCharacters}}(#ansi)
ansi Bun.wrapAnsi(#ansi, {{#few #digits}}, #wrap?)
ansi Bun.sliceAnsi(#ansi, #i?, #i?, #short?)
ansi Bun.escapeHTML({{#s #odd}})
- JSON.stringify(Bun.diff({{#s #ansi}}, {{#c mutated(#1,1,"\\na")}}))
- styleText({{"red" ["bold","dim"] "none" #short}}, #ansi, { validateStream: false })
- inspect({{#s [#s,#n] {[#short]:#s}\t #b Buffer.from(#bytes) new\tDate(#t)}})
- utilFormat(#directives, {{#s #odd #numeral #b}}?, {{#n #short #numeral}}?, #odd?)
- Bun.hash{{\t .crc32 .wyhash .xxHash64}}({{#s #bytes}})`,
};

/** "@" is another of these. */
export const OBJECTS = `
{ a: @, b: @ }
{ b: @, 1: @, [Symbol.for("s")]: 1, [#short]: @ }
[@, @]
[@, , @]
[["a", @], [@, @]]
{ length: {{2 "2" 1.5 -1 null}}, 0: @, 1: @ }
{ type: "Buffer", data: @ }
{ buffer: @ }
Object.assign([@], { a: @, {{1 3 5000 140000}}: @ })
Object.assign(Object.create({{null {a:1,c:2}\t}}), { a: @, b: @ })
Object.create({ a: @, toJSON: {{undefined 1 key=>key}} })
Object.defineProperty({ a: @ }, "b", { value: @, enumerable: {{true false}} })
Object.defineProperty([1, 2, 3], 1, { get() { return {{this.pop() this.push(1)}}, @; } })
Object.freeze([@])
new (class { a = @; b; get c() { return 1; } constructor() { if (rarely(2)) this.d = @; } })()
new (class extends {{Array Map Error Uint8Array}} { a = @; })()
{ a: @, toJSON(key) { return note(typeof key + key), {{this this.a [this.a] this.none}}; } }
{ get a() { return note("a"), {{delete\tthis.b this.b=2 this.c=3}}, @; }, b: @ }
{ __proto__: { b: "above" }, get a() { return delete this.b; }, b: @ }
{ __proto__: null, {{valueOf toString [Symbol.toPrimitive]}}: Object.assign(() => (@), { toString: () => "f" }) }
Object.assign(function (x) {}, { toString: () => "f", {{toJSON a}}: Object.assign(() => (@), { toString: () => "f" }) })
(function () { return arguments; })(@, @)
new Proxy({{[@,@] {a:@,b:@}\t}}, {})
new Proxy({{[@,@] {a:@,b:@}\t}}, { get: (o, k) => (typeof k === "string" && /^\\w$/.test(k) && note(k), o[k]) })
new {{Map([["a",@]]) Set([@])}}
Object.assign({{new\tError("e") /a/ new\tDate(#t) Object(1) Object("ab") Object(false) Object(2n) new\tUint8Array(2) Promise.resolve()}}, { a: @ })
{{Buffer.from("ab") new\tFloat64Array([1.5,300]) new\tBigInt64Array(1) new\tArrayBuffer(2) new\tSharedArrayBuffer(2) new\tDataView(new\tArrayBuffer(2)) [Buffer.from("a"),new\tUint8Array(1)]}}
(u => (u.buffer.transfer(), {{u [u] u.buffer}}))(new Uint8Array(2))
{{new\tURL("http://a/b") new\tURLSearchParams("a=1") new\tTextDecoder() new\tHeaders({a:"b"}) Math /(?<a>b)/.exec("ab") [1].values() Object(Symbol.iterator)}}
deserialize(serialize({{[1,[2]] {a:[1],b:#short} new\tDate(#t) Object(1) #bytes}}))
(o => ((o[0] = {{o [o] {a:[o]}\t}}), o))({{[1] {a:1} new\tProxy([1],{}) new\tProxy({},{}) deserialize(serialize([1])) Object.assign([1],{5000:1})}}) // cycle
(o => [o, o, { o }])(@)`;

export const STRANGE_PATTERNS = [
  "new (class extends RegExp {})(#r)",
  'new (class extends RegExp { exec(s) { return note("exec" + this.lastIndex), super.exec(s); } })(#r)',
  "new (class extends RegExp { get {{global sticky unicode}}() { return false; } static get [Symbol.species]() { return RegExp; } })(#r)",
  "Object.{{freeze seal preventExtensions}}(#r)",
  'Object.defineProperty(#r, "lastIndex", { value: {{0 1}}, writable: false })',
  'Object.assign(#r, { lastIndex: {{odd() "1" -0 2**53 1n {valueOf:()=>(note("index"),1)}\t}} })',
  "Object.assign(#r, { exec(s) { const m = RegExp.prototype.exec.call(this, s); if (m) {{m.index=odd() m[1]=odd() m.groups={n0:odd()} m.length=1}}; return m; } })",
  "Object.assign(#r, { [Symbol.{{match replace split search matchAll}}]: {{undefined false s=>[s]}} })",
  "/x/.compile(#r)",
  "structuredClone(#r)",
  'RegExp(#r, {{undefined "g" "gy" ["i"] null "gg"}})',
  "#r.source",
];

/** "r" is the pattern and "s" the text. */
export const MATCHING = [
  "[r.test(s), r.lastIndex, r.test(s), r.lastIndex]",
  "[described(r.exec(s)), r.lastIndex, described(r.exec(s))]",
  "[described(s.match(r)), r.lastIndex]",
  "Array.from(s.matchAll(r), described)",
  "[s.search(r), r.lastIndex]",
  "s.split(r, #few?)",
  "[s.{{replace replace replaceAll}}(r, #to), r.lastIndex]",
  "s.replace(r, (...all) => JSON.stringify(all.filter(x => x !== s)))",
  '[s.replace(r, (m, a, b) => m.replace(/(a)|./g, "$1$1") + typeof a + typeof b + r.lastIndex), r.lastIndex]',
  "[r.source, r.flags, described(new RegExp(r, r.flags.replace(/y|$/, y => (y ? '' : 'y'))).exec(s))]",
  "r.exec(s)?.{{[0] [1] index length groups?.n0}}",
  '(/()/.test(""), {{r.test(s) s.match(r) s.replace(r,"") s.search(r)}}, [RegExp.$1, RegExp.$2, RegExp.lastMatch, RegExp.lastParen, RegExp.leftContext, RegExp.rightContext])',
];
