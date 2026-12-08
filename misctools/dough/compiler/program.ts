import { insides, kin } from "./ir.ts";
// The declarations of all files, with every offset and constant that comes from today's C, C++ and Rust filled in.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import {
  BUILT_IN,
  CompileError,
  type Decl,
  type Expr,
  type Field,
  type Fn,
  type Layout,
  type Param,
  parse,
  type Pos,
  type Type,
} from "./syntax.ts";

export const SIZES: Record<string, number> = {
  u8: 1,
  bool: 1,
  u16: 2,
  u32: 4,
  i32: 4,
  u64: 8,
  i64: 8,
  int: 8,
  word: 8,
  w32: 4,
  w16: 2,
  w8: 1,
  upto: 4,
};
export type Facts = Map<string, bigint>;

export class Program {
  decls = new Map<string, Decl>();
  entries: Fn[] = [];
  includes: string[] = [];
  enumItems = new Map<string, [string, Expr]>();
  exported?: Set<string>;
  lines = { trusted: 0, checked: 0 };
  flags = new Map<string, boolean>();
  constructor(
    files: string[],
    public facts: Facts = new Map(),
    read = (f: string) => readFileSync(f, "utf8"),
  ) {
    const sizes = new Map<Decl, number>();
    for (const file of files) {
      const src = read(file),
        all = parse(src, basename(file)),
        text = src.split("\n");
      all.forEach((d, k) => {
        const n = text
          .slice(d.pos.line - 1, (all[k + 1]?.pos.line ?? text.length + 1) - 1)
          .filter(l => l.trim() && !l.trim().startsWith("//")).length;
        this.lines[
          /^(tagged|foreign|sys|global|include|owned|service)$/.test(d.k) ||
          (d.k === "layout" && d.trusted) ||
          (d.k === "fn" && d.trusted) ||
          (d.k === "const" && d.e.k === "c")
            ? "trusted"
            : "checked"
        ] += n;
        // Who calls an event is trusted to pass what it says.
        if (
          d.k === "fn" &&
          !d.trusted &&
          (d.vouched || (d.entry?.kind === "export" && d.named === false && d.entry.symbol !== `Dough_p_${d.name}`))
        ) {
          this.lines.trusted++;
          this.lines.checked--;
        }
        if (d.k === "include") {
          this.includes.push(d.text);
          return;
        }
        sizes.set(d, n);
        const once = (name: string) => {
          if (
            this.decls.has(name) ||
            this.enumItems.has(name) ||
            BUILT_IN.has(name) ||
            (d.k !== "fn" &&
              (name in SIZES || /^(bytes|text|rows|room|values|v16|v32|mark|chars|lit|w\d+)$/.test(name)))
          )
            throw new CompileError(d.pos, `"${name}" is declared twice`, "name");
          return name;
        };
        this.decls.set(once(d.name), d);
        if (d.k === "fn" && d.entry) this.entries.push(d);
        if (d.k === "flags")
          for (const [name, e] of d.items)
            this.decls.set(once(name.toUpperCase()), {
              k: "const",
              pos: d.pos,
              name: name.toUpperCase(),
              e,
              word: true,
            } as any);
        if (d.k === "enum") for (const [name, e] of d.items) this.enumItems.set(once(name), [d.name, e]);
      });
    }
    for (const d of this.decls.values())
      if (d.k === "tagged")
        for (const c of d.cases)
          if (this.decls.has(c.name) || this.enumItems.has(c.name))
            throw new CompileError(this.decls.get(c.name)?.pos ?? d.pos, `"${c.name}" is declared twice`, "name");
    // What an object is only for as long as a field says so cannot be written down: the type would not tell.
    const passing = new Set(
      [...this.decls.values()].flatMap(l =>
        l.k === "layout"
          ? l.states
              .filter(
                s =>
                  s.as &&
                  !s.forGood &&
                  !s.stays &&
                  this.chain(l).some(x =>
                    x.fields.some(
                      f =>
                        !f.fixed &&
                        !f.state &&
                        JSON.stringify(s.when, (k, v) =>
                          k === "pos" ? undefined : typeof v === "bigint" ? 0 : v,
                        ).includes(`"name":"${f.name}"`),
                    ),
                  ),
              )
              .flatMap(s => [s.as!, `${l.name}.${s.name}`])
          : [],
      ),
    );
    const written = (x: any) => {
      if (!x || typeof x !== "object" || x instanceof Uint8Array) return;
      for (const t of [x.ty, x.ret])
        if (
          t?.name &&
          (passing.has(t.name) ||
            (t.state &&
              this.decls.get(t.name)?.k === "layout" &&
              this.state(this.decls.get(t.name) as Layout, t.state)?.[1].as &&
              passing.has(this.state(this.decls.get(t.name) as Layout, t.state)![1].as!)))
        )
          throw new CompileError(t.pos, `Only a primitive says that this is a ${t.name}`, "trusted");
      for (const k in x) if (k !== "pos") written(x[k]);
    };
    for (const d of this.decls.values()) if (/^(fn|layout|record|bundle)$/.test(d.k) && !(d as Fn).trusted) written(d);
    // What a primitive calls is checked for itself, and trusted to do what it says.
    const relied = new Set<Decl>(),
      rely = (x: any) => {
        if (!x || typeof x !== "object" || x instanceof Uint8Array) return;
        const d = this.decls.get(
          x.k === "call" ? (x.f?.name ?? x.name) : x.how ? `put_${x.how}` : x.k === "put" ? "copy" : "",
        );
        if (d?.k === "fn" && !relied.has(d)) {
          relied.add(d);
          rely(d.body);
        }
        for (const k in x) if (k !== "pos") rely(x[k]);
      };
    for (const d of this.decls.values()) if (d.k === "fn" && d.trusted) rely(d.body);
    for (const d of relied)
      if (!(d as Fn).trusted) {
        this.lines.trusted += sizes.get(d)!;
        this.lines.checked -= sizes.get(d)!;
        if (process.env.RELIED) console.error((d as Fn).name, sizes.get(d));
      }
    // What serves is known by its number, which is in the low bits of what it hands out.
    for (const s of [...this.decls.values()])
      if (s.k === "service") {
        const outside = this.get("enum", s.of, s.pos)
            .items.slice(1)
            .map(i => i[0]),
          text: string[] = [];
        // Whoever serves a number has one name, so that all of it is by the same author, who is asked here.
        for (const [k, m] of [
          ...s.methods,
          {
            name: "close",
            params: [{ pos: s.pos, name: "it", ty: { pos: s.pos, name: "handle" } }] as Param[],
            gives: false,
          },
        ].entries()) {
          const params = m.params.map(
              x => `${x.name}: ${x.ty.name === "handle" ? "word" : (x.ty.mut ? "mut " : "") + x.ty.name}`,
            ),
            names = m.params.map(x => x.name).join(", "),
            held = m.params.find(x => x.ty.name === "handle"),
            result = m.name === "close" ? "" : " -> int";
          const writes = m.params.filter(x => x.ty.mut).map(x => `${x.ty.name}.owned`);
          for (const o of outside)
            text.push(
              `foreign ${s.name}_${o}_${m.name}(asked: int, ${params.join(", ")})${result} quiet asks${writes.length ? ` writes ${writes.join(", ")}` : ""} = "Dough_${s.name}_${o}"`,
            );
          text.push(
            `primitive ${s.name.toLowerCase()}_${m.name}(${[...(held ? [] : [`source: ${s.of}`]), ...params].join(", ")})${result} {`,
            ...outside.map(
              o =>
                `if ${held ? `(${held.name} & 7) == bits(${o})` : `source == ${o}`} {\n${result ? "return " : ""}${s.name}_${o}_${m.name}(${k}, ${names})\n${result ? "" : "return\n"}}`,
            ),
            "trap",
            "}",
          );
        }
        text.push(
          ...outside.map(o => `foreign ${s.name}_${o}_is(asked: int, it: word) -> int quiet = "Dough_${s.name}_${o}"`),
          `primitive proc serves_${s.of}(source: word, it: word) -> int = "Dough_x_serves_${s.of}" {`,
          ...outside.map(o => `if source == bits(${o}) { return ${s.name}_${o}_is(${s.methods.length + 1}, it) }`),
          "return 0",
          "}",
        );
        for (const d of parse(text.join("\n") + "\n", `service ${s.name}`) as Fn[]) {
          this.made(d);
          if (d.entry) {
            d.releases = true;
            this.entries.push(d);
          }
        }
      }
    for (const l of this.decls.values())
      if (l.k === "layout")
        for (const x of l.fields)
          if (l.fields.some(o => o !== x && o.name === x.name && o.state === x.state))
            throw new CompileError(x.pos, `"${x.name}" is declared twice`, "name");
    const within = (l: Layout, above: Layout[]) => {
      if (above.includes(l)) throw new CompileError(l.pos, `${l.name} is in itself`, "layout");
      for (const n of [l.base, ...l.fields.filter(x => x.inline || x.pile).map(x => x.ty.name)]) {
        const d = this.decls.get(n!);
        if (d?.k === "layout") within(d, [l, ...above]);
      }
    };
    for (const l of this.decls.values()) if (l.k === "layout") within(l, []);
    // Piles that say how much room they start with share one piece of memory.
    for (const l of this.decls.values())
      if (l.k === "layout" && l.fields.some(x => x.room))
        l.fields.push({
          pos: l.pos,
          name: "%furniture",
          ty: { pos: l.pos, name: "word" },
          fixed: false,
          inline: false,
          cache: false,
          holds: false,
        });
    for (const l of this.decls.values())
      if (l.k === "layout")
        for (const x of l.fields) {
          if (x.room && !(x.pile && l.lives === "owner"))
            throw new CompileError(x.pos, "Only the pile of an owner starts with room", "type");
          const d = this.decls.get(x.ty.name),
            handle = d?.k === "owned" && !!d.ends && !x.ty.lent,
            holds = x.pile || handle || (x.inline && d?.k === "layout" && this.owns(d));
          if (
            holds &&
            !(l.swept && l.lives === "gc" && x.inline && (d as Layout).lives === "owner") &&
            (!/^(owner|row)$/.test(l.lives) ||
              l.base ||
              l.native ||
              l.states.length ||
              x.ty.count ||
              x.list ||
              x.shared ||
              x.at ||
              l.fields.some(o => o.under))
          )
            throw new CompileError(x.pos, `Nothing gives back what "${x.name}" holds`, "linear");
          if (x.pile && d?.k === "layout" ? d.lives !== "row" : x.pile && x.ty.name !== "bytes")
            throw new CompileError(x.pos, "A pile is of bytes or of rows", "type");
        }
    // What an object owns is given back with it. Nobody writes that by hand.
    for (const l of [...this.decls.values()])
      if (l.k === "layout" && (l.lives === "owner" || l.swept) && this.owns(l)) {
        const [made] = parse(
          `proc release_${l.name}(it: ${l.swept ? "" : "mut "}${l.name}) = "${l.swept ?? `Dough_release_${l.name}`}" {\n${this.releasing(l, "it", 0).join("\n")}\n}\n`,
          `release of ${l.name}`,
        ) as Fn[];
        made.releases = true;
        this.made(made);
        this.entries.push(made);
      }
    const layouts = [...this.decls.values()].filter(l => l.k === "layout"),
      above = (l: Layout, out = new Set<string>()) => {
        if (!out.has(l.name)) {
          out.add(l.name);
          for (const x of layouts) if (x.name === l.base || x.states.some(s => s.as === l.name)) above(x, out);
        }
        return out;
      };
    for (const l of layouts)
      for (const a of above(l))
        for (const [x, y] of [
          [l.name, a],
          [a, l.name],
        ])
          (kin.get(x) ?? kin.set(x, new Set()).get(x)!).add(y);
    for (const l of this.decls.values())
      if (l.k === "layout")
        for (const s of l.states)
          for (const ev of s.endsOn)
            if (!this.entries.some(f => f.entry!.ends?.join() === [l.name, s.name, ev].join()))
              throw new CompileError(
                s.pos,
                `${l.name}.${s.name} ends on "${ev}", and no event handles that`,
                "coverage",
              );
  }
  private made(d: Fn) {
    if (this.decls.has(d.name))
      throw new CompileError(this.decls.get(d.name)!.pos, `"${d.name}" is declared twice`, "name");
    this.decls.set(d.name, d);
  }
  /** All that a layout can say without being trusted. */
  private plain(l: Layout) {
    const no = (x: { pos: Pos }, what: string): never => {
        throw new CompileError(x.pos, `Only a trusted layout ${what}`, "trusted");
      },
      placed = !!l.size,
      has = (x: any, all: string) => all.split(" ").find(k => x[k] !== undefined && x[k] !== false);
    if (!/^(owner|row|scope)$/.test(l.lives)) no(l, `lives "${l.lives}"`);
    const more = has(l, "rust base blob ends swept ours pages cells");
    if (more || l.states.length || (l.lives !== "scope" && (l.settled || l.always))) no(l, `has ${more ?? "that"}`);
    const isNumber = (f?: Field) => !!f && !f.pile && !f.inline && !f.ty.count && /^(u8|u16|u32|u64)$/.test(f.ty.name);
    for (const f of l.fields) {
      const t = f.ty,
        d = this.decls.get(t.name),
        more =
          has(f, "cache weak list counts borrowed hidden shared holds until path align init unset") ??
          has(t, "state optional to lasting lent any"),
        none = (of: object, all: string) => {
          const k = has(of, all);
          if (k) no(f, `has "${k}" here`);
        };
      if (more) no(f, `has "${more}"`);
      if (!f.at === placed) no(f, "says where some fields are");
      if (
        !f.pile &&
        !t.of &&
        !t.count &&
        !f.inline &&
        (t.name in SIZES || /^v(16|32)$/.test(t.name) || d?.k === "enum" || d?.k === "flags")
      ) {
        none(t, isNumber(f) ? "mut" : "mut min");
        if (
          /^(int|i32|i64)$/.test(t.name) ||
          (f.fixed && l.lives === "row") ||
          (t.name === "upto" && l.lives !== "row") ||
          (f.under && (!placed || f.fixed || !this.anyBits(f))) ||
          (f.at && this.constant(f.at) < 0n)
        )
          no(f, `has "${f.name}" like that`);
        continue;
      }
      none(f, "at under");
      none(t, "min");
      if (f.pile) {
        none(f, "fixed inline");
        none(t, "mut count of slack spill lead");
      } else if (t.of) {
        const n = l.fields.find(o => o.name === t.of);
        none(f, "inline");
        none(t, "mut count spill");
        if (
          !/^(bytes|rows)$/.test(t.name) ||
          l.lives !== "scope" ||
          !isNumber(n) ||
          n!.fixed !== f.fixed ||
          l.fields.some(o => o !== f && o.ty.of === t.of)
        )
          no(f, `measures "${f.name}" like that`);
      } else if (t.count) {
        none(f, "fixed inline");
        none(t, "lead");
        if (
          t.name !== "bytes" ||
          !t.mut ||
          this.constant(t.count) < 1n ||
          this.constant(t.count) > 65536n ||
          (t.slack ?? 0) > 64 ||
          (t.spill ?? 0) > 64
        )
          no(f, "has several of these");
      } else if (f.inline) {
        none(f, "fixed");
        none(t, "mut");
        if (d?.k !== "layout" || d.lives !== "owner") no(f, `has a ${t.name} in it`);
      } else if (d?.k === "owned" && d.ends) {
        none(f, "fixed");
        none(t, "mut");
      } else no(f, `refers to a ${t.name}`);
    }
    const ofFixed = (e: Expr): boolean =>
      (e.k === "call" && (e.f as any).name === "low" && e.args.every(ofFixed)) ||
      e.k === "num" ||
      (e.k === "name"
        ? (f =>
            f
              ? f.fixed && (isNumber(f) || f.ty.name === "word") && !l.fields.some(o => o.ty.of === f.name)
              : this.decls.get(e.name)?.k === "const")(l.fields.find(f => f.name === e.name))
        : e.k === "bin" && ofFixed(e.a) && ofFixed(e.b));
    for (const e of l.always ?? [])
      if (!ofFixed(e)) throw new CompileError(e.pos, "This is about a field that changes", "state");
    const size = this.sizeOfLayout(l),
      room = l.fields.reduce(
        (n, f) =>
          n +
          (f.room
            ? f.room * (f.ty.name === "bytes" ? 1 : this.sizeOfLayout(this.get("layout", f.ty.name, f.pos))) + 128
            : 0),
        0,
      );
    if (size < 1 || size > (l.lives === "row" ? 4096 : 65536) || room > 65536)
      throw new CompileError(l.pos, `${l.name} is too large, or empty`, "layout");
  }
  anyBits = (f: Field) => /^(u8|u16|u32|word|w\d+|v16|v32)$/.test(f.ty.name) && !f.ty.min && !f.fixed && !f.pile;
  startsEmpty(l: Layout): boolean {
    return (
      !l.states.length &&
      !l.always &&
      !l.base &&
      l.fields.every(f => {
        const d = this.decls.get(f.ty.name);
        return (
          f.pile ||
          d?.k === "owned" ||
          d?.k === "flags" ||
          (d?.k === "layout"
            ? f.inline && this.startsEmpty(d)
            : d?.k === "enum"
              ? d.items.some(i => !this.constant(i[1]))
              : (f.ty.name in SIZES || /^v\d+$/.test(f.ty.name) || (f.ty.name === "bytes" && !!f.ty.count)) &&
                (!f.ty.min || (this.constant(f.ty.min) <= 0n && this.constant(f.ty.max!) >= 0n)))
        );
      })
    );
  }
  /** All that can change with an object. */
  familiesIn(l: Layout): string[] {
    return [
      l.name,
      ...l.fields.flatMap(f => {
        const d = this.decls.get(f.ty.name);
        return d?.k === "layout" && (f.pile || f.inline)
          ? this.familiesIn(d)
          : f.pile
            ? [`bytes:${l.name}.${f.name}`]
            : [];
      }),
    ];
  }
  owns(l: Layout): boolean {
    return (
      !!l.ends ||
      l.fields.some(f => {
        const d = this.decls.get(f.ty.name);
        return (
          f.pile || (d?.k === "owned" && !!d.ends && !f.ty.lent) || (f.inline && d?.k === "layout" && this.owns(d))
        );
      })
    );
  }
  releasing(l: Layout, it: string, depth: number): string[] {
    return [
      ...(l.ends ? [`${l.ends}(${it})`] : []),
      ...l.fields.flatMap(f => {
        const d = this.decls.get(f.ty.name),
          at = `${it}.${f.name}`,
          i = `i${depth}`;
        if (f.pile)
          return [
            ...(d?.k === "layout" && this.owns(d)
              ? [
                  `for ${i} in 0..${at}.count {`,
                  `if ${i} >= ${at}.count { break }`,
                  ...this.releasing(d, `${at}[${i}]`, depth + 1),
                  "}",
                ]
              : []),
            `give_pile(${at})`,
          ];
        return d?.k === "owned"
          ? [`${at} = none`]
          : f.inline && d?.k === "layout" && this.owns(d)
            ? d.lives === "owner" && d.fields.length > 3
              ? [`release_${d.name}(${at})`]
              : this.releasing(d, at, depth)
            : [];
      }),
      ...(l.fields.some(f => f.room) ? [`give_furniture(${it})`] : []),
    ];
  }
  get<K extends Decl["k"]>(k: K, name: string, pos: Pos): Extract<Decl, { k: K }> {
    const d = this.decls.get(name);
    if (d?.k !== k) throw new CompileError(pos, `No ${k} is called "${name}"`);
    return d as any;
  }
  chain(l: Layout): Layout[] {
    return l.base ? [l, ...this.chain(this.get("layout", l.base, l.pos))] : [l];
  }
  field(l: Layout, name: string): [Layout, Field] | undefined {
    for (const x of this.chain(l)) {
      const f = x.fields.find(f => f.name === name);
      if (f) return [x, f];
    }
  }
  state(l: Layout, name: string) {
    for (const x of this.chain(l)) {
      const s = x.states.find(s => s.name === name);
      if (s) return [x, s] as const;
    }
  }
  fact(lang: string, text: string, pos: Pos) {
    const v = this.facts.get(`${lang}:${text}`);
    if (v === undefined) throw new CompileError(pos, `The layout probe has no value for ${lang} "${text}"`);
    return v;
  }
  private pending = new Set<object>();
  constant(e: Expr): bigint {
    if (e.k === "num") return e.v;
    if (e.k === "c") return this.fact(e.lang, e.text, e.pos);
    if (e.k === "un" && e.op !== "!")
      return e.op === "-" ? -this.constant(e.a) : BigInt.asUintN(64, ~this.constant(e.a));
    if (e.k === "call" && e.f.k === "name" && e.f.name === "size_of")
      return BigInt(this.sizeOfLayout(this.get("layout", (e.args[0] as any).name, e.pos)));
    if (e.k === "call" && e.f.k === "name" && e.f.name === "by_cpu")
      return this.constant(e.args[+!!this.flags.get("ARM")]);
    if (e.k === "name") {
      const d = this.decls.get(e.name);
      if (d?.k === "const") {
        if (this.pending.has(d)) throw new CompileError(e.pos, `"${e.name}" is made of itself`);
        this.pending.add(d);
        try {
          return this.constant(d.e);
        } finally {
          this.pending.delete(d);
        }
      }
      const it = this.enumItems.get(e.name);
      if (it) return this.constant(it[1]);
    }
    if (e.k === "bin") {
      const a = this.constant(e.a),
        b = this.constant(e.b);
      if ((e.op === "/" && !b) || (/<<|>>/.test(e.op) && (b < 0n || b > 63n)))
        throw new CompileError(e.pos, "This has no value");
      switch (e.op) {
        case "+":
          return a + b;
        case "-":
          return a - b;
        case "*":
          return a * b;
        case "/":
          return a / b;
        case "|":
          return a | b;
        case "&":
          return a & b;
        case "^":
          return a ^ b;
        case "<<":
          return a << b;
        case ">>":
          return a >> b;
      }
    }
    throw new CompileError(e.pos, "This has to be known when the program is compiled");
  }
  private offsetText = (l: Layout, path: string) =>
    l.lang === "rust" ? `${l.native}.${path}` : `OFFSET((${l.native}), ${path})`;
  private sizeText = (l: Layout, path?: string) =>
    l.lang === "rust"
      ? `size ${l.native}${path ? "." + path : ""}`
      : path
        ? `SIZE((${l.native}), ${path})`
        : `sizeof(${l.native})`;
  offsetOf(l: Layout, f: Field) {
    return Number(
      f.at
        ? this.constant(f.at)
        : l.native
          ? this.fact(l.lang, this.offsetText(l, f.path ?? f.name), f.pos)
          : this.arranged(l).at.get(f)!,
    );
  }
  sizeOfLayout(l: Layout): number {
    return Number(
      l.size
        ? this.constant(l.size)
        : l.native
          ? this.fact(l.lang, this.sizeText(l), l.pos)
          : l.blob
            ? this.sizeOfLayout(this.get("layout", l.base!, l.pos))
            : this.arranged(l).size,
    );
  }
  /** What belongs to the program alone is laid out here: one field after the other, behind what it extends. */
  private places = new Map<Layout, { at: Map<Field, number>; size: number; align: number }>();
  arranged(l: Layout) {
    if (this.places.has(l)) return this.places.get(l)!;
    const base = l.base ? this.get("layout", l.base, l.pos) : undefined,
      at = new Map<Field, number>(),
      blob = l.blob && Number(this.fact("c", this.offsetText(base!, l.blob), l.pos));
    let end = l.blob ? blob + 8 : base ? this.sizeOfLayout(base) : 0,
      most = base ? this.alignOfLayout(base) : 1;
    const room = (f: Field) =>
      this.sizeOf(f) + (f.ty.name === "bytes" && f.ty.count ? Math.max(f.ty.slack ?? 0, f.ty.spill ?? 0) : 0);
    // What another thread or Rust gets at has to be aligned wherever the object is.
    const must = (x: Layout): number =>
        Math.max(x.open ? 8 : 1, x.base ? must(this.get("layout", x.base, x.pos)) : 1, ...x.fields.map(mustOf)),
      mustOf = (f: Field) => {
        const d = this.decls.get(f.ty.name);
        return f.shared ? this.sizeOf(f) : f.pile ? 8 : f.inline && d?.k === "layout" ? must(d) : 1;
      };
    for (const f of l.fields)
      if (f.at) {
        end = Math.max(end, Number(this.constant(f.at)) + room(f));
        if (Number(this.constant(f.at)) % mustOf(f))
          throw new CompileError(f.pos, `"${f.name}" is not aligned`, "layout");
      }
    for (const f of l.fields)
      if ((f.align ?? 8) % mustOf(f)) throw new CompileError(f.pos, `"${f.name}" is not aligned`, "layout");
    if ((l.size && Number(this.constant(l.size)) % must(l)) || (l.blob && blob % 8))
      throw new CompileError(l.pos, `${l.name} is not aligned`, "layout");
    most = Math.max(most, must(l));
    for (const f of l.fields) {
      if (f.at || this.isGhost(f)) continue;
      const d = this.decls.get(f.ty.name),
        a =
          f.align ??
          (f.list || f.pile || (f.inline && f.ty.of)
            ? 8
            : f.inline && d?.k === "layout"
              ? this.alignOfLayout(d)
              : f.ty.name === "bytes" && f.ty.count
                ? 1
                : this.sizeOf({ ...f, ty: { ...f.ty, count: undefined } }));
      if (f.list) end = Math.ceil(end / 8) * 8 + 8;
      end = Math.ceil(end / a) * a;
      at.set(f, end);
      end += room(f);
      most = Math.max(most, a);
    }
    if (l.blob && end > blob + Number(this.fact("c", this.sizeText(base!, l.blob), l.pos)))
      throw new CompileError(l.pos, `${l.name} does not fit into ${l.blob}`, "layout");
    if (l.size && end > this.constant(l.size)) throw new CompileError(l.pos, `${l.name} needs ${end} bytes`, "layout");
    return this.places.set(l, { at, size: Math.ceil(end / most) * most, align: most }).get(l)!;
  }
  alignOfLayout = (l: Layout): number => (l.native ? 8 : this.arranged(l).align);
  sizeOf(f: Field): number {
    const t = f.ty,
      d = this.decls.get(t.name);
    if (f.pile) return 24;
    if (d?.k === "linear" || (f.inline && t.of)) return 0;
    if (t.count)
      return (
        Number(this.constant(t.count)) *
        (d?.k === "layout" && f.inline ? this.sizeOfLayout(d) : t.name === "bytes" ? 1 : (SIZES[t.name] ?? 8))
      );
    return f.inline && d?.k === "layout"
      ? this.sizeOfLayout(d)
      : d?.k === "enum"
        ? 1
        : d?.k === "flags"
          ? 4
          : t.name === "v16"
            ? 16
            : t.name === "v32"
              ? 32
              : (SIZES[t.name] ?? 8);
  }
  isGhost = (f: Field) => this.decls.get(f.ty.name)?.k === "linear";

