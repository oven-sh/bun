import { generateHeapSnapshotForDebugging, heapStats } from "bun:jsc";
import { closeSync, openSync, readFileSync, readSync, writeSync } from "node:fs";
const hex = n => "0x" + n.toString(16);
const count = () => heapStats().objectTypeCounts.WorkerCpuProfile ?? 0;
function symbolsOf(path) {
  const fd = openSync(path, "r");
  const read = (at, length) => { const bytes = Buffer.alloc(length); for (let n = 0; n < length; ) { const r = readSync(fd, bytes, n, length - n, at + n); if (!r) break; n += r; } return bytes; };
  const head = read(0, 64), table = read(Number(head.readBigUInt64LE(40)), head.readUInt16LE(60) * 64);
  const section = i => ({ type: table.readUInt32LE(i * 64 + 4), offset: Number(table.readBigUInt64LE(i * 64 + 24)), size: Number(table.readBigUInt64LE(i * 64 + 32)), link: table.readUInt32LE(i * 64 + 40) });
  let symtab; for (let i = 0; i < head.readUInt16LE(60); i++) if (section(i).type === 2) symtab = section(i);
  if (!symtab) return { isPIE: head.readUInt16LE(16) === 3, find: () => undefined };
  const symbols = read(symtab.offset, symtab.size), names = section(symtab.link), strings = read(names.offset, names.size);
  closeSync(fd);
  return { isPIE: head.readUInt16LE(16) === 3, find(address) {
    for (let at = 0; at < symbols.length; at += 24) {
      if ((symbols[at + 4] & 15) !== 2) continue;
      const start = symbols.readUInt32LE(at + 8) + symbols.readUInt32LE(at + 12) * 2 ** 32, size = symbols.readUInt32LE(at + 16);
      if (address >= start && address < start + size) { const name = symbols.readUInt32LE(at); return strings.latin1Slice(name, strings.indexOf(0, name)).slice(0, 110) + "+" + hex(address - start); }
    }
  } };
}
export function diagnose() {
  const out = { push: line => writeSync(1, line + "\n") };
  const maps = readFileSync("/proc/self/maps", "utf8").split("\n").filter(Boolean).map(line => { const [range, rights, offset, , , path] = line.split(/\s+/); const [start, end] = range.split("-").map(x => parseInt(x, 16)); return { start, end, rights, offset: parseInt(offset, 16), path }; });
  const stack = maps.find(each => each.path === "[stack]");
  const memory = openSync("/proc/self/mem", "r+");
  const copy = Buffer.alloc(stack.end - stack.start);
  const sp = parseInt(readFileSync("/proc/thread-self/syscall", "utf8").trim().split(" ").at(-2), 16);
  readSync(memory, copy, 0, copy.length, stack.start);
  const word = address => copy.readUInt32LE(address - stack.start) + copy.readUInt32LE(address - stack.start + 4) * 2 ** 32;

  let snapshot = generateHeapSnapshotForDebugging(); if (typeof snapshot === "string") snapshot = JSON.parse(snapshot);
  const { nodes, edges, roots, nodeClassNames, labels, edgeTypes, edgeNames } = snapshot, cells = new Map(), incoming = new Map(), outgoing = new Map();
  for (let i = 0; i < nodes.length; i += 7) cells.set(nodes[i], { id: nodes[i], size: nodes[i + 1], name: nodeClassNames[nodes[i + 2]], label: labels[nodes[i + 4]], address: parseInt(nodes[i + 5], 16) });
  for (let i = 0; i < edges.length; i += 4) { const type = edgeTypes[edges[i + 2]], edge = { from: edges[i], to: edges[i + 1], text: type + (/Property|Variable/.test(type) ? " " + edgeNames[edges[i + 3]] : "") }; (incoming.get(edge.to) ?? incoming.set(edge.to, []).get(edge.to)).push(edge); (outgoing.get(edge.from) ?? outgoing.set(edge.from, []).get(edge.from)).push(edge); }
  const rootReasons = new Map(); for (let i = 0; i < roots.length; i += 3) rootReasons.set(roots[i], labels[roots[i + 1]] + " / " + labels[roots[i + 2]]);
  const show = cell => `${cell.name}${cell.label ? ` "${cell.label}"` : ""} ${hex(cell.address)}`;
  const tokens = [...cells.values()].filter(cell => cell.name === "WorkerCpuProfile" && cell.size >= 32);
  out.push(`count ${count()}, in the snapshot ${tokens.map(cell => show(cell) + " size " + cell.size).join(", ")}`);
  const holders = new Map(tokens.map(cell => [cell.id, cell]));
  for (const cell of holders.values()) { if (holders.size > 60) { out.push("more than 60 holders"); break; } for (const edge of incoming.get(cell.id) ?? []) if (cells.has(edge.from)) holders.set(edge.from, cells.get(edge.from)); }
  for (const cell of [...holders.values()].slice(0, 30)) out.push(`  ${show(cell)}: roots entry ${rootReasons.get(cell.id) ?? "none"}, incoming ${(incoming.get(cell.id) ?? []).slice(0, 5).map(edge => `${edge.text} of ${edge.from ? show(cells.get(edge.from)) : "<root>"}`).join("; ") || "none"}`);

  const exe = maps.filter(each => each.path === process.execPath), symbols = symbolsOf(process.execPath), base = symbols.isPIE ? exe[0].start : 0;
  const isCode = address => maps.some(each => each.rights[2] === "x" && address >= each.start && address < each.end);
  const nameOf = address => symbols.find(address - base) ?? (maps.find(each => address >= each.start && address < each.end)?.path?.split("/").at(-1) || "generated code") + " " + hex(address);
  let chain = [];
  for (let at = sp; at < sp + 4096; at += 8) { const frames = []; for (let fp = at; fp + 16 <= stack.end && isCode(word(fp + 8)); fp = word(fp)) { frames.push(fp); if (!(word(fp) > fp && word(fp) < stack.end)) break; } if (frames.length > chain.length) chain = frames; }
  const hits = [];
  for (let at = sp; at + 8 <= stack.end; at += 8) { const value = word(at); for (const cell of [...holders.values()].slice(0, 12)) if (cell.id && value >= cell.address && value <= cell.address + Math.min(cell.size, 128)) hits.push({ at, value, cell }); }
  out.push(`sp ${hex(sp)}, top ${hex(stack.end)}, ${chain.length} frames, ${hits.length} words`);
  chain.forEach((fp, i) => { const above = chain[i + 1] ?? stack.end; out.push(`  ${hex(above)} ${above - fp} bytes ${nameOf(word(fp + 8))}`); for (const hit of hits) if (hit.at >= fp + 16 && hit.at < above) out.push(`      [fp-${hex(above - hit.at)}] ${hex(hit.at)} = ${show(hit.cell)}+${hit.value - hit.cell.address}`); });
  for (const hit of hits) if (hit.at < chain[0] + 16) out.push(`      below the chain ${hex(hit.at)} = ${show(hit.cell)}+${hit.value - hit.cell.address}`);
  if (holders.size > 60) return;
  const now = Buffer.alloc(8), zero = Buffer.alloc(8);
  Bun.gc(true); out.push(`before zeroing: ${count()}`);
  for (const hit of hits.toReversed()) { readSync(memory, now, 0, 8, hit.at); if (now.readUInt32LE(0) + now.readUInt32LE(4) * 2 ** 32 !== hit.value) continue; now.fill(0); writeSync(memory, zero, 0, 8, hit.at); Bun.gc(true); out.push(`zeroed ${hex(hit.at)}: ${count()}`); }
  closeSync(memory);
}
