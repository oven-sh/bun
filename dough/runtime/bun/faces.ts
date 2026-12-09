import { UNUSED } from "./asks.ts";
import { Access, callsBack, endOfBody, fits, Heap, piecesIn, Translation } from "../../compiler/translation.ts";

// Writes the module by which the stubs of a guest come in, from what compiler/sketch.ts says: functions and accessors that Bun can compile in place.

const VIEWS: Record<string, [string, number]> = { f64: ["F64", 3], i32: ["I32", 2], u32: ["U32", 2], i16: ["I16", 1], u16: ["U16", 1], i8: ["I8", 0], u8: ["U8", 0], bool: ["U8", 0] };

const FROM_BRIDGE = "F64, I32, U32, I16, U16, I8, U8, HAS_FAILED, Likes, Same, Typed, admit, equippers, fail, faceAt, fill, isAdaptable, isUsual, kept, leave, methods, named, put, quick, quickFields, scratch, setTop, take, top";
const FOR_TRANSLATIONS = "isPlainList itemFarOff notReplaced refused trapped unfit".split(" ").map(name => `${name} as $$${name}`);

export function faces(sketch: string, guest: string, bridge: string, before: string): string {
  const classes: [number, number][] = [], out: string[] = [], numbers: string[] = [];
  const of = (type: string, v: string) => `S${type.slice(1)}.of(${v})`;

  function aClass([, first, last, above, fields]: string[]): void {
    const i = classes.push([+first, +last]) - 1, isIt = 'typeof o === "object" && o !== null && #at in o';
    out.push(`class S${i} extends Same { #at; constructor(o, at) { super(o); this.#at = at; } static of(o) { return ${isIt} ? o.#at : 0; } }`);
    out.push(`const stamp${i} = (o, at) => { new S${i}(o, at); ${+above < 0 ? "" : `stamp${above}(o, at);`} };`);
    const each = (text: (k: number) => string) => Array.from({ length: +fields }, (_, k) => text(k));
    const define = each(k => `defineProperty(o, n${k}, { get: g${k}, set: s${k}, enumerable: true });`).join(" ");
    out.push(`equippers[${first}] = ([${each(k => "n" + k)}], [${each(k => `{ get: g${k}, set: s${k} }`)}]) => (o, at) => { stamp${i}(o, at); ${define} };`);
  }

  const fields = new Map<string, string[]>();
  const heap = new (class extends Heap {
    private field(owner: string, index: string, p: string): Access | null {
      const [offset, stored, type] = fields.get(owner + " " + index)!, view = VIEWS[stored];
      const low = `U32[${p} * 2 + ${+offset / 4}]`, high = `I32[${p} * 2 + ${+offset / 4 + 1}]`, place = view && `${view[0]}[${p} * ${8 >> view[1]} + ${+offset >> view[1]}]`;
      if (/^(N\|)?D\d+$/.test(type)) return new Access(type[0] === "N" ? `Math.max(${low} - ${UNUSED}, 0) >>> 3` : `(${low} - ${UNUSED}) >>> 3`, "", "");
      if (fits(type, "") === "" || !(view || stored === "i64")) return null;
      if (view) return new Access(type === "b" ? place + " !== 0" : place, `${place} = %`, "");
      return new Access(`${high} * 4294967296 + ${low}`, `${low} = %, ${high} = Math.floor(% / 4294967296)`, "");
    }
    access(owner: string, index: string, p: string, isList: boolean, i: string): Access | null {
      if (!fields.has(owner + " " + index)) return null;
      if (!isList) return this.field(owner, index, p);
      const [offset, , type, stored] = fields.get(owner + " " + index)!, view = VIEWS[stored], at = `(U32[${p} * 2 + ${+offset / 4}] - ${UNUSED})`, length = `U32[${p} * 2 + ${+offset / 4 + 2}]`;
      if (/^A(N\|)?D\d+$/.test(type)) return new Access(`Math.max(U32[(${at} >>> 2) + ${i} * 2] - ${UNUSED}, 0) >>> 3`, "", length);
      const place = view && fits(type.slice(1), "") !== "" && `${view[0]}[(${at} >>> ${view[1]}) + ${i}]`;
      return !place ? (i === "" ? new Access("", "", length) : null) : new Access(type === "Ab" ? place + " !== 0" : place, `${place} = %`, length);
    }
    change(from: string, to: string, v: string): string {
      if (from === "a" && to.includes("D")) return of(to.replace("N|", ""), v);
      return to !== "a" || !from.includes("D") ? super.change(from, to, v) : from[0] === "D" ? `faceAt(${v})` : `${v} === 0 ? null : faceAt(${v})`;
    }
    test(from: string, to: string, v: string): string {
      if (from === "a" && to.includes("D")) return `${to[0] === "N" ? v + " === null || " : ""}${of(to.replace("N|", ""), v)} !== 0`;
      if (!from.includes("D")) return super.test(from, to, v);
      if (to === "N" || from === "N|" + to) return `${v} ${to === "N" ? "=" : "!"}== 0`;
      const [first, last] = classes[+to.slice(1)] ?? [];
      return to[0] === "D" ? `${v} !== 0 && (U16[${v} * 4 + 3] - ${first}) >>> 0 <= ${last - first}` : "";
    }
    canHold(type: string): boolean {
      return /^[LA]?(N\|)?D\d+$/.test(type) || super.canHold(type);
    }
  })();

  function field([, owner, index, offset, stored, , how, type, ...name]: string[]): void {
    fields.set(`D${owner} ${index}`, [offset, stored, type, how.slice(1)]);
    const { read, write } = (how[0] !== "-" && heap.access("D" + owner, index, "p", false, "")) || {};
    if (read === undefined) return;
    const get = `get() { let p = ${of("D" + owner, "this")}; return p === 0 ? slow.get.call(this) : ${write ? read : `(p = ${read}) === 0 ? null : faceAt(p)`}; }`;
    const set = how === "w" && write ? `set(v) { const p = ${of("D" + owner, "this")}; if (p !== 0 && ${fits(type, "v")}) ${write.replaceAll("%", "v")}; else slow.set.call(this, v); }` : "set: slow.set";
    const [first, last] = classes[+owner];
    out.push(`for (let final = ${first}; final <= ${last}; final++) quickFields.set(final + ${JSON.stringify(" " + name.join(" "))}, slow => ({ ${get}, ${set}, enumerable: true }));`);
  }

  function door([, cid, number, takesThis, makes, , kindList, throws, effects, , result, ...types]: string[], key: string, flat: string[], drawn: string[]): void {
    const kinds = kindList === "-" ? [] : kindList.split(",").map(Number), names = [...(+takesThis ? ["this"] : []), ...kinds.map((_, i) => "$" + i)];
    const params = names.slice(+takesThis).join(), canFail = throws === "1" || effects !== "-";
    const otherwise = makes === "1" ? `Reflect.construct(slow, [${params}], target)` : `slow.call(${["this", ...names.slice(+takesThis)]})`;
    flat.forEach((each, i) => each === "" || out.push(`const like${number}_${i} = new Likes(${JSON.stringify(each.split(","))});`));
    /** What finds and tests the arguments, which are then in `args` and `puts`. */
    function taking(types: string[], isDrawn: boolean, failure: string) {
      const found: string[] = [], tests = makes === "1" ? ["target === made"] : [], args: string[] = [], puts: string[] = [], before: string[] = [], reads: string[] = [];
      let next = 0, rooms = 0;
      const pass = (v: string, kind: number, i = next++, type = types[i]) => {
        if (type[0] === "D") found.push(`p${i} = ${of(type, v)}`), tests.push(`p${i} !== 0`), args.push("p" + i);
        else if (type === "B") found.push(`n${i} = Typed.count(${v}, ${kind})`), tests.push(`n${i} > 0`), args.push(v, "n" + i);
        else if (type === "a") isDrawn ? args.push(v) : puts.push(`put(base + ${puts.length}, ${v});`);
        else tests.push(type === "O" ? (kind === -4 ? `isAdaptable(${v})` : `typeof ${v} === "function"`) : type[0] === "L" ? `isUsual(${v})` : fits(type, v)!), args.push(v);
      };
      if (+takesThis) pass("this", -2);
      kinds.forEach((kind, i) => {
        if (kind === -3 && !isDrawn) return before.push(`fill(${++rooms}, $${i})`);
        if (flat[i] === "") return pass("$" + i, kind);
        before.push(`like${number}_${i}.has($${i})`);
        for (const name of flat[i].split(",")) reads.push(`$${i}_${name} = $${i}.${name}`), pass(`$${i}_${name}`, kind);
      });
      const unless = (all: string[]) => (all.length > 0 ? `if (!(${all.join(" && ")})) ${failure}` : "");
      return { args, puts, text: `${unless(before)} ${reads.length + found.length > 0 ? `const ${[...reads, ...found]};` : ""} ${unless(tests)}` };
    }
    const give = result === "u" ? "return;" : `return ${result[0] !== "D" ? "r" : makes === "1" ? "faceAt(r, self)" : "faceAt(r)"};`;
    const { args, puts, text } = taking(types, false, `return ${otherwise};`), hasBase = puts.length > 0 || result === "a";
    const directly = [
      text,
      hasBase && `const base = top(); setTop(base + ${Math.max(puts.length, 1)}); ${puts.join(" ")}`,
      `const r = x${number}(${[...(hasBase ? ["base"] : []), ...args]});`,
      canFail && `if (scratch[HAS_FAILED] !== 0) fail(${hasBase ? "base" : "top()"});`,
      result === "a" ? "return leave(base, false);" : (hasBase ? "setTop(base); " : "") + give,
    ];
    let body = effects === "x" ? `return ${otherwise};` : directly.filter(Boolean).join(" ");
    const held = drawn.length === 0 || makes === "1" ? null : drawn[0].split(" ").slice(1), given = held && taking(held, true, "break call;"), pieces = piecesIn(drawn, heap);
    const inPlace = (given && pieces && new Translation(drawn.slice(0, endOfBody(drawn)), heap, true).text(given.args)) || null;
    if (inPlace === null && effects === "x") return;
    if (inPlace !== null) {
      for (const piece of pieces!) if (!out.includes(piece)) out.push(piece);
      const keeps = callsBack(drawn) ? names.filter(v => given!.text.includes(`.of(${v})`)).map(v => `kept.it = ${v};`).join(" ") : "";
      out.push(`const aside${number} = slow => function (${params}) { ${body} };`);
      body = `call: { ${given!.text} let r; done: { ${inPlace} } ${keeps} ${give} } return other.call(${["this", ...names.slice(+takesThis)]});`;
    }
    numbers.push("x" + number);
    const name = JSON.stringify(key.replace(/@@(.*)/, "[Symbol.$1]")), rest = names.map(a => ", " + a).join("");
    const maker = `{ const ${key}$ = (self, target${rest}) => { ${body} }, made = class ${key === "default" ? "" : key} { constructor(${params}) { return ${key}$(this, new.target${rest}); } }; return made; }`;
    const plain = `({ ${name}(${params}) { ${body} } })[${name}]`;
    out.push(`quick.set(${0x7fff0000 + +cid}, slow => ${makes === "1" ? maker : inPlace === null ? plain : `{ const other = aside${number}(slow); return ${plain}; }`});`);
  }

  function named(kind: string, given: string): void {
    const name = given.replace(/@@(.*)/, "[Symbol.$1]"), key = JSON.stringify(name), count = kind.slice(6);
    const args = Array.from({ length: +count }, (_, i) => `take(base + ${i})`);
    if (kind === "record") return void out.push(`named.set(${JSON.stringify("record " + given)}, all => ({ ${given.split(",").map((each, i) => `${each}: all[${i + 1}]`)} }));`);
    if (kind.startsWith("method")) return void out.push(`methods.set(${JSON.stringify(count + name)}, (o, base) => o[${key}](${args}));`);
    const made = `(${name}$, ${name}$$) => class ${name === "default" ? "" : name} { constructor() { return ${name}$(${name}$$, this, new.target, arguments); } }`;
    out.push(`named.set(${JSON.stringify(kind + " " + name)}, ${kind === "class" ? made : `(via, id) => ({ ${key}() { return via(id, this, undefined, arguments); } })[${key}]`});`);
  }

  const lines = sketch.split("\n");
  for (const [i, parts] of lines.map(line => line.split(" ")).entries()) {
    if (parts[0] === "class") aClass(parts);
    if (parts[0] === "field") field(parts);
    if (parts[0] === "named") named(parts[1], parts.slice(2).join(" "));
    if (parts[0] === "door") door(parts, lines[i + 1].slice(4).replace(/^static /, ""), lines[i + 2].slice(7).split(" "), lines.slice(i + 3, lines.findIndex((line, k) => k > i && /^(door |$)/.test(line))));
  }
  return [
    before && `import ${JSON.stringify(before)};`,
    `import { ${["guest_link", ...numbers]} } from ${JSON.stringify(guest)};`,
    `import { ${FROM_BRIDGE}, ${FOR_TRANSLATIONS} } from ${JSON.stringify(bridge)};`,
    "const { defineProperty, is: $$is } = Object, { Math, Reflect } = globalThis;",
    ...out,
    "export const enter = admit(guest_link);",
  ].join("\n");
}
