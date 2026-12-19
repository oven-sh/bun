// Files that import, require and export each other.

import { dirname, relative } from "node:path";
import type { Files, Random, Subject } from "./common";
import { magicNames, magicText } from "./magic";

const NAMES = ["x", "y", "f", "K"];
const HELPERS = (isBuffered: boolean, hasNames: boolean) =>
  `function show(v) { return typeof v === "function" ? "function"${hasNames ? " + v.name" : ""} : typeof v === "object" && v ? "object" : String(v); } ` +
  `function log(at, f) { let v; try { v = show(f()); } catch (e) { v = "!" + (e?.code ?? e?.name ?? e); } ${isBuffered ? '$lines.push(at + " " + v)' : "console.log(at, v)"}; } // kept`;

export function graphs(r: Random, cycles = 0.4): Subject {
  const has = r.features({
    cycles,
    await: 0.25,
    dynamic: 0.35,
    throws: 0.15,
    stars: 0.4,
    namespaces: 0.5,
    reflects: 0.3,
    typescript: 0.3,
    data: 0.3,
    packages: 0.3,
    computed: 0.15,
    objects: 0.15,
    jobs: 0.25,
    buffered: 0.4,
    magicNames: 0.25,
    magicText: 0.2,
    builtins: 0.25,
    mixedSyntax: 0.15,
    missing: 0.1,
    oddFiles: 0.25,
    meta: 0.15,
    eval: 0.05,
    // README.md lists what these two find.
    mixedCycles: 0,
    names: 0,
  });
  const share = r.pick([0, 0, 0, 0.3, 0.5, 1]);
  const count = 2 + r.below(6);
  // By design, packages have the bundler's semantics: no dead zones, no check of their imports, and its order around an await.
  const firstPackage = has.packages ? 1 + r.below(count) : count;
  const modules = Array.from({ length: count }, (_, n) => {
    const [isData, isCommonJS, isTyped] = [
      has.data && n > 0 && n < firstPackage && r.chance(0.25),
      n < firstPackage ? r.chance(share) : firstPackage % 2 > 0,
      has.typescript && r.chance(0.7),
    ];
    const extension = isData
      ? r.word("json json json txt toml")
      : (r.chance(0.5) ? "" : isCommonJS ? "c" : "m") + (isTyped ? "ts" : "js");
    const stem = !n
      ? "main"
      : has.oddFiles
        ? r.pick([`d${n}/index`, `d${n}/same`, `${n}-a.b`, `é ${n}`, `d${n}/default`, `d${n}/main`, `m$${n}'`])
        : `m${n}`;
    const path = `${n >= firstPackage ? "node_modules/pkg/" : ""}${stem}.${extension}`;
    const exported = isData
      ? extension === "txt"
        ? ["default"]
        : ["x", "y", "default"]
      : [...NAMES, "default"].filter(() => r.chance(0.65));
    return {
      n,
      path,
      isData,
      isCommonJS: isCommonJS && !isData,
      isTyped,
      exported,
      awaits: has.await && !isCommonJS && n < firstPackage && r.chance(0.4),
    };
  });
  type Module = (typeof modules)[0];
  const locals = [
    ...new Set([
      "x",
      "y",
      "f",
      "K",
      "a",
      "x2",
      "m1_default",
      "exports_m1",
      "require_m2",
      "init_m1",
      "import_m1",
      "same_default",
      ...(has.magicNames ? magicNames(r, 8) : []),
    ]),
  ].filter(
    name =>
      !/^(log|show|console|String|process|require|module|exports|Object|Promise|JSON|Symbol|Reflect|globalThis|__\w+name)$/.test(
        name,
      ),
  );
  const files: Files = {};
  const reached = new Set([0]);
  let serial = 0;
  for (const m of modules) {
    if (m.isData) {
      files[m.path] = m.path.endsWith("json")
        ? `{ "x": ${++serial}, "y": { "x": 1 }${r.pick(["", ', "default": 5', ', "a-b": 1', ', "__proto__": { "f": 1 }', ', "__esModule": true', ', "class": 2', ', "x": 0'])} }`
        : `x = ${++serial}\ny = "t"\n`;
      continue;
    }
    const specifier = (to: Module) => {
      const path =
        to.n >= firstPackage && m.n < firstPackage
          ? to.path.slice("node_modules/".length)
          : "./" + relative(dirname(m.path), to.path);
      return JSON.stringify(r.chance(0.3) ? path.replace(/(\/index)?\.[jt]s$/, "") : path);
    };
    const request = (to: Module) =>
      has.computed && m.n < firstPackage && to.n < firstPackage && r.chance(0.4)
        ? `process.argv.length > 9 ? ${specifier(to)} : ${specifier(to)}`
        : specifier(to);
    const taken = new Set<string>();
    const fresh = (wish = r.pick(locals)) =>
      [wish, r.pick(locals), `v${++serial}`].find(name => name !== "default" && !taken.has(name) && taken.add(name))!;
    const value = () =>
      r.chance(0.12)
        ? `process.argv.length + ${++serial}`
        : has.magicText && r.chance(0.3)
          ? `JSON.stringify(${magicText(r).replaceAll("$count", "1")})`
          : String(++serial);
    const log = (e: string) => `log("${m.n}.${++serial}", () => ${e});`;
    const [heads, lines, seen, changes]: string[][] = [[], [], [], []];
    const use = (e: string, name: string) =>
      name === "f"
        ? r.pick([`${e}()`, `${e}()`, `${e}?.()`, `${e}\`\``, e])
        : name === "K"
          ? r.pick([`new ${e}().v`, `${e}.s`, `new (class extends ${e} {})().v`, e])
          : name === "default"
            ? r.pick([e, `${e}.x`, `${e}.default`, `${e}()`, `${e}.x++`])
            : r.pick([e, e, e, `typeof ${e}`, `${e}.x`]);
    const look = (o: string, name = r.pick([...NAMES, "default"])) =>
      r.choose(
        [6, () => use(`${o}.${name}`, name)],
        [1, () => use(`${o}[process.argv.length > 9 ? "y" : "${name}"]`, name)],
        [1, () => `(({ ${name}: q }) => q)(${o})`],
        [
          has.reflects && 4,
          () =>
            r.pick([
              `Object.keys(${o}).join()`,
              `"${name}" in ${o}`,
              `({ ...${o} }).${name}`,
              `${o}.__esModule`,
              `${o}[Symbol.toStringTag]`,
              `JSON.stringify(${o})`,
              `typeof ${o}.toString`,
            ]),
        ],
      );
    const left = new Set(m.exported);
    const mayCycle = has.cycles && (has.mixedCycles || share % 1 === 0);
    const candidates = modules.filter(to => to.n > m.n || (mayCycle && r.chance(0.4) && m.n < firstPackage));
    const next = modules.find(to => !reached.has(to.n));
    for (const to of [
      ...(next ? [next] : []),
      ...(candidates.length ? r.times(m.n ? 0 : 1, 3, () => r.pick(candidates)) : []),
    ]) {
      reached.add(to.n);
      const name = r.pick(to.exported);
      const [imports, requires] = [!m.isCommonJS, m.isCommonJS || has.mixedSyntax];
      const from = `from ${specifier(to)};`;
      const isSure = !!name && (m.n < firstPackage || !to.isCommonJS || name === "default");
      const again = r.pick([...left]);
      r.choose<unknown>(
        [imports && 1, () => heads.push(`import ${specifier(to)};`)],
        [
          imports && isSure && 6,
          (local = fresh(name)) => (
            heads.push(
              name === "default" && r.chance(0.8)
                ? `import ${local} ${from}`
                : `import { ${name} as ${local} } ${from}`,
            ),
            seen.push(use(local, name), `({ ${local} }).${local}`),
            r.chance(0.2) && to.n > m.n && left.delete(name) && lines.push(`export { ${local} as ${name} };`)
          ),
        ],
        [
          imports && has.namespaces && 3,
          (local = fresh()) => (
            heads.push(`import * as ${local} ${from}`),
            seen.push(look(local), look(local), look(local))
          ),
        ],
        [
          imports && isSure && to.n > m.n && !!again && 2,
          () => (
            left.delete(again),
            heads.push(`export { ${to.exported.includes(again) ? again : name} as ${again} } ${from}`)
          ),
        ],
        [
          imports && has.stars && 3,
          () => (
            heads.push(`export * ${from}`),
            to.n > m.n && name !== "default" && r.chance(0.5) && left.delete(name)
          ),
        ],
        [imports && has.stars && !!again && 1, () => (left.delete(again), heads.push(`export * as ${again} ${from}`))],
        [
          imports && m.isTyped && 1,
          () =>
            heads.push(
              r.pick([
                `import type { T${++serial} } ${from}`,
                `import { type T${serial} } ${from}`,
                `import { unused${serial} } ${from}`,
                `export type * ${from}`,
                `import {} ${from}`,
              ]),
            ),
        ],
        [
          requires && 3,
          (local = fresh()) => (
            heads.push(
              `${r.word(m.isTyped && m.isCommonJS ? "const import" : "const var")} ${local} = require(${specifier(to)});`,
            ),
            seen.push(look(local), look(local))
          ),
        ],
        [
          requires && !!name && 1,
          (local = fresh(name)) => (
            heads.push(`const { ${name}: ${local} } = require(${request(to)});`),
            seen.push(use(local, name))
          ),
        ],
        [
          requires && 2,
          () => (
            seen.push(look(`require(${request(to)})`)),
            lines.push(log(r.chance(0.2) ? `require(${request(to)}) === require(${request(to)})` : seen.at(-1)!))
          ),
        ],
        [
          m.isCommonJS && m.n < firstPackage && 0.5,
          () =>
            lines.push(
              r.pick([`module.exports = require(${request(to)});`, `Object.assign(exports, require(${request(to)}));`]),
            ),
        ],
        [
          m.isCommonJS && has.objects && to.isCommonJS && to.n > m.n && m.n < firstPackage && 1,
          () =>
            lines.push(
              log(
                `(require(${specifier(to)}), delete require.cache[require.resolve(${specifier(to)})], ${look(`require(${specifier(to)})`)})`,
              ),
            ),
        ],
        // One load at a time, since their order depends on Bun's threads.
        [
          has.dynamic && 3,
          () =>
            lines.push(
              `$later.push(() => import(${request(to)}).then(${r.chance(0.3) ? `({ x: q }) => { ${log("q")} }` : `ns => { ${log(look("ns"))} ${log(look("ns"))} }`}, e => { ${log("{ throw e; }")} }));`,
            ),
        ],
        [
          has.dynamic && imports && !m.n && !mayCycle && 2,
          () =>
            lines.push(
              `try { const ns = await import(${request(to)}); ${log(look("ns"))} } catch (e) { ${log("{ throw e; }")} }`,
            ),
        ],
      );
    }
    for (const _ of has.builtins ? r.times(0, 2, String) : []) {
      const [local, [from, member]] = [
        fresh(),
        r.pick([
          ["path", "sep"],
          ["path/posix", "join"],
          ["os", "EOL"],
          ["fs", "existsSync"],
          ["util", "format"],
          ["url", "fileURLToPath"],
          ["process", "platform"],
          ["buffer", "Buffer"],
        ]),
      ];
      const name = JSON.stringify(r.pick(["", "node:"]) + from);
      const form = r.below(4);
      heads.push(
        m.isCommonJS
          ? `const ${form ? local : `{ ${member}: ${local} }`} = require(${name});`
          : `import ${[`{ ${member} as ${local} }`, local, `* as ${local}`, `{ default as ${local} }`][form]} from ${name};`,
      );
      seen.push(`typeof ${form ? `${local}.${member}` : local}`);
      if (!m.isCommonJS && r.chance(0.4) && left.delete("y"))
        lines.push(r.pick([`export { ${local} as y };`, `export { ${member} as y } from ${name};`]));
    }
    const plain = () => r.pick(seen.filter(e => !/\(\)|`/.test(e))) ?? value();
    for (const name of left) {
      const local = fresh(r.chance(0.7) ? name : undefined);
      const fn = (id: string) =>
        `function ${id}() { ${r.pick(changes) ?? ""} return ${r.chance(0.2) ? "typeof this" : plain()}; }`;
      // Against the specification, Bun moves a simple class to the start of its file. The tier does that for modules.
      const cls = (id: string) =>
        !m.isCommonJS && r.chance(0.5)
          ? `class ${id} { v = ${value()}; static s = ${++serial}; }`
          : `class ${id} { v = ${plain()}; static s = show(${r.chance(0.1) ? plain() : value()}); }`;
      const kind = r.word("let let var const");
      if (name === "default" && r.chance(0.75)) {
        const e = r.pick([
          fn(""),
          fn(local),
          cls(""),
          cls(local),
          `(${fn("")})`,
          `() => ${plain()}`,
          value(),
          `{ x: ${value()} }`,
          plain(),
        ]);
        lines.push(
          m.isCommonJS
            ? `${r.pick(left.size > 1 && r.chance(m.n < firstPackage ? 0.8 : 1) ? ["exports.default"] : ["exports.default", "module.exports", "module.exports = exports"])} = ${e};`
            : `export default ${e};`,
        );
        continue;
      }
      const declaration =
        name === "f"
          ? r.pick([fn(local), fn(local), `${kind} ${local} = ${fn("")};`])
          : name === "K"
            ? r.pick([
                cls(local),
                cls(local),
                `${kind} ${local} = ${cls("")};`,
                ...(m.isTyped
                  ? [
                      `${r.pick(["", "const "])}enum ${local} { r = ${++serial}, s }`,
                      `namespace ${local} { export let s = ${value()}; }`,
                    ]
                  : []),
              ])
            : r.pick([
                `${kind} ${local} = ${value()};`,
                `${kind} ${local} = ${r.chance(0.3) ? plain() : value()};`,
                `${kind} [${local} = ${value()}] = [];`,
                `${kind} { q: ${local} } = { q: { x: ${value()} } };`,
              ]);
      if (!/^(const|enum|namespace)/.test(declaration) && (name > "w" || r.chance(0.2)))
        changes.push(
          r.pick([
            `${local}++;`,
            `${local} = ${value()};`,
            `[${local}] = [${value()}];`,
            `({ ${local} } = { ${local}: ${value()} });`,
            `for (${local} of [${local}, ${value()}]);`,
          ]),
        );
      if (m.isCommonJS) changes.push(`exports.x = ${value()};`);
      seen.push(use(local, name));
      lines.push(
        m.isCommonJS
          ? `${declaration} ${r.chance(0.25) ? `Object.defineProperty(exports, "${name}", { enumerable: ${r.chance(0.8) || m.n >= firstPackage}, configurable: true, get: () => ${local}, set() {} });` : `${r.word("exports exports module.exports this")}.${name} = ${local};`}`
          : local === name && r.chance(0.7)
            ? `export ${declaration}`
            : `${declaration} export { ${local} as ${r.chance(0.1) ? `"${name}"` : name} };`,
      );
    }
    const probe = () => log(r.pick(seen) ?? "0");
    const extra = r.times(1, 6, () =>
      r.choose(
        [8, probe],
        [2, () => `$later.push(() => { ${probe()} ${probe()} });`],
        [1, () => log(`((${r.pick(locals)}) => ${r.pick(seen) ?? 0})(${value()})`)],
        [0.5, () => log(`typeof ${r.pick(locals)}`)],
        [changes.length && 1, () => log(`{ ${r.pick(changes)} }`)],
        [
          m.awaits && 3,
          () =>
            r.pick([
              "await 0;",
              "await Promise.resolve().then();",
              "for await (const q of [1]);",
              "if (process.argv.length > 9) await 0;",
            ]),
        ],
        [
          has.computed && !m.isCommonJS && 2,
          () =>
            r.pick([
              'log("url", () => typeof import.meta.url);',
              'log("url", () => new URL("./x", import.meta.url).protocol);',
              'log("dir", () => typeof import.meta.dirname);',
            ]),
        ],
        [
          has.computed && 1,
          () => `if (process.argv[9]) ${r.word("require import")}(${r.pick(["", '"./m" + '])}process.argv[9]);`,
        ],
        [
          has.jobs && m.n < firstPackage && 2,
          () => `${r.pick(["Promise.resolve().then", "queueMicrotask"])}(() => { ${probe()} });`,
        ],
        [has.throws && m.n && 1, () => `${r.pick(["if (log) ", "if (process.argv.length) "])}throw "from ${m.n}";`],
        [has.missing && m.isCommonJS && 1, () => log(`require("${r.word("./missing missing node:missing")}")`)],
        [
          has.meta && 2,
          () =>
            log(
              r.pick(
                m.isCommonJS
                  ? [
                      "require.main === module",
                      "this === module.exports",
                      "typeof __dirname",
                      "typeof require",
                      "arguments.length > 0",
                    ]
                  : [
                      "import.meta.main",
                      "typeof import.meta.url",
                      "typeof require",
                      "typeof __dirname",
                      "(function () { return this; })()",
                    ],
              ),
            ),
        ],
        [
          has.objects && m.isCommonJS && m.n < firstPackage && 2,
          () =>
            log(
              r.pick([
                "module.loaded",
                "module.children.length",
                "!module.parent",
                "module.id === '.'",
                "typeof module.require",
              ]),
            ),
        ],
        [m.isCommonJS && 0.2, () => "if (process.argv.length > 9) return;"],
        [
          has.eval && m.n < firstPackage && 2,
          () => log(`eval(${JSON.stringify(r.pick(seen.filter(e => !e.includes("require("))) ?? "0")})`),
        ],
      ),
    );
    for (const line of extra)
      lines.splice(r.chance(0.6) || m.n >= firstPackage ? lines.length : r.below(lines.length + 1), 0, line);
    const state = JSON.stringify(m.n < firstPackage ? "state" : "state/index.js");
    files[m.path] =
      [
        m.isTyped ? "// @ts-nocheck // kept" : "",
        m.isCommonJS && r.chance(0.5) ? '"use strict";' : "",
        (m.isCommonJS
          ? `var { $lines, $later } = require(${state}); module.exports;`
          : `import { $lines, $later } from ${state};`) + " // kept",
        HELPERS(has.buffered, has.names),
        m.isCommonJS && r.chance(0.3)
          ? r.pick(['Object.defineProperty(exports, "__esModule", { value: true });', "exports.__esModule = true;"])
          : "",
        ...(r.chance(0.8) || m.isCommonJS || m.n >= firstPackage ? [...heads, ...lines] : [...lines, ...heads]),
        ...(m.n
          ? []
          : [
              ...seen.map(log),
              `setTimeout(async () => { for (const f of $later) await f(); console.log($lines.join("\\n")); }); // kept`,
            ]),
      ]
        .filter(Boolean)
        .join("\n") + "\n";
  }
  files["node_modules/state/index.js"] =
    (share ? "exports.$lines = [], exports.$later = [];" : "export const $lines = [], $later = [];") + " // kept\n";
  if (r.chance(0.2) && modules.every(m => !m.isCommonJS || /\.c.s$/.test(m.path)))
    files["package.json"] = '{ "type": "module" }';
  files["node_modules/state/package.json"] = "{} // kept\n";
  return {
    cases: [files],
    modes:
      "closed closed closed closed closed closed closed open open linked linked linked parts sealed unbundled minified".split(
        " ",
      ),
  };
}
