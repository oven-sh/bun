// Random programs for src/parts/records. Each case has one place with a small object, and does a few things to it, some of them hostile.

export function owners(seed: number, cases: number) {
  const below = (n: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
  const pick = <T>(...all: T[]) => all[below(all.length)];

  function one(id: number) {
    // "@" is the number of the case, "~" a value, NEW a new object, AT reads the place, and SET(x) stores there.
    const [isClass, isMutable, isNested, isAsync] = [!below(3), !!below(3), !below(3), !below(4)];
    const more = () => (isNested ? ", k: { u: ~, v: ~ }" : "");
    const direct = () => (isClass ? "new V@(~, ~)" : pick(`{ x: ~, y: ~${more()} }`, `{ y: ~${more()}, x: ~ }`));
    const isNumeric = !below(3);
    const value = () =>
      isNumeric ? pick("1", "2.5", "+next()") : pick("text()", "text()", "next()", "[text()]", "null", "undefined");
    const x = () => (isNested ? pick("x", "y", "k.u", "k.v") : pick("x", "y"));

    const run = `${isAsync ? "async " : ""}run(n) { BODY }`;
    const arrow = `${isAsync ? "async " : ""}n => { BODY }`;
    const inClass = (members: string, at: string, given = "") => [
      `class H@ { ${members} ${run} } function start@() { const h = new H@(${given}); ${pick("", "keep(h);")} return n => h.run(n); }`,
      at,
    ];
    const inClosure = (start: string, at: string, set?: string) => [
      `function start@() { ${start}; return ${arrow}; }`,
      at,
      set,
    ];
    const [holder, at, set = `${at} = $1`] = pick(
      inClass("#p = NEW;", "this.#p"),
      inClass("a = text(); #p; #q = NEW; constructor() { this.#p = NEW; }", "this.#p"),
      inClass("#p; constructor(p) { EARLY this.#p = p; }", "this.#p", "NEW"),
      inClass("q = NEW; p = NEW;", "this.p"),
      inClass("p; constructor(p) { EARLY this.p = p; this.q = NEW; }", "this.p", "NEW"),
      inClass("constructor() { EARLY if (next() % 9) this.p = NEW; }", "this.p"),
      inClosure("const h = { a: text(), p: NEW, q: NEW }; keep(() => h.a)", "h.p"),
      inClosure("const h = { i: { p: NEW, a: text() } }", "h.i.p"),
      inClosure("const p = NEW; const h = { p }; AFTER", "h.p"),
      inClosure("const h = [text(), NEW, NEW]", "h[1]"),
      inClosure("const all = []; for (let i = 0; i < 3; i++) all.push([NEW, i])", "all[n & 1][0]"),
      inClosure("const a = text(), p = NEW, b = text(); AFTER", "(a, b, p)", "void ($1)"),
      inClosure("let p = NEW; AFTER", "p"),
      inClosure("const all = []; for (let i = 0; i < 3; i++) all.push({ p: NEW })", "all[n & 1].p"),
      inClosure("const all = new Map(); all.set(1, { p: NEW })", "all.get(1).p"),
      ...["all.push($1)", "(all.pop(), all.push($1))", "(all.length = 0, all.push($1, NEW))"].map(set =>
        inClosure(
          "const all = [NEW, NEW]",
          `all[${pick("0", "n & 1", "n % 3", "all.length - 1", "n / 2", "BigInt(n & 1) * 1n", "-n")}]`,
          set,
        ),
      ),
      [`const h@ = { p: NEW }; function start@() { return ${arrow}; }`, "h@.p"],
      [`function start@() { return ${arrow.replace("BODY", "const h = { a: ~, p: NEW }; BODY")}; }`, "h.p"],
    ) as string[];

    let locals = 0;
    const ref = (names: string[]) => pick("AT", ...names, ...names);
    function statement(names: string[], depth: number): string {
      const [r, name] = [ref(names), `b${locals++}`];
      const block = (...added: string[]) =>
        depth > 1 ? `note(${added[0] ?? r}.${x()});` : statements([...names, ...added], depth + 1);
      const forms = [
        () => `note(${r}.${x()});`,
        () => `note(${r}?.${x()}, ${r} ? 1 : 0, ${r} === undefined, ${r} && ${r}.x);`,
        () => `{ const ${name} = ${r}; ${block(name)} note(${name}.${x()}); }`,
        () => `{ const ${name} = AT; ${block(name)} note(${name}.${x()}); }`,
        () => `{ const { x, y = 5 } = ${r}; note(x, y); }`,
        () => `note(read@(${r}, ${pick(ref(names), "NEW")}));`,
        () => "SET(NEW);",
        () => `{ const ${name} = NEW; note(${name}.x); SET(${name}); }`,
        () => `for (let i = 0; i < 2; i++) { ${block()} }`,
        () => `try { ${block()} if (n & 1) throw 1; } catch { ${block()} }`,
        () => `if (n & 2) { ${block()} }`,
        () => "churn();",
        () => `{ const [${name}, , last = 1] = ${pick(`[${r}, 0, ~]`, "triple@()")}; ${block(name)} note(last); }`,
        () => `for (const ${name} of each@(${pick(r, "NEW")})) { ${block(name)} if (n & 1) break; }`,
      ];
      if (isMutable)
        forms.push(
          () => `${r}.${x()} ${pick("=", "=", "+=", "??=")} ~;`,
          () => `${r}.x = ~;`,
          () => `write@(${r}, ${ref(names)});`,
        );
      if (isClass)
        forms.push(
          () => `note(${r}.both, ${r}.self().plus(${ref(names)}).x);`,
          () => (isMutable ? `${r}.both = ~;` : `SET(${r}.plus(${r}));`),
        );
      if (isNested)
        forms.push(
          () => `{ const k = ${r}.k; ${block()} note(${pick("k.u", "inner@(k)")}); }`,
          () => (isMutable ? `${r}.k = { u: ~, v: ~ };` : ""),
        );
      if (isAsync)
        forms.push(
          () => "await churn();",
          () => "await 0;",
          () =>
            `{ const ${name} = await ${pick(r, "NEW", `soon@(${r})`, "soon@(NEW)", "soon@(NEW).then(o => o)")}; ${block(name)} note(${name}.x); }`,
          () => `{ const late = peek@(${pick(r, "NEW")}); late.catch(() => 0); ${block()} note(await late); }`,
          () => `note(await peek@(${pick(r, "NEW")}));`,
          () => `{ const [${name}, other] = await Promise.all([soon@(NEW), ${r}]); ${block(name)} note(other.y); }`,
        );
      if (holder.includes("all = [NEW"))
        forms.push(
          () => `{ let left = 4; for (const ${name} of all) { ${block(name)} note(${name}.y); if (!left--) break; } }`,
          () => `note(all.length, all.push(NEW), all.${pick("pop", "shift")}()?.${x()});`,
          () => `{ const ${name} = all.pop(); ${block(name)} all.push(NEW); }`,
        );
      if (holder.includes("all = [NEW") && !isAsync)
        forms.push(() => {
          const callback = `(${name}, i, list) => { if (i < 2) { ${block(name, "list[0]")} } return ${pick("i", "i", name, "list")}; }`;
          return `note(all.${pick("find(F)", "some(F)", "filter(F)[0]", "map(F)[0]", "flatMap(F)[0]").replace("F", () => callback)}?.x);`;
        });
      if (below(9)) return pick(...forms)();
      const change = isMutable ? `${name}.${x()} = ~;` : "";
      return pick(
        `note(${r} === ${ref(names)});`,
        `note(JSON.stringify(${r}));`,
        `note(typeof ${r}, "x" in ${r});`,
        `note(${r}.z, ${r}[n & 1 ? "x" : "y"]);`,
        `note(${r}.z);`,
        `note(typeof ${r} === "object", "z" in ${r}); ${isMutable ? `${ref(names)}.z = ~;` : ""}`,
        isAsync ? `{ const ${name} = NEW, late = peek@(${name}); SET(${name}); ${block()} note(await late); }` : "",
        `note(old@?.x); old@ = ${pick(r, `same@(${r})`)};`,
        `{ const ${name} = ${r}; later(() => ${name}.x); }`,
        `{ const ${name} = NEW; SET(${name}); ${change} note(${name}.x); }`,
        `{ const made = NEW, ${name} = same@(made); SET(made); ${change} note(${name}.x); }`,
        `{ const ${name} = NEW; for (let i = 0; i < 2; i++) { SET(${name}); ${block()} } }`,
        `{ const ${name} = NEW; try { SET(${name}); if (n & 1) throw 1; } catch { ${change} } }`,
        `{ const ${name} = same@(${r}); ${block(name)} note(${name}.x); }`,
        `{ let ${name} = ${r}; if (n & 1) ${name} = NEW; ${block(name)} note(${name}.x); }`,
        `{ const ${name} = AT; const o = { valueOf: () => { SET(NEW); } }; +o; ${change} note(${name}.x); }`,
        `{ const ${name} = AT; [1].forEach(() => { SET(NEW); }); ${change} note(${name}.x); }`,
        `note(around@(${r}, () => { SET(NEW); }));`,
        `SET(${pick(r, `same@(${r})`, "n & 1 ? NEW : NEW", "n & 1 ? null : NEW", `{ ...${r}, y: ~ }`, "old@ = NEW")});`,
        `for (const value of steps@(${r})) { note(value); ${block()} }`,
        `note([${r}, NEW].filter(o => o.x).map(o => o.y), [${r}].some(o => o === AT));`,
        isNested ? `{ const made = NEW, k = made.k; SET(made); ${isMutable ? "k.u = ~;" : ""} note(k.u); }` : "",
      );
    }
    const statements = (names: string[], depth: number) =>
      Array.from({ length: 1 + below(depth ? 2 : 4) }, () => statement(names, depth)).join(" ");

    const text = holder
      .replace("BODY", `\n  ${statements([], 0)}\n  note(AT.x, AT.y${isNested ? ", AT.k.u" : ""});\n`)
      .replace("EARLY", pick("", "", "", "note(AT?.x);", "later(() => AT.x);", "attempt(() => AT.x);"))
      .replace("AFTER", pick("", "", "note(p.x)", "later(() => p.x)"))
      .replace(/SET\((.*?)\);/g, set + ";");
    const helpers = {
      "V@": `class V@ { ${pick("", "x;", "#w = text();")} constructor(x, y = 7) { this.x = x; this.y = y; ${isNested ? "this.k = { u: ~, v: ~ };" : ""} }
        self() { return this; } plus(o) { return new V@(o.y, this.x); } get both() { return [this.x, this.y]; } set both(x) { this.x = this.y = x; } }`,
      "make@": `function make@() { ${pick(`return ${direct()};`, `const o = ${direct()}; note(o.x); return o;`)} }`,
      "read@": "function read@(a, b) { churn(); return [a.x, b.y]; }",
      "write@": "function write@(a, b) { a.x = ~; churn(); b.y = b.x; }",
      "inner@": "function inner@(k) { return k.v; }",
      "same@": "function same@(o) { return o; }",
      "around@": "function around@(o, f) { f(); return o.x; }",
      "steps@": "function* steps@(o) { yield o.x; yield o.y; }",
      "each@": `function* each@(o) { yield ${direct()}; note(o.x); yield ${pick("o", direct())}; }`,
      "triple@": `function triple@() { return [${direct()}, 0, ~]; }`,
      "soon@": `async function soon@(o) { ${pick("", "await churn();")} return ${pick("o", direct())}; }`,
      "peek@": "async function peek@(o) { await churn(); return o.x; }",
      "old@": "let old@;",
    };
    const whole = text.replace(/NEW/g, () => pick(direct(), direct(), "make@()")).replaceAll("AT", at);
    const used = Object.entries(helpers).flatMap(([name, code]) =>
      (name === "V@" ? isClass : whole.includes(name)) ? code : [],
    );
    return [...used, whole, "cases.push(start@);"].join("\n").replace(/~/g, value).replaceAll("@", `${id}`);
  }

  return `const cases = [], notes = [], waiting = [];
let count = 0;
function next() { "use run time"; return ++count; }
function text() { return "text " + next(); }
function note(...all) { notes.push(JSON.stringify(all)); }
function keep(x) { globalThis.kept = x; }
function later(f) { waiting.push(f); }
function churn() { keep(Array.from({ length: 5 }, text)); }
function attempt(f) { try { note(f()); } catch (e) { note(e.name); } }
${Array.from({ length: cases }, (_, id) => one(id)).join("\n")}
(async () => {
  for (const [id, start] of cases.entries()) {
    for (let round = 0; round < 40; round++) {
      const runs = [start(), start()];
      for (let n = 0; n < 8; n++) try { await runs[n >> 2](n); } catch (e) { note(e.name); }
      waiting.splice(0).forEach(attempt);
    }
    const all = notes.splice(0).join();
    console.log(id, all.length, [...all].reduce((hash, c) => (hash * 31 + c.charCodeAt(0)) | 0, 0));
  }
})();
`;
}
