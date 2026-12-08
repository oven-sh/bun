// What the program calls of today's C++ and Rust and is no symbol: a function for every expression, with the types that the declaration names.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import type { Program } from "./program.ts";
import { CompileError, type Foreign, type Param, type Type } from "./syntax.ts";

const isBytes = (t: Type) => t.name === "bytes" || t.name === "text",
  isValue = (t: Type) => t.name === "js" || t.name === "slot";
function cpp(p: Program, d: Foreign): string {
  const native = (t: Type) => {
    const x = p.decls.get(t.name);
    return x?.k === "owned"
      ? x.cpp
      : x?.k === "layout"
        ? p
            .chain(x)
            .map(l => (l.parts ? l.parts[0][1] : l.lang === "c" ? l.native : undefined))
            .find(Boolean)
        : undefined;
  };
  const plain = (t: Type) =>
    t.name === "bool"
      ? "bool"
      : isValue(t)
        ? "JSC::EncodedJSValue"
        : /^(owned|layout)$/.test(p.decls.get(t.name)?.k!)
          ? `${native(t) ?? "void"}*`
          : /^w/.test(t.name)
            ? "uint64_t"
            : "int64_t";
  const params: string[] = [],
    before: string[] = [];
  for (const { name, ty } of d.params) {
    const k = p.decls.get(ty.name)?.k;
    if (k === "linear") continue;
    if (isBytes(ty)) {
      const c = ty.mut ? "uint8_t" : "const uint8_t";
      params.push(`${c}* ${name}_, size_t ${name}_n`);
      before.push(`std::span<${c}> ${name} { ${name}_, ${name}_n };`);
    } else if (isValue(ty)) {
      params.push(`JSC::EncodedJSValue ${name}_`);
      before.push(`JSC::JSValue ${name} = JSC::JSValue::decode(${name}_);`);
    } else if (k === "owned") {
      params.push(`${plain(ty)} ${name}_`);
      before.push(
        ty.lent ? `${native(ty)}& ${name} = *${name}_;` : `Ref<${native(ty)}> ${name} = adoptRef(*${name}_);`,
      );
    } else params.push(`${plain(ty)} ${name}`);
  }
  const r = d.ret,
    e = d.text!;
  if (/\bscope\b/.test(e)) before.push("auto scope = DECLARE_THROW_SCOPE(global->vm());");
  if (r && isBytes(r)) params.push("size_t* length_");
  const body = !r
    ? `(void) (${e});`
    : isBytes(r)
      ? `auto all_ = ${e}; *length_ = all_.size(); return reinterpret_cast<const uint8_t*>(all_.data());`
      : isValue(r)
        ? `return JSC::JSValue::encode(${e});`
        : p.decls.get(r.name)?.k === "owned"
          ? `Ref<${native(r)}> made_ = ${e}; return &made_.leakRef();`
          : r.name === "word"
            ? `return (uint64_t) (${e});`
            : `return ${e};`;
  return `extern "C" ${!r ? "void" : isBytes(r) ? "const uint8_t*" : plain(r)} ${d.symbol}(${params.join(", ")}) { ${before.join(" ")} ${body} }`;
}
function rust(p: Program, d: Foreign): string {
  const params: string[] = [],
    before: string[] = [],
    declared = (t: Type) => p.decls.get(t.name),
    named = (t: Type) => {
      const x = declared(t);
      return x?.k === "owned"
        ? x.rust
        : x?.k === "layout"
          ? p
              .chain(x)
              .map(l => l.rust ?? (l.lang === "rust" ? l.native : undefined))
              .find(Boolean)
          : undefined;
    };
  const plain = (t: Type) =>
    t.name === "bool"
      ? "bool"
      : isValue(t)
        ? "bun_jsc::JSValue"
        : /^(owned|layout)$/.test(declared(t)?.k!)
          ? "*mut core::ffi::c_void"
          : /^w/.test(t.name)
            ? "u64"
            : "i64";
  for (const { name, ty } of d.params) {
    const k = declared(ty)?.k;
    if (k === "linear") continue;
    if (isBytes(ty)) {
      params.push(`${name}: *${ty.mut ? "mut" : "const"} u8, ${name}_n: usize`);
      before.push(`let ${name} = core::slice::from_raw_parts${ty.mut ? "_mut" : ""}(${name}, ${name}_n);`);
      continue;
    }
    params.push(`${name}: ${plain(ty)}`);
    if (k === "owned")
      before.push(
        `let ${name} = core::mem::transmute::<*mut core::ffi::c_void, ${ty.lent ? `core::mem::ManuallyDrop<${named(ty)}>` : named(ty)}>(${name});`,
      );
    else if (k === "layout" && named(ty))
      before.push(`let ${name} = &${ty.mut ? "mut " : ""}*${name}.cast::<${named(ty)}>();`);
  }
  const out = (t: Type, v: string) =>
      declared(t)?.k === "owned"
        ? `core::mem::transmute::<${named(t)}, *mut core::ffi::c_void>(${v})`
        : isValue(t) || t.name === "bool"
          ? v
          : `(${v}) as ${plain(t)}`,
    r = d.ret,
    e = d.text!;
  if (d.gives) params.push(`given_: &mut ${plain(d.gives.ty)}`);
  else if (r && isBytes(r)) params.push("length_: &mut usize");
  let body = `${before.join(" ")} ${d.gives ? `let (made_, more_) = ${e}; *given_ = ${out(d.gives.ty, "more_")}; ${out(r!, "made_")}` : !r ? `let _ = ${e};` : isBytes(r) ? `let all_: &[u8] = ${e}; *length_ = all_.len(); all_.as_ptr()` : out(r, e)}`;
  // What is compiled once for development and once for production has a `$` where the two differ.
  if (body.includes("$")) {
    if (!d.params.some((x: Param) => x.name === "development"))
      throw new CompileError(d.pos, "Say if this is for development");
    body = `if development { ${body.replaceAll("$", "true")} } else { ${body.replaceAll("$", "false")} }`;
  }
  return `#[allow(warnings, clippy::all)]\n#[unsafe(no_mangle)]\nunsafe extern "C" fn ${d.symbol}(${params.join(", ")})${r ? ` -> ${isBytes(r) ? "*const u8" : plain(r)}` : ""} { unsafe { ${body} } }`;
}

