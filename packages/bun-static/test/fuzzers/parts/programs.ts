// Random cases from grammar.txt. Each has its own weights for the productions, so that it does a few things often.

import { readFileSync } from "node:fs";
import type { Mode } from "./batch";

export interface Case {
  seed: number;
  /** Declares `run_$`. A name that ends in `_$` gets the number of the case. */
  text: string;
  /** Of training. They lie around the counts from which the compiler does more. */
  rounds: number;
  kinds: string[];
  isAsync: boolean;
}
interface Variable {
  name: string;
  kind: string;
  isMutable?: boolean;
  /** Of a function: its result, and its parameters. */
  signature?: string[];
}
interface Place {
  variables: Variable[];
  flags: string[];
  exits: string[];
  depth: number;
  list?: string;
}

const RULES = new Map(
  readFileSync(import.meta.dir + "/grammar.txt", "utf8")
    .replace(/^\/\/.*/gm, "")
    .split(/^= /m)
    .slice(1)
    .map(rule => rule.trim().split(/\n+| ¦ /))
    .map(([name, ...productions]) => [name, productions]),
);
const KINDS = "int num num str bool arr arr obj obj fn any any map set typed iter".split(" ");
const FLAG = /^\[([a-z]+)\] /;

export function randomFrom(seed: number) {
  return () => {
    let t = (seed = (seed + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

export function generate(seed: number, { isSloppy, isMinified, isTiny, flags }: Mode): Case {
  // The bundler refuses a store to a constant.
  const isBundled = isSloppy || isMinified;
  const random = randomFrom(seed);
  const chance = (p: number) => random() < p;
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
  const times = <T>(n: number, make: (n: number) => T) => Array.from({ length: n }, (_, k) => make(k));
  const [weights, skew, confusion] = [new Map<string, number>(), pick([1, 4, 12]), pick([0, 0.01, 0.05])];
  const isAsync = chance(0.25) && !isTiny;
  const always = [isAsync && "jobs", chance(0.08) && "heavy", isSloppy ? "sloppy" : "strict"].filter(
    f => f,
  ) as string[];
  let at: Place = { variables: [], flags: always, exits: [], depth: 0 };
  let [names, budget] = [0, 0];
  const newName = () => `v${names++}${at.flags.includes("inner") ? "" : "_$"}`;

  function scoped<T>(make: () => T) {
    const outer = at;
    at = { ...at, variables: [...at.variables] };
    const result = make();
    at = outer;
    return result;
  }
  function enter(isArrow: boolean, result: string | undefined, ...flags: string[]) {
    const lost = isArrow ? /await|yield|both/ : /await|yield|both|this|super|arguments|target/;
    at.flags = [...at.flags.filter(f => !lost.test(f)), "inner", ...flags];
    at.exits = result ? [`return @${result};`] : [];
  }
  function choose(rule: string) {
    let options = RULES.get(rule)!.filter(p => !FLAG.test(p) || at.flags.includes(p.match(FLAG)![1]));
    if (budget <= 0 || at.depth > 9) options = options.slice(0, /^(s|MEMBER|BINDING)$/.test(rule) ? 2 : undefined);
    for (const p of options) weights.has(p) || weights.set(p, (0.01 + random() ** skew) * (FLAG.test(p) ? 3 : 1));
    let left = random() * options.reduce((sum, p) => sum + weights.get(p)!, 0);
    return options.find(p => (left -= weights.get(p)!) <= 0)!.replace(FLAG, "");
  }
  function variable(kind: string, test = (_: Variable): unknown => true) {
    const fits = (v: Variable) => kind === "any" || v.kind === kind || (kind === "num" && v.kind === "int");
    const found = at.variables.filter(v => fits(v) && test(v));
    return pick(chance(0.6) ? found.slice(-2) : found)?.name;
  }
  const closed = (text: string) => (/^(v[\w$]*|"\w*")$/.test(text) ? text : `(${text})`);
  /** The parameters of a tiny case are made as they are needed. */
  const given: Variable[] = [];
  function leaf(kind: string) {
    if (!isTiny || kind === "class" || (chance(0.4) && variable(kind)))
      return variable(kind) ?? closed(expand(choose(kind + "0")));
    const known = pick(given.filter(v => v.kind === kind));
    if (known && (chance(0.4) || given.length > 5)) return known.name;
    return (given.push({ name: newName(), kind }), given.at(-1)!.name);
  }
  function expression(kind: string): string {
    if (chance(confusion)) kind = pick(KINDS);
    if (budget-- <= 0 || chance(Math.min(0.1 + at.depth * 0.17, 0.75)))
      return chance(0.8) ? leaf(kind) : closed(expand(choose(kind + "0")));
    return scoped(() => {
      at.depth++;
      const f = pick(at.variables.filter(v => v.signature && (kind === "any" || v.signature[0] === kind)));
      if (f && chance(0.35)) {
        const args = chance(0.1) ? expand("@ARGS") : f.signature!.slice(1).map(expression).join(", ");
        return `(${f.name}(${args}))`;
      }
      return closed(expand(chance(0.2) ? choose("every").replace(/\bsame\b/g, kind) : choose(kind)));
    });
  }
  function statement() {
    budget--;
    const text = choose("s");
    return /^(let|const|@declare|@helper)/.test(text) ? expand(text) : scoped(() => expand(text));
  }
  const guarded = () => `try { ${scoped(statement)} } catch (e) { log(caught(e)); }`;
  function parameters(kinds: string[], isPlain: boolean) {
    const flags = at.flags;
    at.flags = flags.filter(f => !/await|yield|both/.test(f));
    const list = kinds.map((kind, n) => {
      if (isPlain || chance(0.8)) return expand(`$1@let.1.${kind}`);
      if (kind === "obj") return expand(pick(["{ a: @BINDING, @KEY: @BINDING } = {}", "$1 = {}@let.1.obj"]));
      if (n === kinds.length - 1 && chance(0.3)) return expand("...$1@let.1.arr");
      return expand(kind === "arr" && chance(0.5) ? "[@BINDING]" : `$1 = @${kind}@let.1.${kind}`);
    });
    at.flags = flags;
    return `(${list.join(", ")})`;
  }
  /** From the parameters on. */
  function functionOf(isArrow: boolean, [result, ...kinds]: string[], ...flags: string[]) {
    return scoped(() => {
      if (!isArrow && chance(0.25)) flags.push("this", "arguments", "target");
      enter(isArrow, result, ...flags);
      at.depth = Math.min(at.depth, 1);
      const head = parameters(kinds, flags.includes("plain")) + (isArrow ? " =>" : "");
      const pause = flags.includes("yield") ? "log(yield @any);" : flags.includes("await") ? "await @promise;" : "";
      const steps = pause
        ? pick([
            `@s ${pause} @s`,
            `@declare try { ${pause} @body } finally { @body }`,
            "@s @s",
            "",
            `${pause} ${pause}`,
          ])
        : pick(["", "", "", "@s", "if (@bool) @exit", "@s @s @s"]);
      return head + " " + expand(isArrow && !steps ? `@${result}` : `{ ${steps} return @${result}; }`);
    });
  }
  function helper() {
    const [name, signature] = [newName(), times(pick([1, 2, 2, 3, 3, 4, 7]), () => pick(KINDS))];
    const form = pick([
      "function",
      "function",
      "arrow",
      "arrow",
      "function*",
      "forwarder",
      isAsync ? "async" : "arrow",
    ]);
    const text =
      form === "forwarder"
        ? `const ${name} = ${expand("@forwarder")};`
        : form === "arrow"
          ? `${pick(["const", "var", "let"])} ${name} = ${functionOf(true, signature)};`
          : form === "async"
            ? `async function ${name}${functionOf(false, signature, "await")}`
            : `${form} ${name}${functionOf(false, signature, form === "function*" ? "yield" : "")}`;
    signature[0] = { "async": "promise", "function*": "iter", "forwarder": "any" }[form] ?? signature[0];
    at.variables.push({ name, kind: "fn", signature, isMutable: !text.startsWith("const") && chance(0.1) });
    return text;
  }
  function classOf(name = "") {
    return scoped(() => {
      const isInner = at.flags.includes("inner");
      const base = chance(0.5) && (chance(0.2) ? pick(["Returner", "Array", "Map", "Object"]) : leaf("class"));
      const hasPrivate = chance(0.4);
      at.flags = [...at.flags.filter(f => f !== "sloppy"), hasPrivate ? "private" : ""];
      const elements = times(pick([1, 3, 5]), () => {
        const element = choose("ELEMENT");
        return expand(isInner ? element : element.replace("@NAME", "@KEY"));
      });
      if (hasPrivate) elements.unshift(expand("#a = @v.num; #m@method.num.num get #g@getter set #g@setter"));
      const first = base
        ? pick(["super(@ARGS);", "super(@v.any);", "@guarded super($1);", "(() => super($1))();"])
        : "";
      if (chance(0.6)) elements.push(expand(`constructor($1) { @func@let.1.any ${first} this.a = @num; @s }`));
      return `class ${name} ${base ? "extends " + base : ""} { ${elements.join(" ")} }`;
    });
  }

  const SPECIAL: Record<string, (...args: string[]) => string | void> = {
    nothing() {},
    s: statement,
    guarded,
    helper,
    classOf: () => `(${classOf()})`,
    body: () => scoped(() => ((at.depth += 0.5), times(pick([1, 1, 2, 3]), statement).join(" "))),
    v: leaf,
    w: kind => (chance(0.7) && variable(kind, v => v.isMutable || (!isBundled && chance(0.005)))) || expand("@PLACE"),
    own: () => variable("class") ?? "(class {})",
    // Mostly without the names that a pattern has just declared.
    hidden: kind => scoped(() => (chance(0.95) && at.variables.splice(-2), expression(kind))),
    assign: (kind = pick(KINDS)) => expand(`@w.${kind} = @${kind}`),
    declare(kind = pick(KINDS), word = pick(["const", "let", "let", "var"])) {
      return expand(`${word} $1 = @${kind}; @${word === "const" ? word : "let"}.1.${kind}`);
    },
    shadow() {
      const v = pick(at.variables);
      if (v) return `let ${v.name} = ${expand(`@${v.kind}0`)};`;
    },
    exit: () => expand(pick([...at.exits, ...at.exits, "throw @any;"])),
    loop: () => void (at.exits = [...at.exits, "break;", "continue;"]),
    breakable: () => void (at.exits = [...at.exits, "break;"]),
    label: (name = "l" + names++) => ((at.exits = [...at.exits, `break ${name};`]), name + ":"),
    outer: (name = "l" + names++) => ((at.exits = [...at.exits, `break ${name};`, `continue ${name};`]), name + ":"),
    arrow: () => enter(true, "any"),
    func: () => enter(false, "any", "this", "arguments", "target"),
    initializer: () => enter(false, undefined, "this", "super"),
    field: kind => scoped(() => expand(`@initializer@${kind}`)),
    cb(...signature) {
      const known = chance(0.2) && variable("fn", v => !v.signature || v.signature[0] === signature[0]);
      if (known) return known;
      if (chance(0.8)) return `(${functionOf(true, signature)})`;
      return scoped(() => `(function ${chance(0.3) ? expand("$1@const.1.fn") : ""}${functionOf(false, signature)})`);
    },
    method: (...signature) => functionOf(false, signature, "this", chance(0.3) ? "super" : ""),
    getter: () => functionOf(false, ["num"], "this", chance(0.3) ? "super" : ""),
    setter: () => functionOf(false, ["any", "num"], "this", "plain"),
    generator: () => `(function* ${functionOf(false, ["any", "any"], "yield")})`,
    asyncGenerator: () => `(async function* ${functionOf(false, ["any", "any"], "yield", "await", "both")})`,
    asyncFn(kind, form = pick(["", "function"])) {
      return `(async ${form}${functionOf(!form, [kind, "any"], "await")})`;
    },
    list: () => at.list,
    forwarder: () =>
      scoped(() => {
        enter(false, "any", "this");
        const params = times(pick([0, 0, 1, 2, 3, 4]), () => expand("$1@let.1.any"));
        at.list = chance(0.5) ? "arguments" : newName();
        if (at.list !== "arguments") params.push("..." + at.list);
        const steps = pick(["", "@s", "log(@FORWARD);", "for (let i = 0; i < 2; i++) try { log(@FORWARD); } catch {}"]);
        return `(function (${params}) { ${expand(steps + " return @FORWARD;")} })`;
      }),
    wide: () => times(pick([5, 17, 40, 95, 130]), n => `k${n}: ${chance(0.1) ? leaf("any") : n}`).join(", "),
    // More live values than registers.
    pressure() {
      const values = ["@v.num * 0.5", "@v.int | 0", "@v.any", "!@v.any", "[@v.any]", "@v.num - 1", '"s" + @v.int'];
      const all = times(pick([8, 20, 40]), () => expand(`$1 = ${pick(values)}@let.1.num`));
      const list = all.map(text => text.split(" ")[0]);
      const moves = times(6, () => `${pick(list)} = ${pick(list)}${pick(["", "", " - 1"])};`).join(" ");
      return `{ let ${all}; for (let i = 0; i < 3; i++) { ${guarded()} ${moves} ${guarded()} } log([${list}]); }`;
    },
  };
  const ARGUMENT = "int|num|str|bool|arr|obj|fn|any|map|set|typed|iter|class|promise|\\d";
  const TOKEN = new RegExp(
    `\\$(\\d)|@(v|w|cb|let|const|method|field|hidden|asyncFn)((?:\\.(?:${ARGUMENT})\\b)+)|@(\\w+)`,
    "g",
  );
  function expand(template: string): string {
    const fresh: string[] = [];
    return template.replace(TOKEN, (_, n, head, tail, plain) => {
      if (n) return (fresh[n] ??= newName());
      const [name, args] = [head ?? plain, tail?.split(".").slice(1) ?? []];
      if (name === "let" || name === "const")
        return (
          at.variables.push({ name: (fresh[args[0]] ??= newName()), kind: args[1], isMutable: name === "let" }),
          ""
        );
      if (Object.hasOwn(SPECIAL, name)) return SPECIAL[name](...args) ?? "";
      if (RULES.has(name + "0")) return expression(name);
      if (name === "CATCH") return scoped(() => expand(choose(name)));
      if (name === "MEMBER" || name === "BINDING") budget--;
      return name.endsWith("0") ? closed(expand(choose(name))) : expand(choose(name));
    });
  }

  if (isTiny) {
    enter(false, "any");
    budget = pick([0, 0, 1, 2, 4]);
    const value = chance(0.4) ? choose("GUESSED") : choose(pick(["int", "num", "str", "bool", "arr", "obj", "any"]));
    const forms = [
      `return (${value});`,
      `return (${value});`,
      `if ((${value})) return 1;`,
      `return (${value}) @EQUAL @v.any;`,
    ];
    const body = expand(pick([...forms, choose("s"), `@MEDDLING return (${value});`]));
    const text = `function run_$(${given.map(v => v.name).join(", ")}) { ${body} }`;
    const kinds = given.map(v => (v.kind === "set" ? "map" : v.kind));
    return { seed, text, rounds: pick([3, 15, 120, 250, 1100, 1100]), kinds, isAsync };
  }
  const lines = times(pick([0, 2, 4, 7]), () => {
    budget = pick([2, 5, 12, 25]);
    if (chance(0.55)) return helper();
    const [name, kind, word] = [newName(), chance(0.4) ? "class" : pick(KINDS), pick(["const", "let", "var"])];
    const text = kind === "class" ? classOf(name) : expand(`${word} ${name} = @${kind}0;`);
    at.variables.push({ name, kind, isMutable: word !== "const" });
    return text;
  });
  // A sealed build runs these, and the program starts with what they have made.
  const isPrebuilt = chance(0.25) && !flags.includes("--no-function-source");
  if (isPrebuilt) {
    at.flags = [...always.filter(f => f !== "jobs"), "inner"];
    lines.unshift("let log = x => x, note = (text, x) => x, setHook = log, churn = log;");
    times(pick([3, 8]), () => ((budget = pick([3, 10])), lines.push(chance(0.6) ? expand("@declare") : guarded())));
    at.flags = always;
  }
  const kinds = [..."int num str arr obj fn".split(" "), ...times(3, () => pick(KINDS)), isAsync ? "promise" : "any"]
    .map(kind => [random(), kind === "set" ? "map" : kind] as const)
    .sort((a, b) => a[0] - b[0])
    .map(([, kind]) => kind);
  enter(false, "any", isAsync ? "await" : "");
  lines.push(`${isAsync ? "async " : ""}function run_$${parameters(kinds, true)} {`);
  if (isPrebuilt) lines.push("({ log, note, setHook, churn } = tools);");
  const caution = pick([0, 0.7, 1]);
  times(pick([2, 5, 9]), () => {
    budget = pick([6, 15, 40]);
    lines.push(chance(0.2) ? expand("@declare") : chance(caution) ? guarded() : statement());
  });
  const results = at.variables.filter(() => chance(0.4)).map(v => v.name);
  let text = `${lines.join("\n")}\nreturn [${results}];\n}`;
  // Code that runs once has its variables in the image, and other code in closures.
  if (chance(0.15)) text = `var run_$ = (() => {\n${text}\nreturn run_$;\n})();`;
  else if (isPrebuilt || chance(0.1)) text = `var run_$ = [0, 1].map(() => {\n${text}\nreturn run_$;\n})[1];`;
  return { seed, text, rounds: pick([0, 2, 15, 30, 120, 250, 1100, 1100]), kinds, isAsync };
}
