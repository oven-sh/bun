// Chains of calls of every kind that end in an error. The names and the lines of the program's own frames are compared.

import type { Random, Subject } from "./common";

const PRINTS = String.raw`const show = e => e.stack.split("\n").map(line => /^ +at (?:(.*) \()?.*main\.\w+:(\d+)/.exec(line)).filter(m => m && m[2] > base && m[2] < limit).map(m => m[1] + ":" + (m[2] - base)).join(" ");`;

export function traces(r: Random): Subject {
  const has = r.features({ sloppy: 0.3, typescript: 0.3, async: 0.3, tails: 0.4, builtins: 0.5 });
  function make() {
    const gap = () =>
      r.pick(["\n", "\n", " ", "\n\n", "\n// é😀\n", "\n/* a\nb */ ", "\r\n", "\nx += `a\nb`.length;\n"]);
    let call = r.pick([
      "thrown(new Error())",
      "thrown(new TypeError(x))",
      "thrown(Error())",
      "(x > 0 ? null : {}).p",
      "x()",
      "missing",
      "thrown(new (class E extends Error {})())",
      "new x()",
      ...(has.builtins ? ['JSON.parse("{" + x)', '"a".repeat(-x)'] : []),
    ]);
    let [text, awaits] = ["", false];
    r.times(1, 5, n => {
      const name = r.word("run step go") + r.pick(["", n]);
      const isAsync = awaits || (has.async && r.chance(0.3));
      const e = awaits ? `(await ${call})` : call;
      const work = r.pick([
        `x += ${e};`,
        `x += ${e};`,
        `if (x > 0) {${gap()}x = ${e};${gap()}}`,
        `for (const k of [1]) x += ${e};`,
        `try { x = ${e}; } finally {${gap()}x++; }`,
        `try { x = ${e}; } catch (e) {${gap()}throw e; }`,
        ...(has.tails ? [`return ${e};`, `return x > 0 ? ${e} : 0;`, `return x && ${e};`] : []),
      ]);
      const body = `{${gap()}${isAsync && r.chance(0.5) ? "await 0; " : ""}${work}${gap()}return x; }`;
      const [a, v] = [isAsync ? "async " : "", `v${n}`];
      const [declaration, use] = r.pick([
        [`${a}function ${v}() ${body}`, `${v}()`],
        // The async frame of an optional call or a tag is missing, and Bun has no name for an async arrow.
        [
          `const ${v} = ${a ? `async function ${name}()` : "() =>"} ${body};`,
          r.pick([`${v}()`, `${v}(...[x])`, ...(a ? [] : [`${v}?.()`, `${v}\`\``])]),
        ],
        [
          `const ${v} = ${a}function ${name}() ${body};`,
          r.pick([`${v}()`, `${v}.call(x)`, `${v}.apply(x, [])`, `${v}.bind(x)()`]),
        ],
        [`const ${v} = [${a}() => ${body}];`, `${v}[0]()`],
        [`const ${v} = { ${a}${name}() ${body} };`, `${v}.${name}()`],
        [`const ${v} = {}; ${v}.${name} = ${a}() => ${body};`, `${v}.${name}()`],
        [`class ${v} { ${a}${name}() ${body} }`, `new ${v}().${name}()`],
        [`class ${v} { static ${a}${name}() ${body} }`, `${v}.${name}()`],
        ...(isAsync
          ? []
          : [
              // If these two are async, Bun loses their names.
              [`const ${v} = { ${name}: function () ${body} };`, `${v}\n.${name}()`],
              [`class ${v} { ${name} = () => ${body}; }`, `new ${v}().${name}()`],
              [`class ${v} { #${name}() ${body}\nm() { return 1 + this.#${name}(); } }`, `new ${v}().m()`],
              [`class ${v} { constructor() ${body} }`, `new ${v}()`],
              [`function ${v}() ${body}`, `new ${v}()`],
              [
                `class B${v} { constructor() ${body} }\nclass ${v} extends B${v} { constructor() {\nsuper(); } }`,
                `new ${v}()`,
              ],
              [`const ${v} = { get ${name}() ${body} };`, `${v}.${name}`],
              [`const ${v} = { set ${name}(value) ${body} };`, `(${v}.${name} = x)`],
              [`function* ${v}() ${body}`, r.pick([`${v}().next()`, `[...${v}()]`])],
              [`function ${v}(value = ${call}) {${gap()}return value; }`, `${v}()`],
              ...(has.builtins
                ? [
                    [
                      `function ${v}() ${body}`,
                      r.pick([
                        `[x].map(${v})`,
                        `[x, x].sort(${v})`,
                        `"a".replace(/a/, ${v})`,
                        `new Set([x]).forEach(${v})`,
                        `Reflect.apply(${v}, x, [])`,
                        `Array.from([x], ${v})`,
                      ]),
                    ],
                  ]
                : []),
            ]),
      ]);
      [text, call, awaits] = [text + declaration + gap(), use, isAsync];
    });
    return { body: `${text}x += ${awaits ? "await " : ""}${call};` };
  }
  const head = has.async ? "async function" : "function";
  return {
    cases: r.times(25, 25, make),
    isValid({ body }) {
      try {
        return !!Function(`"use strict"; ${head} f() {${body}\n}`);
      } catch {
        return false;
      }
    },
    modes: "closed open dynamic linked parts sealed profiled".split(" "),
    note: has.sloppy ? "sloppy" : "strict",
    join(cases) {
      let text = `let x = process.argv.length, base, limit; function thrown(e) { throw e; } ${PRINTS} Error.stackTraceLimit = 50; const cases = [\n`;
      for (const { body } of cases)
        text += `[${text.split("\n").length}, ${head} one() {\n${body}\n}, ${(text + body).split("\n").length + 1}],\n`;
      text += `];\n(${head} () { for (let n = +process.env.FROM || 0; n < cases.length; n++) { let seen; [base, , limit] = cases[n];
        for (let k = process.env.TRAINING ? 300 : 1; k--; ) try { x = 2; ${has.async ? "await " : ""}cases[n][1](); } catch (e) { seen = show(e); } console.log("#" + n, seen); } })();`;
      return { [`main.${has.sloppy ? "c" : "m"}${has.typescript ? "ts" : "js"}`]: text };
    },
  };
}