/** Returns the files that have changed. */
export function writeExports(p: Program, root: string): string[] {
  const files = new Map<string, string[]>(),
    main = "src/jsc/bindings/Dough.cpp",
    add = (file: string, text: string) => (files.get(file) ?? files.set(file, []).get(file)!).push(text);
  add(main, `${p.headers()}\nusing namespace JSC;`);
  for (const d of p.decls.values()) {
    if (d.k === "global" && d.own)
      add(main, `extern "C" { alignas(16) char ${d.symbol}[${p.sizeOfLayout(p.get("layout", d.ty.name, d.pos))}]; }`);
    if (d.k !== "foreign" || !d.lang) continue;
    if (/;|\b(for|while|loop|match|switch|return|goto)\b/.test(d.text!))
      throw new CompileError(d.pos, "What is called of the older code is one expression", "trusted");
    if (d.lang === "rust" && !d.file?.endsWith(".rs"))
      throw new CompileError(d.pos, "Say `within` which file this can be seen");
    const beside = d.file?.endsWith(d.lang === "rust" ? ".rs" : ".cpp")
      ? `${dirname(d.file)}/dough/${basename(d.file).replace(/cpp$/, "h")}`
      : main;
    add(beside, (d.lang === "rust" ? rust : cpp)(p, d));
  }
  return [...files].flatMap(([file, parts]) => {
    const text = `// Generated by doughc.\n${parts.join("\n")}\n`,
      to = `${root}/${file}`;
    if (existsSync(to) && readFileSync(to, "utf8") === text) return [];
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, text);
    return [file];
  });
}
