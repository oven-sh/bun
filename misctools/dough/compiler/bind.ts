// What Rust sees of the program. Nobody writes this by hand: it follows from the declarations.
import type { Program } from "./program.ts";
import { CompileError, type Decl, type Fn, type Layout, type Param, type Type } from "./syntax.ts";

const camel = (s: string) => s.toLowerCase().replace(/(^|_)(\w)/g, (_, __, c) => c.toUpperCase());
const SCALARS: Record<string, string> = { u8: "u8", u16: "u16", u32: "u32", w32: "u32", word: "u64", u64: "usize" };
const KEPT =
  /^(as|async|await|break|const|continue|crate|dyn|else|enum|extern|false|fn|for|if|impl|in|let|loop|match|mod|move|mut|pub|ref|return|self|static|struct|super|trait|true|type|unsafe|use|where|while|core|std|alloc|raw|bun_\w+|empty|bits|bool|usize|isize|[iu]\d+|Self|Option|Some|None|Result|Ok|Err|Box|Send|Sync|Drop|Copy|Clone|Default|Debug|Eq|PartialEq|AsRef|Deref|Held|Two|Handle|Iterator|ExactSizeIterator|FnOnce)$/;
const TROUBLED = (t: string) => `Result<bun_sys::Result<${t}>, bun_core::Error>`;

