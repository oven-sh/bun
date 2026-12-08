// A relocatable object: code, constants, and what the linker has to fill in.
import type { Reloc } from "./x64.ts";

export type Sym = { name: string; section: 0 | 1 | 2 | 8; at: number; size: number; global: boolean };
export type Piece = { name: string; from: number; to: number };
/** Every function and every constant has a section, so that the linker can leave out or move it. The address of a section says where it is among the others here. */
export function elf(
  {
    text,
    rodata,
    syms: defined,
    relocs,
    dataRelocs,
    pieces,
  }: { text: number[]; rodata: number[]; syms: Sym[]; relocs: Reloc[]; dataRelocs: Reloc[]; pieces: Piece[] },
  arm = false,
): Uint8Array {
  const parts = [
    ...pieces.map(p => ({ ...p, kind: 1 })),
    ...defined.filter(s => s.section === 2).map(s => ({ name: s.name, from: s.at, to: s.at + s.size, kind: 2 })),
    { name: "", from: 0, to: 2, kind: 8 },
  ];
  const partAt = (kind: number, at: number) =>
    parts.findIndex(p => p.kind === kind && p.from <= at && at < Math.max(p.to, p.from + 1));
  const known = new Set(defined.map(s => s.name)),
    outside = [...new Set([...relocs, ...dataRelocs].map(r => r.sym))].filter(s => !known.has(s) && s !== ".Ltext");
  const starts = pieces.map((p): Sym => ({ name: `.L${p.name}`, section: 1, at: p.from, size: 0, global: false }));
  const syms: Sym[] = [
    ...starts,
    ...defined.filter(s => !s.global),
    ...defined.filter(s => s.global),
    ...outside.map(name => ({ name, section: 0 as const, at: 0, size: 0, global: true })),
  ];
  const le = (v: number | bigint, n: number) =>
    Array.from({ length: n }, (_, k) => Number((BigInt.asUintN(64, BigInt(v)) >> BigInt(8 * k)) & 255n));
  const strings = (names: string[]) => {
    const bytes = [0],
      at = names.map(s => {
        const k = bytes.length;
        bytes.push(...Buffer.from(s), 0);
        return k;
      });
    return { bytes, at };
  };
  const names = strings(syms.map(s => s.name)),
    index = new Map(syms.map((s, i) => [s.name, i + 1]));
  const symtab = [
    ...le(0, 24),
    ...syms.flatMap((s, i) => {
      const k =
        s.section === 2
          ? parts.findIndex(p => p.kind === 2 && p.name === s.name)
          : s.section
            ? partAt(s.section, s.at)
            : -1;
      return [
        ...le(names.at[i], 4),
        (+s.global << 4) | (s.section === 1 && s.size ? 2 : s.section >= 2 ? 1 : 0),
        s.global && s.section ? 2 : 0,
        ...le(k + 1, 2),
        ...le(s.at - (parts[k]?.from ?? 0), 8),
        ...le(s.size, 8),
      ];
    }),
  ];
  const rela = (p: (typeof parts)[0]) =>
    (p.kind === 1 ? relocs : p.kind === 2 ? dataRelocs : [])
      .filter(r => p.from <= r.at && r.at < p.to)
      .flatMap(r => {
        const k = r.sym === ".Ltext" ? partAt(1, r.addend) : -1;
        return [
          ...le(r.at - p.from, 8),
          ...le(r.type, 4),
          ...le(k < 0 ? index.get(r.sym)! : k + 1, 4),
          ...le(r.addend - (parts[k]?.from ?? 0), 8),
        ];
      });
  const title = (p: (typeof parts)[0]) =>
      p.kind === 8 ? ".data.dough" : `${p.kind === 1 ? ".text.hot" : ".rodata"}.dough.${p.name}`,
    filled = parts.map((p, k) => [p, rela(p), k + 1] as const).filter(x => x[1].length),
    tab = parts.length + filled.length + 1;
  // name, type, flags, bytes, link, info, alignment, size of an entry, address
  const sections: [string, number, number, number[], number, number, number, number, number?][] = [
    ...parts.map((p): (typeof sections)[0] => [
      title(p),
      1,
      p.kind === 1 ? 6 : p.kind === 2 ? 2 : 3,
      p.kind === 8 ? [0, 0] : (p.kind === 1 ? text : rodata).slice(p.from, p.to),
      0,
      0,
      (p.from | 64) & -(p.from | 64),
      0,
      p.from,
    ]),
    ...filled.map(([p, bytes, k]): (typeof sections)[0] => [`.rela${title(p)}`, 4, 0x40, bytes, tab, k, 8, 24]),
    [".symtab", 2, 0, symtab, tab + 1, 1 + syms.filter(s => !s.global).length, 8, 24],
    [".strtab", 3, 0, names.bytes, 0, 0, 1, 0],
    [".note.GNU-stack", 1, 0, [], 0, 0, 1, 0],
    [".shstrtab", 3, 0, [], 0, 0, 1, 0],
  ];
  const titles = strings(sections.map(s => s[0])),
    body: number[] = [],
    headers = le(0, 64);
  sections.at(-1)![3] = titles.bytes;
  sections.forEach(([, type, flags, bytes, link, info, align, entry, address], i) => {
    while ((64 + body.length) % align) body.push(0);
    headers.push(
      ...le(titles.at[i], 4),
      ...le(type, 4),
      ...le(flags, 8),
      ...le(address ?? 0, 8),
      ...le(64 + body.length, 8),
      ...le(bytes.length, 8),
      ...le(link, 4),
      ...le(info, 4),
      ...le(align, 8),
      ...le(entry, 8),
    );
    for (const x of bytes) body.push(x);
  });
  while (body.length % 8) body.push(0);
  return Uint8Array.from([
    0x7f,
    0x45,
    0x4c,
    0x46,
    2,
    1,
    1,
    0,
    ...le(0, 8),
    ...le(1, 2),
    ...le(arm ? 183 : 62, 2),
    ...le(1, 4),
    ...le(0, 16),
    ...le(64 + body.length, 8),
    ...le(0, 4),
    ...le(64, 2),
    ...le(0, 4),
    ...le(64, 2),
    ...le(sections.length + 1, 2),
    ...le(sections.length, 2),
    ...body,
    ...headers,
  ]);
}