  /** Everything to ask the C++ compiler and rustc. */
  questions(): [string, string][] {
    const out = new Map<string, [string, string]>(),
      ask = (lang: string, text: string) => out.set(`${lang}:${text}`, [lang, text]);
    const walk = (x: any) => {
      if (!x || typeof x !== "object" || x instanceof Uint8Array) return;
      if (x.k === "c" && x.lang) ask(x.lang, x.text);
      for (const k in x) if (k !== "pos") walk(x[k]);
    };
    for (const d of this.decls.values()) {
      walk(d);
      if (d.k === "layout" && d.blob) {
        const base = this.get("layout", d.base!, d.pos);
        ask("c", this.offsetText(base, d.blob));
        ask("c", this.sizeText(base, d.blob));
      }
      if (d.k !== "layout" || !d.native) continue;
      if (!d.size) ask(d.lang, this.sizeText(d));
      for (const f of d.fields)
        if (!f.at && !this.isGhost(f)) {
          ask(d.lang, this.offsetText(d, f.path ?? f.name));
          ask(d.lang, this.sizeText(d, f.path ?? f.name));
        }
    }
    return [...out.values()];
  }
  /** A field has to be as wide here as it is there. */
  checkSizes() {
    for (const l of this.decls.values()) if (l.k === "layout" && !l.trusted) this.plain(l);
    // What another thread has in hand is read once for every time that it is looked at, and in one piece.
    for (const l of this.decls.values())
      if (l.k === "layout" && !this.flags.get("LOOSE") && this.chain(l).some(x => x.fields.some(f => f.shared)))
        for (const f of l.fields)
          if (f.shared ? this.sizeOf(f) > 8 : !f.fixed)
            throw new CompileError(
              f.pos,
              `Other threads see this object: "${f.name}" is fixed, or a shared number`,
              "trusted",
            );
    for (const l of this.decls.values()) if (l.k === "layout" && !l.native) this.arranged(l);
    for (const d of this.decls.values())
      if (
        d.k === "enum" &&
        (d.items.length ? d.items : [["", { k: "num", v: -1n, pos: d.pos }] as never])
          .map(i => this.constant(i[1]))
          .sort((a, b) => Number(a - b))
          .some((v, i, all) => v < 0n || v > 255n || v !== all[0] + BigInt(i))
      )
        throw new CompileError(d.pos, "These are bytes that follow each other", "layout");
    for (const d of this.decls.values())
      if (
        d.k === "table" &&
        (!/^u(8|16|32|64)$/.test(d.ty) ||
          !d.items.length ||
          (typeof d.items === "string"
            ? d.items.length % SIZES[d.ty]
            : d.items.some(x => this.constant(x) < 0n || this.constant(x) >> BigInt(8 * SIZES[d.ty]))))
      )
        throw new CompileError(d.pos, `"${d.name}" cannot hold all of that`, "layout");
    const symbols = new Set(
      [...this.decls.values()].flatMap(d => (d.k === "foreign" || d.k === "global" ? [d.symbol] : [])),
    );
    for (const f of this.entries) {
      const s = f.entry!.symbol;
      if (
        symbols.has(s) ||
        (/^Dough_(p_|release_|x_|cpu|choose|zero|publish|swap|begin|trap)|[^\w$]/.test(s) &&
          s !== `Dough_p_${f.name}` &&
          !f.releases) ||
        (f.named && !f.releases && !/^(Dough_|try_main$)/.test(s))
      )
        throw new CompileError(f.pos, `Something else is called "${s}"`, "name");
      symbols.add(s);
    }
    for (const l of this.decls.values())
      if (l.k === "layout")
        for (const f of l.fields)
          if (
            /^u(8|16|32)$/.test(f.ty.name) &&
            f.ty.min &&
            (this.constant(f.ty.min) < 0n || this.constant(f.ty.max!) >> BigInt(f.ty.name.slice(1)))
          )
            throw new CompileError(f.pos, `"${f.name}" cannot hold all of that`, "layout");
    for (const l of this.decls.values())
      if (l.k === "layout" && !l.native)
        for (const f of l.fields)
          if (f.ty.of && !f.fixed && l.fields.some(o => o !== f && o.ty.of === f.ty.of))
            throw new CompileError(f.pos, `"${f.ty.of}" measures something else`, "layout");
    insides.length = 0;
    for (const l of this.decls.values())
      if (l.k === "layout")
        for (const f of l.fields)
          if (f.ty.name === "bytes" && (f.ty.count || f.inline))
            insides.push({
              family: l.name,
              lo: this.offsetOf(l, f),
              hi: f.ty.count ? this.offsetOf(l, f) + this.sizeOf(f) : Infinity,
            });
    // Only what is valid with any bits shares its place, apart from what is written first and then written over.
    const anyBits = this.anyBits;
    for (const l of this.decls.values())
      if (l.k === "layout" && !l.native && !l.states.length && l.fields.every(f => f.at))
        for (const a of l.fields)
          for (const b of l.fields)
            if (
              a !== b &&
              (!anyBits(a) || a.hidden) &&
              !(b.under && anyBits(b)) &&
              this.offsetOf(l, a) < this.offsetOf(l, b) + this.sizeOf(b) &&
              this.offsetOf(l, b) < this.offsetOf(l, a) + this.sizeOf(a)
            )
              throw new CompileError(a.pos, `"${a.name}" shares its place with "${b.name}"`, "layout");
    for (const l of this.decls.values())
      if (l.k === "layout" && l.native)
        for (const f of l.fields) {
          if (f.at || this.isGhost(f) || (f.inline && !f.ty.count)) continue;
          const there = Number(this.fact(l.lang, this.sizeText(l, f.path ?? f.name), f.pos)),
            here = this.sizeOf(f);
          if (f.ty.count ? here > there : here !== there)
            throw new CompileError(
              f.pos,
              `${l.name}.${f.name} has ${here} bytes here and ${there} in ${l.native}`,
              "layout",
            );
        }
  }
  headers = () =>
    [
      ...this.includes.map(i => `#include ${i.startsWith("<") ? i : JSON.stringify(i)}`),
      ...[...this.decls.values()].flatMap(l =>
        l.k === "layout" && l.parts
          ? [`struct ${l.native} { ${l.parts.map(([n, t]) => `${t} ${n};`).join(" ")} };`]
          : [],
      ),
    ].join("\n");
  probeSource(): string {
    const q = this.questions().filter(([lang]) => lang === "c");
    return `${this.headers()}
#include <stdio.h>
#include <string.h>
template<typename> struct Unparen; template<typename T> struct Unparen<void(T*)> { using type = T; };
#define STRIP(...) __VA_ARGS__
#define TYPE(T) Unparen<void(STRIP T*)>::type
#define OFFSET(T, path) ((uintptr_t) &reinterpret_cast<const volatile char&>(((TYPE(T)*) 0x4000)->path) - 0x4000)
#define SIZE(T, path) sizeof(((TYPE(T)*) 0x4000)->path)
// The bits of a bit field, seen from the address of \`from\`.
#define BITS(T, path, from, value) [] { alignas(16) unsigned char b[sizeof(T) + 8] = {}; ((T*) b)->path = value; uint64_t v; memcpy(&v, b + OFFSET((T), from), 8); return v; }()
int main() {
${q.map(([, text]) => `  printf("%llu\\n", (unsigned long long) (${text}));`).join("\n")}
}
`;
  }
}
export const typeName = (t: Type) => t.name + (t.state ? "." + t.state : "") + (t.optional ? "?" : "");