export function bindings(p: Program): string {
  const all = [...p.decls.values()],
    bound = p.entries.filter(f => f.bound),
    services = all.filter(d => d.k === "service"),
    externs = new Map<string, string>(),
    methods = new Map<string, string[]>(),
    modules = new Map<string, { items: string[]; uses: Set<string> }>();
  const no = (at: { pos: Fn["pos"] }, why: string): never => {
    throw new CompileError(at.pos, why, "boundary");
  };
  // No name of the program means something else to Rust or to what is generated here, whose own names start with `_` or have one letter.
  const small = (at: { pos: Fn["pos"] }, n: string) =>
      /^[a-z][a-z0-9_]*$/.test(n) && !KEPT.test(n) ? n : no(at, `Rust cannot call anything "${n}"`),
    big = (at: { pos: Fn["pos"] }, n: string) =>
      /^[A-Z][a-z][A-Za-z0-9]*$/.test(n) && !KEPT.test(n) ? n : no(at, `Rust cannot call anything "${n}"`);
  const handles = (l: Layout): boolean =>
    l.fields.some(f => {
      const d = p.decls.get(f.ty.name);
      return d?.k === "owned" || (d?.k === "layout" && handles(d));
    });
  if (services.length > 1) no(services[1], "What one has handed out could get to another");
  const kind = (t: Type) => p.decls.get(t.name)?.k,
    seen = new Set<string>(),
    asInput = new Set<string>();
  const see = (t: { name: string }) => {
    const d = p.decls.get(t.name);
    if (!d || seen.has(d.name) || !/^(enum|flags|layout|bundle)$/.test(d.k)) return;
    seen.add(big(d, d.name));
    if (d.k === "flags") d.items.forEach(i => small(d, i[0]));
    if (d.k === "bundle" || (d.k === "layout" && d.open)) d.fields.forEach(f => small(d, f.name));
    if (d.k === "layout" && services.length && handles(d) && !servedBy(d))
      no(d, "What one has handed out could get to another");
    if (d.k === "layout" && d.open) d.fields.forEach(f => see(f.ty));
    if (d.k === "bundle") d.fields.forEach(f => see(f.ty));
  };
  // An object that holds what a service has handed out is tied to the one that has.
  const numberIn = (l: Layout, of: string): number[] =>
    l.fields.flatMap(f => {
      const d = p.decls.get(f.ty.name);
      return f.ty.name === of
        ? f.fixed
          ? [p.offsetOf(l, f)]
          : no(l, "Who serves does not change")
        : f.inline && d?.k === "layout"
          ? numberIn(d, of).map(at => at + p.offsetOf(l, f))
          : [];
    });
  const servedBy = (l: Layout) => services.find(s => numberIn(l, s.of).length);
  const declare = (f: Fn, regs: string[]) => {
    externs.set(
      f.entry!.symbol,
      `pub fn ${f.entry!.symbol}(${regs.join(", ")})${f.ret?.name === "bytes" ? " -> Two" : f.ret || f.fallible ? " -> u64" : ""};`,
    );
    return `raw::${f.entry!.symbol}`;
  };
  const anyBits = (l: Layout) =>
    l.fields.every(f => /^(u8|u16|u32|w32|word)$/.test(f.ty.name) && !f.ty.min && !f.ty.count && !f.inline && !f.pile);
  const range = (t: Type) => [p.constant(t.min!), p.constant(t.max!)];
  const items = (d: Extract<Decl, { k: "enum" }>) => {
    const last = d.items.map(i => i[0].split("_").at(-1)),
      common = d.items.length > 1 && last.every(x => x === last[0]);
    return d.items.map(([n, e], i) => {
      if (p.constant(e) !== BigInt(i)) no(d, "What Rust sees counts from 0");
      return camel(common ? n.slice(0, n.lastIndexOf("_")) : n);
    });
  };

  for (const f of bound) {
    const b = f.bound!,
      path = b.path.split("::"),
      name = path.pop()!,
      owner = /^[A-Z]/.test(path.at(-1) ?? "") ? path.pop()! : undefined,
      bundle = owner && p.decls.get(owner)?.k === "bundle" ? p.get("bundle", owner, f.pos) : undefined;
    if (f.requires || f.entry!.legacy) no(f, "Nothing holds what is outside to this");
    if (name !== "r#match") small(f, name);
    if (path.length > 1 || (owner && (path.length || !/^(layout|bundle)$/.test(p.decls.get(owner)?.k!))))
      no(f, `Rust has no place like "${b.path}"`);
    path.forEach(m => small(f, m));
    const params: string[] = [],
      regs: string[] = [],
      args: string[] = [],
      before: string[] = [],
      sizes: string[] = [],
      lends = f.ret?.name === "bytes",
      life = lends ? "'a " : "",
      uses = new Set<string>();
    let self = bundle ? `&${life}self` : "",
      made: Layout | undefined;
    for (const { name: n, ty } of f.params) {
      const k = kind(ty),
        mine = bundle?.fields.find(x => x.name === small(f, n));
      if (mine && mine.ty.name !== ty.name) no(f, `"${n}" is something else in ${owner}`);
      see(ty);
      if (k) uses.add(ty.name);
      if (ty.name === "bytes") {
        if (ty.mut || ty.lead || ty.slack || ty.spill || ty.optional || ty.of || ty.count)
          no(f, `Rust has nothing that is like "${n}"`);
        if (mine) before.push(`let ${n}: &[u8] = self.${n}.as_ref();`);
        else params.push(`${n}: &${life}[u8]`);
        regs.push(`${n}: *const u8`, `_${n}: usize`);
        args.push(`${n}.as_ptr()`, `${n}.len()`);
        sizes.push(`${n}.len()`);
      } else if (k === "layout") {
        const l = p.get("layout", ty.name, f.pos);
        if (l.lives !== "owner" || ty.optional || (l.open && b.makes !== n && !anyBits(l)))
          no(f, `Rust cannot hold "${n}"`);
        if (servedBy(l) && (l.name !== owner || f.params.some(x => x.name !== n && x.ty.name === l.name)))
          no(f, "What one has handed out could get to another");
        regs.push(`${n}: *mut u64`);
        if (b.makes === n) {
          if (!ty.mut || !p.startsEmpty(l)) no(f, `"${n}" does not start empty`);
          made = l;
          before.push(`let mut _made = ${l.name === owner ? "Self" : l.name}::empty();`);
          args.push("(&raw mut _made).cast()");
        } else if (mine) {
          if (ty.mut) no(f, "A bundle does not change");
          args.push(`(&raw const self.${n}).cast_mut().cast()`);
        } else {
          const me = !self && !bundle && ty.name === owner && !b.makes,
            it = me ? "self" : n;
          if (me) self = `&${life}${ty.mut ? "mut " : ""}self`;
          else params.push(`${n}: &${life}${ty.mut ? "mut " : ""}${l.name}`);
          args.push(ty.mut ? `(&raw mut *${it}).cast()` : `(&raw const *${it}).cast_mut().cast()`);
        }
      } else {
        regs.push(`${n}: u64`);
        if (services.some(s => s.of === ty.name)) no(f, "Who serves is told by the type");
        else if (k === "enum") {
          params.push(`${n}: ${ty.name}`);
          args.push(`${n} as u64`);
        } else if (k === "flags") {
          asInput.add(ty.name);
          params.push(`${n}: ${ty.name}`);
          args.push(`${n}.bits()`);
        } else if (ty.name === "bool") {
          params.push(`${n}: bool`);
          args.push(`${n} as u64`);
        } else if (ty.name === "int" && ty.min && range(ty)[0] === 0n) {
          if (!b.counted) params.push(`${n}: usize`);
          before.push(`assert!(${n} <= ${range(ty)[1]});`);
          args.push(`${n} as u64`);
        } else no(f, `Rust has nothing that is like "${n}"`);
      }
    }
    if (sizes.length) before.push(`assert!((${sizes.join(" | ")}) >> 40 == 0);`);
    const call = `unsafe { ${declare(f, regs)}(${args.join(", ")}) }`,
      r = f.ret;
    let type: string,
      failed = "false",
      value: string;
    if (made) {
      if (r) no(f, "This has two results");
      type = made.name === owner ? "Self" : made.name;
      failed = "_r == 0";
      value = "_made";
    } else if (!r) {
      type = "()";
      failed = "_r == 0";
      value = "()";
    } else if (r.name === "bytes") {
      type = r.optional ? "Option<&'a [u8]>" : "&'a [u8]";
      failed = "_r.1 < 0";
      value = r.optional ? "(!_r.0.is_null()).then(|| unsafe { _r.slice() })" : "unsafe { _r.slice() }";
    } else if (b.gives) {
      if (r.name !== "u8" || (b.gives[1] && !p.get("flags", b.gives[0], f.pos).items.some(i => i[0] === b.gives![1])))
        no(f, "This does not give that");
      p.get("flags", b.gives[0], f.pos);
      see({ name: b.gives[0] });
      uses.add(b.gives[0]);
      type = b.gives[1] ? "bool" : b.gives[0];
      value = `${b.gives[0]}(_r as u8)${b.gives[1] ? `.${b.gives[1]}()` : ""}`;
    } else if (r.name === "bool") {
      type = "bool";
      value = "_r != 0";
    } else if (r.name === "int" && r.min && range(r)[0] >= 0n) {
      type = "usize";
      value = "_r as usize";
      failed = `_r == ${range(r)[0] === 1n ? 0 : range(r)[1] + 1n}`;
    } else return no(f, "Rust has nothing that is like the result");
    if (b.gives && r?.name !== "u8") no(f, "This does not give that");
    if (f.fallible && (b.gives || r?.name === "bool")) no(f, "Nothing stands for the failure of this");
    let text: string;
    if (b.counted) {
      const c = p.get("fn", b.counted, f.pos),
        index = f.params.at(-1)!.name;
      if (
        !self ||
        params.length ||
        !lends ||
        r!.optional ||
        c.requires ||
        c.params.length !== 1 ||
        c.params[0].ty.name !== owner ||
        c.params[0].ty.mut ||
        self.includes("mut") ||
        !c.ret?.min ||
        c.fallible
      )
        no(f, "This cannot be counted so");
      text = `pub fn ${name}<'a>(${self}) -> impl ExactSizeIterator<Item = &'a [u8]> + 'a { let _n = unsafe { ${declare(c, ["it: *mut u64"])}(${args[0]}) } as usize; (0.._n).map(move |${index}| { ${before.join(" ")} let _r = ${call}; unsafe { _r.slice() } }) }`;
    } else {
      let result = value;
      if (b.troubled) {
        const l = p.get("layout", owner!, f.pos),
          [, fl] = p.field(l, b.troubled) ?? no(f, "Where is the trouble kept?");
        if (fl.ty.name !== "Trouble" || !fl.inline || !f.fallible || !self) no(f, "Where is the trouble kept?");
        type = TROUBLED(type);
        result = `if ${failed} { return unsafe { raw::trouble((&raw const *self).cast::<u8>().add(${p.offsetOf(l, fl)})) }.map(Err); } Ok(Ok(${value}))`;
        see({ name: "Text" });
      } else if (f.fallible) {
        type = `Option<${type}>`;
        result = `if ${failed} { return None; } Some(${value})`;
      }
      text = `pub fn ${name}${lends ? "<'a>" : ""}(${[self, ...params].filter(Boolean).join(", ")})${type === "()" ? "" : ` -> ${type}`} { ${before.join(" ")} ${r || f.fallible ? `let _r = ${call};` : `${call};`} ${result === "()" ? "" : result} }`;
    }
    if (owner) {
      see({ name: owner });
      (methods.get(owner) ?? methods.set(owner, []).get(owner)!).push(`#[inline] ${text}`);
    } else {
      const m =
        modules.get(path.join("::")) ??
        modules.set(path.join("::"), { items: [], uses: new Set() }).get(path.join("::"))!;
      m.items.push(`#[inline] ${text}`);
      for (const u of uses) {
        m.uses.add(u);
        const d = p.decls.get(u);
        if (d?.k === "layout" && d.open) d.fields.forEach(x => kind(x.ty) && m.uses.add(x.ty.name));
      }
    }
  }

  const out: string[] = [],
    inRaw: string[] = [];
  for (const s of services) {
    const en = p.get("enum", s.of, s.pos),
      names = items(en),
      shapes = s.methods.map(m => {
        const each = (x: Param) => {
          const n = small(s, x.name),
            t = x.ty.name,
            l = p.decls.get(t);
          if (t === "handle")
            return { ty: "&Self::Handle", regs: [`${n}: u64`], arg: `&(*((${n} & !7) as *const Held<T::Handle>)).0` };
          if (t === "text")
            return {
              ty: "&bun_core::ZStr",
              regs: [`${n}: *const u8`, `_${n}: usize`],
              arg: `bun_core::ZStr::from_slice_with_nul(core::slice::from_raw_parts(${n}, _${n} + 1))`,
            };
          if (
            l?.k !== "layout" ||
            l.lives !== "owner" ||
            !x.ty.mut ||
            (l.open && !anyBits(l)) ||
            !(l.open || l.fields.some(f => f.pile)) ||
            p.alignOfLayout(l) !== 8
          )
            return no(s, `Rust cannot hold "${n}"`);
          see(x.ty);
          return { ty: `&mut ${t}`, regs: [`${n}: *mut u64`], arg: `&mut *${n}.cast::<super::${t}>()` };
        };
        return { m, parts: m.params.map(each) };
      });
    out.push(
      `pub trait ${s.name} {\n    type Handle;\n${shapes.map(({ m, parts }) => `    fn ${m.name}(${m.params.map((x, i) => `${x.name}: ${parts[i].ty}`).join(", ")}) -> ${TROUBLED(m.gives ? "Self::Handle" : "()")};`).join("\n")}\n}`,
    );
    out.push(
      `/// # Safety\n/// Only \`serve_${s.name.toLowerCase()}!\` says which number a type has.\npub unsafe trait ${s.of}: 'static { const NUMBER: u64; type Held; }`,
      `pub struct ${names[0]};\nunsafe impl ${s.of} for ${names[0]} { const NUMBER: u64 = 0; type Held = (); }`,
    );
    // If two crates serve the same number, the linker takes one of them.
    declare(p.get("fn", `serves_${s.of}`, s.pos), ["source: u64", "it: *const TypeId"]);
    inRaw.push(
      `#[inline] pub fn serves_${s.of}<T: super::${s.of}>() { assert!(T::NUMBER == 0 || unsafe { Dough_x_serves_${s.of}(T::NUMBER, &TypeId::of::<T>()) } == 1) }`,
    );
    for (const { m, parts } of shapes)
      inRaw.push(
        `pub unsafe fn ${s.name}_${m.name}<T: super::${s.name} + super::${s.of}>(${parts.flatMap(x => x.regs).join(", ")}) -> i64 { answer(unsafe { T::${m.name}(${parts.map(x => x.arg).join(", ")}) }, |${m.gives ? "it| (Box::into_raw(Box::new(Held(it, 0))) as u64 | T::NUMBER) as i64" : "()| 0"}) }`,
      );
    inRaw.push(
      `pub unsafe fn ${s.name}_close<T: super::${s.name} + super::${s.of}>(it: u64) { drop(unsafe { Box::from_raw((it & !7) as *mut Held<T::Handle>) }) }`,
    );
    const most = Math.max(1, ...shapes.map(x => x.parts.flatMap(y => y.regs).length)),
      words = Array.from({ length: most }, (_, i) => `_${i}`),
      typed = (u: string) => ["asked", ...words].map(x => `${x}: ${u}`).join(", ");
    inRaw.push(
      `pub unsafe fn ${s.name}<T: super::${s.name} + super::${s.of}>(${typed("u64")}) -> i64 { unsafe { match asked { ${shapes
        .map(
          ({ m, parts }, k) =>
            `${k} => ${s.name}_${m.name}::<T>(${parts
              .flatMap(x => x.regs)
              .map((_, i) => `_${i} as _`)
              .join(", ")}), `,
        )
        .join(
          "",
        )}${shapes.length} => { ${s.name}_close::<T>(_0); 0 } _ => (*(_0 as *const TypeId) == TypeId::of::<T>()) as i64 } } }`,
    );
    // What this expands to takes no name from where it is used.
    out.push(
      `#[macro_export]\nmacro_rules! serve_${s.name.toLowerCase()} {\n${names
        .slice(1)
        .map(
          (n, i) =>
            `    (${n}, $t:ty) => { const _: () = {\n        type Served = $t;\n        unsafe impl $crate::${s.of} for Served { const NUMBER: $crate::raw::u64 = ${i + 1}; type Held = <Served as $crate::${s.name}>::Handle; }\n        #[unsafe(no_mangle)] unsafe extern "C" fn Dough_${s.name}_${en.items[i + 1][0]}(${typed("$crate::raw::u64")}) -> $crate::raw::i64 { unsafe { $crate::raw::${s.name}::<Served>(asked, ${words.join(", ")}) } }\n    }; };`,
        )
        .join("\n")}\n}`,
    );
  }
  if (services.length || bound.some(f => f.bound!.troubled)) {
    const t = p.get("layout", "Trouble", services[0]?.pos ?? bound[0].pos),
      at = (n: string) => p.offsetOf(...p.field(t, n)!);
    if (
      ["fatal bool", "errno u16", "call u8", "path Text"].some(
        x => p.field(t, x.split(" ")[0])?.[1].ty.name !== x.split(" ")[1],
      ) ||
      !p.field(t, "path")![1].inline ||
      !p.get("layout", "Text", t.pos).shows
    )
      no(t, "Rust reads this in another way");
    inRaw.push(
      `#[repr(C, align(8))] pub struct Held<T>(pub T, pub u8);`,
      `std::thread_local! { static FATAL: core::cell::Cell<Option<bun_core::Error>> = const { core::cell::Cell::new(None) }; }`,
      `pub fn answer<T>(it: ${TROUBLED("T")}, good: impl FnOnce(T) -> i64) -> i64 { match it { Ok(Ok(it)) => good(it), Ok(Err(e)) => -1 - (i64::from(e.errno) | i64::from(e.syscall.0) << 16), Err(e) => { FATAL.set(Some(e)); -1 - (1 << 24) } } }`,
      `#[cold] pub unsafe fn trouble(at: *const u8) -> Result<bun_sys::Error, bun_core::Error> { unsafe { if *at.add(${at("fatal")}) != 0 { return Err(FATAL.take().unwrap_or(bun_core::Error::Unexpected)); } Ok(bun_sys::Error::from_code_int(i32::from(*at.add(${at("errno")}).cast::<u16>()), bun_sys::Tag(*at.add(${at("call")}))).with_path(&*at.add(${at("path")}).cast::<super::Text>())) } }`,
    );
  }
  for (const name of seen) {
    const d = p.decls.get(name)!,
      mine = (methods.get(name) ?? []).map(m => `    ${m}`);
    if (d.k === "enum") {
      if (!services.some(s => s.of === name))
        out.push(
          `#[derive(Copy, Clone, PartialEq, Eq, Debug)]\n#[repr(u8)]\npub enum ${name} { ${items(d).join(", ")} }`,
        );
    } else if (d.k === "flags" && asInput.has(name))
      out.push(
        `#[derive(Copy, Clone, Default)]\npub struct ${name} { ${d.items.map(i => `pub ${i[0]}: bool`).join(", ")} }\nimpl ${name} { #[inline] fn bits(self) -> u64 { ${d.items.map(i => `u64::from(self.${i[0]}) * ${p.constant(i[1])}`).join(" | ")} } }`,
      );
    else if (d.k === "flags")
      out.push(
        `#[derive(Copy, Clone, PartialEq, Eq)]\npub struct ${name}(u8);\nimpl ${name} {\n${d.items.map(i => `    #[inline] pub fn ${i[0]}(self) -> bool { self.0 & ${p.constant(i[1])} != 0 }`).join("\n")}\n}`,
      );
    else if (d.k === "bundle") {
      const text = d.fields.filter(x => x.ty.name === "bytes"),
        rest = d.fields.filter(x => x.ty.name !== "bytes");
      if (text.length !== 1 || !rest.every(x => p.startsEmpty(p.get("layout", x.ty.name, d.pos))))
        no(d, "A bundle is bytes and what starts empty");
      out.push(
        `pub struct ${name}<P> { ${text[0].name}: P, ${rest.map(x => `${x.name}: ${x.ty.name}`).join(", ")} }\nimpl<P: AsRef<[u8]>> ${name}<P> {\n    #[inline] pub fn new(${text[0].name}: P) -> Self { Self { ${text[0].name}, ${rest.map(x => `${x.name}: ${x.ty.name}::empty()`).join(", ")} } }\n    #[inline] pub fn ${text[0].name}(&self) -> &[u8] { self.${text[0].name}.as_ref() }\n${mine.join("\n")}\n}`,
      );
    } else if (d.k === "layout" && d.open) {
      if (d.fields.some(x => x.fixed)) no(d, "What is open can be changed");
      let end = 0;
      const size = p.sizeOfLayout(d),
        gap = (to: number, align = 8) => (to > Math.ceil(end / align) * align ? [`_${end}: [u8; ${to - end}]`] : []),
        fields = [...d.fields]
          .sort((a, b) => p.offsetOf(d, a) - p.offsetOf(d, b))
          .flatMap(x => {
            const at = p.offsetOf(d, x),
              before = gap(at, p.sizeOf(x));
            end = at + p.sizeOf(x);
            return [
              ...before,
              `pub ${x.name}: ${kind(x.ty) === "enum" ? x.ty.name : (SCALARS[x.ty.name] ?? no(d, `Rust has nothing that is like "${x.name}"`))}`,
            ];
          });
      out.push(
        `#[derive(Copy, Clone, PartialEq, Eq, Debug)]\n#[repr(C, align(8))]\npub struct ${name} { ${[...fields, ...gap(size)].join(", ")} }\nimpl ${name} { #[inline] fn empty() -> Self { unsafe { core::mem::zeroed() } } }\nconst _: () = assert!(size_of::<${name}>() == ${Math.ceil(size / 8) * 8}${d.fields.map(x => ` && core::mem::offset_of!(${name}, ${x.name}) == ${p.offsetOf(d, x)}`).join("")});`,
      );
    } else if (d.k === "layout") {
      const s = servedBy(d),
        [of, is] = s ? [`<S: ${s.of}>`, "<S>"] : ["", ""],
        words = Math.ceil(p.sizeOfLayout(d) / 8);
      out.push(
        `#[repr(C, align(${Math.max(8, p.alignOfLayout(d))}))]\npub struct ${name}${s ? `<S: ${s.of} = ${items(p.get("enum", s.of, s.pos))[0]}>` : ""}(core::cell::UnsafeCell<[u64; ${words}]>${s ? ", core::marker::PhantomData<S::Held>" : ""});`,
        `unsafe impl${of} Sync for ${name}${is}${s ? " where S::Held: Sync" : ""} {}`,
      );
      out.push(
        `impl${of} ${name}${is} {\n    #[inline] fn empty() -> Self { ${s ? `raw::serves_${s.of}::<S>(); ` : ""}let mut all = [0; ${words}];${(s ? numberIn(d, s.of) : []).map(at => ` all[${at >> 3}] |= S::NUMBER << ${(at & 7) * 8};`).join("")} Self(core::cell::UnsafeCell::new(all)${s ? ", core::marker::PhantomData" : ""}) }\n${mine.join("\n")}\n}`,
      );
      if (p.owns(d))
        out.push(
          `impl${of} Drop for ${name}${is} { #[inline] fn drop(&mut self) { unsafe { ${declare(p.get("fn", `release_${name}`, d.pos), ["it: *mut u64"])}((&raw mut *self).cast()) } } }`,
        );
      if (d.shows) {
        const c = p.get("fn", d.shows, d.pos);
        if (
          c.requires ||
          c.fallible ||
          c.params.length !== 1 ||
          c.params[0].ty.name !== name ||
          c.params[0].ty.mut ||
          c.ret?.name !== "bytes" ||
          c.ret.optional
        )
          no(d, "This does not show it");
        out.push(
          `impl core::ops::Deref for ${name} { type Target = [u8]; #[inline] fn deref(&self) -> &[u8] { unsafe { ${declare(c, ["it: *mut u64"])}((&raw const *self).cast_mut().cast()).slice() } } }\nimpl AsRef<[u8]> for ${name} { #[inline] fn as_ref(&self) -> &[u8] { self } }`,
        );
      }
    }
  }
  for (const d of all)
    if (d.k === "const" && d.rust)
      out.push(
        !/^[\w:.]+( \| [\w:.]+)*$/.test(d.rust)
          ? no(d, "Only names are compared")
          : `const _: () = assert!((${d.rust}) as i64 == ${p.constant(d.e)});`,
      );
  for (const [path, m] of modules)
    out.push(
      path
        ? `pub mod ${path} {\n    use super::raw;\n${m.uses.size ? `    pub use super::{${[...m.uses].join(", ")}};\n` : ""}${m.items.map(x => `    ${x}`).join("\n")}\n}`
        : m.items.join("\n"),
    );
  p.exported = new Set(externs.keys());
  return `// Generated by doughc.\n#![allow(warnings, unused, clippy::all)]\n#[doc(hidden)]\npub mod raw {\n    pub use core::{any::TypeId, primitive::{i64, u64}};\n    #[repr(C)] pub struct Two(pub *const u8, pub isize);\n    impl Two { #[inline] pub unsafe fn slice<'a>(self) -> &'a [u8] { if self.1 <= 0 { &[] } else { unsafe { core::slice::from_raw_parts(self.0, self.1 as usize) } } } }\n${inRaw.map(x => `    ${x}\n`).join("")}    unsafe extern "C" {\n${[...externs.values()].map(x => `        ${x}`).join("\n")}\n    }\n}\n${out.join("\n")}\n`;
}
