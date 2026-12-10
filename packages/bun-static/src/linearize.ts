// Trees to the lines that AOTStaticCode.cpp reads. B3 has no inliner and does not split stack slots, so both happen here.
import { NO, YES, int, wordsOf, type Node, type Procedure } from "./lir";

type Line = (string | number | bigint | Line)[];
/** A procedure, or one inlined copy of it. */
interface Frame {
  numbers: Map<Node | string, number>;
  bound: Map<Node, Line>;
  exit?: { block: number; results: number[] };
}
const SMALL = 450;
const CALLED_ONCE = 1500;
const MAX_LINES = 20000;
const rare = (block: number) => -Math.abs(block);

/** The procedures that `roots` reach, those first. Results after the first are returned at `scratch`. */
export function linearize(all: Procedure[], roots: string[], flags: Set<string>, scratch: number) {
  const byName = new Map(all.map(p => [p.name, p]));
  const sites = new Map<string, number>();
  const count = (n: Node) => {
    if (n.op === "call") sites.set(n.x, (sites.get(n.x) ?? 0) + 1);
    n.args.forEach(count);
  };
  for (const p of all) count(p.body);

  const sizes = new Map<Procedure, number>();
  const recursive = new Set<Procedure>();
  function sizeOf(n: Node): number {
    let size = +(n.op === "if" || (n.args.length > 0 && /^(?!ZExt|Trunc)[A-Z]/.test(n.op)));
    if (n.op === "call") size = inlines(byName.get(n.x)!) ? sizes.get(byName.get(n.x)!)! : 2 + n.args.length;
    const cold = n.op === "if" ? { unlikely: 1, likely: 2 }[n.args[0].op] : -1;
    return n.args.reduce((sum, a, at) => sum + sizeOf(a) / (at === cold ? 3 : 1), size);
  }
  function inlines(p: Procedure): boolean {
    if (p.inline === false) return false;
    if (sizes.get(p) === Infinity) recursive.add(p);
    if (!sizes.has(p)) sizes.set(p, Infinity).set(p, sizeOf(p.body));
    return !recursive.has(p) && (p.inline || sizes.get(p)! <= (sites.get(p.name) === 1 ? CALLED_ONCE : SMALL));
  }

  const indices = new Map(roots.map((name, n) => [name, n]));
  function procedure(root: Procedure): string {
    const slots: Line[] = [];
    const lines: Line[] = [];
    const emit = (...line: Line) => (lines.push(line), line);
    let blocks = 1;
    let variables = root.params.length;
    let cold = 0;
    let frame: Frame = { numbers: new Map(), bound: new Map(root.params.map((p, n) => [p, emit("Get", p.kind, n)])) };
    function numberOf(key: Node | string) {
      if (!frame.numbers.has(key)) frame.numbers.set(key, typeof key === "string" ? blocks++ : variables++);
      return frame.numbers.get(key)!;
    }
    const end = (...line: Line) => (emit(...line), emit("Block", blocks++));
    const enter = (block: number) => (emit("Jump", block), emit("Block", block));
    function binding<Result>([name, given]: Node[], body: () => Result) {
      const outer = frame.bound.get(name)!;
      frame.bound.set(name, value(given));
      const result = body();
      frame.bound.set(name, outer);
      return result;
    }
    function branch(n: Node, yes: number, no: number): unknown {
      const [first] = n.args;
      if (n.op === "likely") return branch(first, yes, rare(no));
      if (n.op === "unlikely") return branch(first, rare(yes), no);
      if (n.op === "let") return binding(n.args, () => branch(n.args[2], yes, no));
      if (n.op !== "if") return emit("Branch", value(n), yes, no);
      const arms = n.args.slice(1);
      const targets = arms.map(arm => (arm === YES ? yes : arm === NO ? no : blocks++));
      branch(first, targets[0], targets[1]);
      arms.forEach((arm, at) => arm === YES || arm === NO || (emit("Block", targets[at]), branch(arm, yes, no)));
    }
    function call(n: Node): Line {
      const callee = byName.get(n.x)!;
      const results = wordsOf(n.args[0]);
      const args = n.args.slice(1).map(value);
      if (inlines(callee) && (sizes.get(callee)! < 8 || (!cold && lines.length < MAX_LINES))) {
        const outer = frame;
        const exit = { block: blocks++, results: results.map(numberOf) };
        frame = { numbers: new Map(), bound: new Map(callee.params.map((p, at) => [p, args[at]])), exit };
        value(callee.body);
        frame = outer;
        emit("Oops");
        return emit("Block", exit.block);
      }
      if (!indices.has(n.x)) indices.set(n.x, indices.size);
      const first = emit("Call", results[0]?.kind ?? "v", indices.get(n.x)!, ...args);
      results.forEach((r, at) =>
        emit("Set", at ? emit("Load", r.kind, value(int(scratch)), 8 * at, 0) : first, numberOf(r)),
      );
      return first;
    }
    function value(n: Node): Line {
      const { op, kind, args, x } = n;
      switch (op) {
        case "Const":
          return emit(op, kind, x);
        case "flag":
          return value(flags.has(x) ? YES : NO);
        case "variable":
          return emit("Get", kind, numberOf(n));
        case "set":
          return emit("Set", value(args[1]), numberOf(args[0]));
        case "slot":
          if (!frame.bound.has(n)) frame.bound.set(n, (slots[slots.length] = ["Slot", x[0]]));
          return frame.bound.get(n)!;
        case "bound":
          return frame.bound.get(n)!;
        case "let":
          return binding(args, () => value(args[2]));
        case "likely":
        case "unlikely":
        case "seq":
          return args.map(value).at(-1)!;
        case "if":
        case "switch": {
          if (kind === "w" && args[1] === NO && args[2] === YES) return emit("Equal", value(args[0]), value(NO));
          const targets = args.map(() => blocks++);
          const result = kind === "v" ? -1 : variables++;
          if (op === "if") branch(args[0], targets[1], targets[2]);
          else
            emit(
              "Switch",
              value(args[0]),
              targets[1],
              ...x.map((labels: string, at: number) => labels.replace(/\S+/g, `$& ${targets[at + 2]}`)),
            );
          for (let at = 1; at < args.length; at++) {
            const isCold = +(args[0].op === (at === 1 ? "unlikely" : "likely"));
            emit("Block", targets[at]);
            cold += isCold;
            const arm = value(args[at]);
            cold -= isCold;
            if (result >= 0) emit("Set", arm, result);
            emit("Jump", targets[0]);
          }
          const join = emit("Block", targets[0]);
          return result < 0 ? join : emit("Get", kind, result);
        }
        case "loop": {
          const [body, exit] = [blocks++, blocks++];
          branch(args[0], body, exit);
          emit("Block", body);
          value(args[1]);
          branch(args[0], body, exit);
          return emit("Block", exit);
        }
        case "label":
          return enter(numberOf(x));
        case "goto":
          return end("Jump", numberOf(x));
        case "oops":
          return end("Oops");
        case "return": {
          const words = args.map(value);
          if (frame.exit) {
            frame.exit.results.forEach((result, at) => emit("Set", words[at], result));
            return end("Jump", frame.exit.block);
          }
          words.forEach((word, at) => at && emit("Store", word, value(int(scratch)), 8 * at, 0));
          return end("Return", ...words.slice(0, 1));
        }
        case "call":
          return call(n);
        case "CCall":
          return emit(op, kind, x, ...args.map(value));
        case "Load":
          return emit(op, kind, value(args[0]), ...x);
      }
      return emit(op, ...args.map(value), ...x);
    }
    value(root.body);
    emit("Oops");
    if (slots.length) splitSlots(lines, variables);

    const used = new Set(slots.length ? lines.flat() : []);
    const whole = [
      ["Block", 0],
      ["Parameters", ...root.params.map(p => p.kind)],
      ...slots.filter(s => used.has(s)),
      ...lines.filter(line => line.length),
    ];
    const numbers = new Map(whole.map((line, n) => [line, n]));
    return (
      whole.map(line => line.map(word => (typeof word === "object" ? numbers.get(word) : word)).join(" ")).join("\n") +
      "\n\n"
    );
  }
  let text = "";
  for (const name of indices.keys()) text += procedure(byName.get(name)!);
  return { text, names: [...indices.keys()] };
}

