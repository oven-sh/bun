// Made by tools/from-rust/cc.sh.
import { int } from "dough";
import { isAsciiDigit, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { chunkBy, concat } from "./own/buf.ts";
import { bytesOf32 } from "../rust/buf.ts";
import { Assembled, Binding } from "./records.ts";
import { Link } from "./records-4.ts";
import { ObjectPlaceKind, ObjectSection, ObjectSymbol, OwnSymbol } from "./records-5.ts";
import { Surroundings } from "./records-6.ts";
import type { Unreadable } from "./records-7.ts";
import { ThrownString, ThrownUnreadable } from "./records-8.ts";
import { BYTES_A, BYTES_ASM } from "./literals.ts";
import { STATEMENT_TABLE } from "./tables.ts";
import { explain, noteLibrariesOf, objectFileDefault } from "./object.ts";
import { placeObject } from "./object-2.ts";
import { linkGlobal } from "./link.ts";
import { defines } from "./link-2.ts";

export function assembledDefault(): Assembled {
  return new Assembled([], [], [], [], []);
}

/** Not if `%=` has made it unique. */
export function ownSymbolMayBeNamedElsewhere(ownSymbol: OwnSymbol): boolean {
  const parts: Gc<Bytes[]> = chunkBy(ownSymbol.name.bytes(), (a: u8, b: u8): boolean => isAsciiDigit(a) === isAsciiDigit(b));
  return ownSymbol.name.length !== 0 && !parts.some(x => x.length >= 8 && isAsciiDigit(x[0]));
}

export function assembledDefinesForOthers(assembled: Assembled): boolean {
  const isMeant = (it: OwnSymbol): boolean => {
    const x = it.place;
    if (x.kind === ObjectPlaceKind.Undefined) return false;
    if (x.kind === ObjectPlaceKind.In) return ownSymbolMayBeNamedElsewhere(it);
    return it.binding !== Binding.Local;
  };
  return assembled.symbols.some(x => isMeant(x)) || assembled.alternates.length !== 0;
}

export function assembledNamesCode(assembled: Assembled): boolean {
  const isCode = (it: OwnSymbol): boolean => {
    const x = it.place;
    if (x.kind === ObjectPlaceKind.In && x.section === 0) return true;
    return false;
  };
  let holds = assembled.knownAs.some(x => isCode(assembled.symbols[x[0]]));
  if (!holds) {
    let found: boolean = false;
    for (const item of assembled.symbols) {
      let holds2 = item.binding !== Binding.Local;
      if (holds2) {
        const x2 = item.place;
        holds2 = x2.kind === ObjectPlaceKind.In;
      }
      if (holds2) {
        found = true;
        break;
      }
    }
    holds = found;
  }
  return holds;
}

/** With its alignment. */
export function codeOfStatement(link: Link, index: u32): [Bytes, u32] {
  const it = link.statements[index];
  const code = it.code;
  if (!(code instanceof ThrownString)) return [code.sections[0].bytes.bytes(), int(code.sections[0].align & 0xffffffffn)];
  const message = code.error;
  if (link.error === null) {
    link.error = message;
    link.originOfError = it.origin;
  }
  return [STATEMENT_TABLE, 1];
}

export function completeStatement(link: Link, index: u32, within: Surroundings): void {
  const old = link.statements;
  link.statements = [];
  const code = old[index].code;
  if (!(code instanceof ThrownString) && !(code.symbols.length === 0 && code.sections.length === 1 && code.alternates.length === 0))
    placeAssembled(link, BYTES_ASM, code, within);
  link.statements = old;
}

export function placeAssembled(link: Link, path: Bytes, it: Assembled, within: Surroundings | null): void {
  const object = objectFileDefault();
  object.libraries = it.libraries.map(x => x.clone());
  object.knownAs = it.knownAs;
  for (const item of it.alternates) {
    const name = item[0];
    const to = item[1];
    object.alternates.push([name.bytes(), to.bytes()]);
  }
  for (const section of it.sections) {
    if (isText(section.name.bytes(), ".drectve")) {
    }
    const it2 = section.group.bytes();
    object.sections.push(
      new ObjectSection(
        section.name.clone(),
        section.contents,
        section.bytes.bytes(),
        section.size,
        section.align,
        it2.length !== 0 ? section.group.bytes() : null,
        section.relocations.slice(),
      ),
    );
  }
  for (const item of it.symbols) {
    object.symbols.push(new ObjectSymbol(item.name.bytes(), item.binding, within !== null ? within.given(item.place) : item.place));
  }
  link.objects.hasAny = true;
  let result: true | ThrownUnreadable;
  try {
    placeObject(link, object, within !== null ? within.at : null);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUnreadable)) throw e;
    result = e;
  }
  noteLibrariesOf(link, object, path);
  if (result instanceof ThrownUnreadable) {
    const problem: Unreadable = result.error;
    explain(link, path, problem);
    return;
  }
}

/** For a label that all assembly in a translation unit sees. */
export function symbolOfUnit(link: Link, name: Bytes, unit: u32): u32 {
  return linkGlobal(link, concat(name, BYTES_A, bytesOf32(unit)).bytes(), false);
}

export function localOrGlobal(link: Link, name: Bytes, unit: u32): u32 {
  const g = symbolOfUnit(link, name, unit);
  if (!defines(link, g) && !link.objects.defaults.some(x => x[0] === g)) {
    const to = linkGlobal(link, name, false);
    link.objects.defaults.push([g, to]);
  }
  return g;
}
