"use on demand";
"use among threads";
import { Buf, concat, stripSuffix, stripSuffixBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isText } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { Vec, pinned, sortPart } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { immutableLastIndexOfChar, split } from "../../bun-core/string/immutable.ts";
import { Interner } from "../atom.ts";
import { type Module, ModuleNameKind } from "../hir.ts";
import { summarizeAs } from "../parser/summarize.ts";
import { Dialect, ScriptKind } from "../resolve.ts";
import { Session } from "../session.ts";

const DECLARATIONS_AND_JAVASCRIPT: [[Bytes, Bytes], [Bytes, Bytes], [Bytes, Bytes]] = [
  [letters(".d.ts"), letters(".js")],
  [letters(".d.mts"), letters(".mjs")],
  [letters(".d.cts"), letters(".cjs")],
];

const SOURCES_AND_JAVASCRIPT: [[Bytes, Bytes, Bytes], [Bytes, Bytes, Bytes], [Bytes, Bytes, Bytes], [Bytes, Bytes, Bytes]] = [
  [letters(".tsx"), letters(".d.ts"), letters(".js")],
  [letters(".ts"), letters(".d.ts"), letters(".js")],
  [letters(".mts"), letters(".d.mts"), letters(".mjs")],
  [letters(".cts"), letters(".d.cts"), letters(".cjs")],
];

export function nameImportedFiles(path: Bytes, text: Bytes, isWritten: (a: Bytes) => boolean): Buf {
  const session = pinned(Session.new());
  try {
    const atoms = Interner.newIn(session);
    const dialect = Dialect.default();
    const file = summarizeAs(dialect, path, ScriptKind.Ts, text, atoms, false, true);
    const all = file.specifierUses;
    const list = file.modules;
    const modules: Lasting<Module[]> = list !== null ? list.all() : [];
    const literals = pinned(new Vec<usize>());
    for (const item of all) literals.push(item.pos);
    for (const module of modules) {
      if (module.name.kind !== ModuleNameKind.String) continue;
      literals.push(module.namePos);
    }
    sortPart(literals.room, 0, literals.length, (x, y) => orderOf(x, y));
    literals.dedup((x, y) => x === y);
    const directory = cut(path, 0, immutableLastIndexOfChar(path, ch("/")) ?? 0);
    const named = pinned(new Buf(text.length + literals.length * 3));
    let copied: usize = 0;
    for (const start of literals.all()) {
      const specifier = stringLiteralAt(text, start);
      if (specifier === null) continue;
      const fileName = fileNameOf(directory, specifier, isWritten);
      if (fileName === null) continue;
      named.add(cut(text, copied, start + 1));
      named.add(fileName.bytes());
      copied = start + 1 + specifier.length;
    }
    named.add(cut(text, copied));
    return named.moved();
  } finally {
    session.drop();
  }
}

function stringLiteralAt(text: Bytes, start: usize): Bytes | null {
  if (start >= text.length) return null;
  const it = text[start];
  const quote = it === 34 || it === 39 ? text[start] : null;
  if (quote === null) return null;
  const rest = cut(text, start + 1);
  const x = positionFrom(0, rest.length, i => {
    const byte = rest[i];
    return byte === 92 || byte === 10 || byte === quote;
  });
  if (x === null) return null;
  return rest[x] === quote ? cut(rest, 0, x) : null;
}

function fileNameOf(directory: Bytes, specifier: Bytes, isWritten: (a: Bytes) => boolean): Pinned<Buf> | null {
  if (!(
    (specifier.length === 1 && specifier[0] === ch(".")) ||
    isText(specifier, "..") ||
    (specifier.length >= 2 && specifier[0] === ch(".") && specifier[1] === ch("/")) ||
    (specifier.length >= 3 && specifier[0] === ch(".") && specifier[1] === ch(".") && specifier[2] === ch("/"))
  ))
    return null;
  const target = resolve(directory, specifier);
  if (target === null) return null;
  for (const [source, declarations, javascript] of [
    SOURCES_AND_JAVASCRIPT[0],
    SOURCES_AND_JAVASCRIPT[1],
    SOURCES_AND_JAVASCRIPT[2],
    SOURCES_AND_JAVASCRIPT[3],
  ] as const) {
    const stem = stripSuffixBytes(target.bytes(), source);
    if (stem !== null && !endsWithText(stem, ".d") && isWritten(concat(stem, declarations).bytes())) {
      const kept = cut(specifier, 0, specifier.length - source.length);
      return concat(kept, javascript);
    }
  }
  for (const [declarations, javascript] of [
    DECLARATIONS_AND_JAVASCRIPT[0],
    DECLARATIONS_AND_JAVASCRIPT[1],
    DECLARATIONS_AND_JAVASCRIPT[2],
  ] as const) {
    if (target.length !== 0 && isWritten(concat(target.bytes(), declarations).bytes())) return concat(specifier, javascript);
  }
  const kept = stripSuffix(specifier, "/") ?? specifier;
  const separator = target.length === 0 ? NOTHING : letters("/");
  for (const [declarations, javascript] of [
    DECLARATIONS_AND_JAVASCRIPT[0],
    DECLARATIONS_AND_JAVASCRIPT[1],
    DECLARATIONS_AND_JAVASCRIPT[2],
  ] as const) {
    if (isWritten(concat(target.bytes(), separator, letters("index"), declarations).bytes()))
      return concat(kept, letters("/index"), javascript);
  }
  return null;
}

function resolve(directory: Bytes, specifier: Bytes): Pinned<Buf> | null {
  const iterator = split(directory, letters("/"));
  const parts = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (next.length === 0) continue;
    parts.push(next);
  }
  const iterator2 = split(specifier, letters("/"));
  for (let part = iterator2.iteratorNext(); part !== null; part = iterator2.iteratorNext()) {
    if (!(part.length === 0 || (part.length === 1 && part[0] === ch(".")))) {
      if (isText(part, "..")) {
        const bytes = parts.length > 0 ? parts.pop() : null;
        if (bytes === null) return null;
      } else {
        parts.push(part);
      }
    }
  }
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const part of parts.all()) {
    if (!isFirst) buf.push(ch("/"));
    isFirst = false;
    buf.add(part);
  }
  return buf;
}