/** Turns the fields of a stack slot into variables if its address is only ever loaded from and stored to. */
function splitSlots(lines: Line[], variables: number) {
  const sets = Map.groupBy(
    lines.filter(line => line[0] === "Set"),
    line => line[2],
  );
  const aliases = new Map<unknown, Line>();
  const slotOf = (word: Line[number]) =>
    typeof word !== "object"
      ? undefined
      : word[0] === "Slot"
        ? word
        : word[0] === "Get"
          ? aliases.get(word[2])
          : undefined;
  for (let before = -1; before < aliases.size;) {
    before = aliases.size;
    for (const [variable, all] of sets) {
      const slot = slotOf(all[0][1]);
      if (slot && all.every(line => slotOf(line[1]) === slot)) aliases.set(variable, slot);
    }
  }
  for (const variable of aliases.keys()) for (const line of sets.get(variable as number)!) line.length = 0;

  const accesses = new Map<Line, Line[]>();
  const escaped = new Set<Line>();
  for (const line of lines)
    line.forEach((word, at) => {
      const slot = slotOf(word);
      if (!slot) return;
      line[at] = slot;
      if (at !== line.length - 3 || !/^(Load|Store)/.test(line[0] as string)) escaped.add(slot);
      else accesses.get(slot)?.push(line) ?? accesses.set(slot, [line]);
    });
  for (const [slot, all] of accesses) {
    const fields = [...Map.groupBy(all, line => line.at(-2)).values()];
    // A heap stands for one representation. An arm for another class may read the same offset as something else.
    if (escaped.has(slot) || fields.some(field => field.some(line => !line.at(-1) || line.at(-1) !== field[0].at(-1))))
      continue;
    for (const field of fields) {
      for (const line of field)
        if ((line[0] as string).startsWith("Store")) line.splice(0, 5, "Set", line[1], variables);
        else line.splice(0, 5, "Get", line[0] === "Load" ? line[1] : "w", variables);
      variables++;
    }
  }
}
