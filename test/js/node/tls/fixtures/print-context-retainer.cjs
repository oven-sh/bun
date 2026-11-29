// Preload. When the script prints a result with contexts left, prints what retains them to stderr: the roots in a GC
// debugging snapshot and, on Windows x64, the words on the stack of the last collection with the frame that owns each.
const isWindowsX64 = process.platform === "win32" && process.arch === "x64";
const capture = isWindowsX64 && process.env.CAPTURE_IN_GC ? captureStackInEachCollection() : undefined;
const hex = number => "0x" + number.toString(16);

const log = console.log;
console.log = text => {
  if (JSON.parse(text).left) {
    try {
      diagnose();
    } catch (error) {
      console.error(error);
    }
  }
  log(text);
};

function kernel32() {
  return require("bun:ffi").dlopen("kernel32.dll", {
    GetCurrentThreadStackLimits: { args: ["ptr", "ptr"], returns: "void" },
    GetModuleHandleW: { args: ["ptr"], returns: "u64" },
    VirtualAlloc: { args: ["ptr", "u64", "u32", "u32"], returns: "u64" },
  }).symbols;
}

// Each full collection frees one ArrayBuffer. Its deallocator copies the stack and lets go of the next one.
function captureStackInEachCollection(count = 32) {
  const { ptr, toArrayBuffer } = require("bun:ffi");
  const { GetCurrentThreadStackLimits, VirtualAlloc } = kernel32();
  const limits = new BigUint64Array(2);
  GetCurrentThreadStackLimits(ptr(limits), ptr(limits, 8));
  const size = 4 * 1024 * 1024;
  const page = Number(VirtualAlloc(null, BigInt(size + 8192), 0x3000, 0x40));
  // (bytes, { copy, high, slot, size }): *slot = undefined; copy = { rsp, rbp, count + 1, the stack from rsp up }
  const code = Buffer.from(
    "5657488b421048c7000a000000488b3a488d74241048893748896f0848ff47104883c718488b4a084829f1483b4a18480f474a18f3a45f5ec3",
    "hex",
  );
  new Uint8Array(toArrayBuffer(page, 0, code.length)).set(code);
  const held = (globalThis.heldByTheDiagnostic = Array.from({ length: count + 1 }, () => ({})));
  const slots = BigInt(/0x[0-9a-f]+/i.exec(require("bun:jsc").describeArray(held))[0]);
  const contexts = new BigUint64Array(toArrayBuffer(page + 256, 0, count * 32));
  for (let i = 0; i < count; i++) {
    contexts.set([BigInt(page + 4096), limits[1], slots + BigInt((i + 1) * 8), BigInt(size)], i * 4);
    held[i] = toArrayBuffer(page + 128, 0, 1, page + 256 + i * 32, page);
  }
  held[0] = undefined;
  return () => {
    const [low, rbp, collections] = new BigUint64Array(toArrayBuffer(page + 4096, 0, 24));
    if (!collections) return;
    const words = new BigUint64Array(toArrayBuffer(page + 4096 + 24, 0, Number(limits[1] - low)).slice(0));
    return { low, high: limits[1], rbp, collections, words };
  };
}

function diagnose() {
  const { sslCtxLiveCount } = require("bun:internal-for-testing");
  let stack = capture?.();
  const isOfTheLastRound = !!stack;
  const captureNow = isWindowsX64 && !stack ? captureStackInEachCollection(1) : undefined;
  const heap = snapshot();
  stack ??= captureNow?.();
  const liveAfterSnapshot = sslCtxLiveCount();
  const described = stack && describeStack(stack, heap);
  console.error(
    [
      ...(described?.code ?? []),
      ...heap.lines,
      `contexts live after the snapshot: ${liveAfterSnapshot}`,
      `stack of ${isOfTheLastRound ? `collection ${stack.collections}, the last round` : "the snapshot's collection"}`,
      ...(described?.lines ?? ["none"]),
    ].join("\n"),
  );
  if (!described?.stale.length) return;
  // If these words are the only retainers, the contexts go with them.
  let count = 0;
  for (const [slot, word] of described.stale) {
    const live = new BigUint64Array(require("bun:ffi").toArrayBuffer(Number(slot), 0, 8));
    if (live[0] !== word) continue;
    live[0] = 0n;
    count++;
  }
  Bun.gc(true);
  console.error(`contexts live after ${count} words were set to zero: ${sslCtxLiveCount()}`);
}

function snapshot() {
  const { nodes, nodeClassNames, edges, edgeTypes, edgeNames, roots, labels } =
    require("bun:jsc").generateHeapSnapshotForDebugging();
  const info = new Map();
  for (let i = 0; i < nodes.length; i += 7) {
    info.set(nodes[i], { className: nodeClassNames[nodes[i + 2]], label: labels[nodes[i + 4]], address: nodes[i + 5] });
  }
  const outgoing = new Map();
  for (let i = 0; i < edges.length; i += 4) {
    const type = edgeTypes[edges[i + 2]];
    const label = type === "Property" || type === "Variable" ? edgeNames[edges[i + 3]] : type;
    if (!outgoing.has(edges[i])) outgoing.set(edges[i], []);
    outgoing.get(edges[i]).push([edges[i + 1], label]);
  }
  const rootOf = new Map();
  for (let i = 0; i < roots.length; i += 3) rootOf.set(roots[i], labels[roots[i + 1]] + "/" + labels[roots[i + 2]]);
  const name = id => {
    const { className, label, address } = info.get(id) ?? { className: "#" + id };
    return `${className}${label ? `(${label.slice(0, 40)})` : ""}@${address}`;
  };
  function reachableFrom(starts) {
    const previous = new Map(starts.map(id => [id, undefined]));
    for (const id of previous.keys()) {
      for (const [to, label] of outgoing.get(id) ?? []) if (!previous.has(to)) previous.set(to, [id, label]);
    }
    return previous;
  }
  function pathTo(id, previous) {
    let path = name(id);
    for (let at = previous.get(id); at; at = previous.get(at[0])) path = `${name(at[0])} -${at[1]}-> ${path}`;
    return path;
  }
  const isOfInterest = id =>
    /^(SecureContext|TLSSocket|TCPSocket|Socket|Listener|Server)$/.test(info.get(id)?.className);

  const rooted = reachableFrom([0, ...rootOf.keys()]);
  const lines = [];
  for (const id of info.keys()) {
    if (!isOfInterest(id) && !/^(Weak)?(Map|Set)$/.test(info.get(id).className)) continue;
    lines.push(rooted.has(id) ? `rooted ${rootOf.get(id) ?? ""} ${pathTo(id, rooted)}` : `no root ${name(id)}`);
  }
  const byAddress = [...info].map(([id, { address }]) => [Number(address), id]).sort((a, b) => a[0] - b[0]);
  // The collector takes pointers into a cell too.
  function cellAt(word) {
    if (word >= 1n << 48n) return;
    const found = lastAtMost(byAddress, Number(word));
    const offset = found && Number(word) - found[0];
    if (offset < 256) return { id: found[1], offset };
  }
  function keeps(id) {
    if (rooted.has(id)) return [];
    const reached = reachableFrom([id]);
    return [...reached.keys()].filter(to => isOfInterest(to) && !rooted.has(to)).map(to => pathTo(to, reached));
  }
  return { lines, name, cellAt, keeps };
}

function lastAtMost(sorted, value) {
  let found;
  for (let lo = 0, hi = sorted.length - 1; lo <= hi;) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid][0] <= value) ((found = sorted[mid]), (lo = mid + 1));
    else hi = mid - 1;
  }
  return found;
}

function readSymbols() {
  const tar = (process.env.SystemRoot || "C:\\Windows") + "\\System32\\tar.exe";
  const archive = require("node:path").dirname(process.execPath) + ".zip";
  const { stdout, stderr } = Bun.spawnSync({ cmd: [tar, "-xOf", archive, "*/bun-profile.map"] });
  const text = stdout.toString("latin1");
  const preferred = /Preferred load address is ([0-9a-f]+)/i.exec(text);
  if (!preferred) throw new Error("no map: " + stderr);
  const symbols = [];
  for (const [, symbol, address] of text.matchAll(/^ [0-9a-f]{4}:[0-9a-f]{8} +(\S+) +([0-9a-f]{16}) /gim)) {
    symbols.push([parseInt(address, 16) - parseInt(preferred[1], 16), symbol]);
  }
  return symbols.sort((a, b) => a[0] - b[0]);
}

function openPdb() {
  const { dlopen, ptr } = require("bun:ffi");
  const { SymInitialize, SymFromAddr } = dlopen("dbghelp.dll", {
    SymInitialize: { args: ["i64", "ptr", "i32"], returns: "i32" },
    SymFromAddr: { args: ["i64", "u64", "ptr", "ptr"], returns: "i32" },
  }).symbols;
  SymInitialize(-1n, ptr(Buffer.from(require("node:path").dirname(process.execPath) + "\0")), 1);
  return (base, rva) => {
    const displacement = new BigUint64Array(1);
    const info = Buffer.alloc(88 + 512);
    info.writeUInt32LE(88, 0);
    info.writeUInt32LE(512, 80);
    if (!SymFromAddr(-1n, BigInt(base + rva), ptr(displacement), ptr(info))) return;
    return [rva - Number(displacement[0]), info.toString("latin1", 84, info.indexOf(0, 84))];
  };
}

function describeStack({ low, high, rbp, words }, heap) {
  const base = Number(kernel32().GetModuleHandleW(null));
  const image = (rva, length) => new DataView(require("bun:ffi").toArrayBuffer(base + rva, 0, length));
  const at = address => (address >= low && address < high ? words[Number((address - low) >> 3n)] : undefined);
  const headers = image(0, 4096);
  const optional = headers.getUint32(0x3c, true) + 24;
  const imageSize = headers.getUint32(optional + 56, true);
  const pdata = image(headers.getUint32(optional + 136, true), headers.getUint32(optional + 140, true));
  const rvaOf = word => (word > BigInt(base) && word < BigInt(base + imageSize) ? Number(word) - base : undefined);
  const lines = [];

  let symbols = [];
  try {
    symbols = readSymbols();
  } catch (error) {
    lines.push(String(error));
  }
  const fromPdb = symbols.length ? undefined : openPdb();
  function symbolize(rva) {
    const found = fromPdb ? fromPdb(base, rva) : lastAtMost(symbols, rva);
    return found ? `${found[1].slice(0, 150)}+${hex(rva - found[0])}` : "rva " + hex(rva);
  }

  function lookup(rva) {
    for (let lo = 0, hi = pdata.byteLength / 12 - 1; lo <= hi;) {
      const mid = (lo + hi) >> 1;
      const [begin, end, unwindInfo] = [0, 4, 8].map(field => pdata.getUint32(mid * 12 + field, true));
      if (rva < begin) hi = mid - 1;
      else if (rva >= end) lo = mid + 1;
      else return { begin, end, unwindInfo };
    }
  }

  // https://learn.microsoft.com/en-us/cpp/build/exception-handling-x64
  const registers = "rax rcx rdx rbx rsp rbp rsi rdi r8 r9 r10 r11 r12 r13 r14 r15".split(" ");
  function unwind(fn, sp, rbp) {
    const saved = new Map();
    for (let rva = fn.unwindInfo; ;) {
      const header = image(rva, 4);
      const count = header.getUint8(2);
      const frameRegister = header.getUint8(3) & 15;
      if (frameRegister && frameRegister !== 5) return;
      const frame = frameRegister ? rbp - BigInt((header.getUint8(3) >> 4) * 16) : sp;
      const padded = (count + (count & 1)) * 2;
      const isChained = (header.getUint8(0) >> 3) & 4;
      const codes = image(rva + 4, padded + (isChained ? 12 : 0) || 1);
      for (let i = 0; i < count; i++) {
        const op = codes.getUint8(i * 2 + 1) & 15;
        const info = codes.getUint8(i * 2 + 1) >> 4;
        const short = () => codes.getUint16(++i * 2, true);
        const long = () => codes.getUint32(((i += 2) - 1) * 2, true);
        if (op === 0) {
          saved.set(sp, registers[info]);
          if (info === 5) rbp = at(sp);
          sp += 8n;
        } else if (op === 1) sp += BigInt(info ? long() : short() * 8);
        else if (op === 2) sp += BigInt(info * 8 + 8);
        else if (op === 3) sp = frame;
        else if (op === 4 || op === 5) {
          const slot = frame + BigInt(op === 4 ? short() * 8 : long());
          saved.set(slot, registers[info]);
          if (info === 5) rbp = at(slot);
        } else if (op === 8 || op === 9) {
          const slot = frame + BigInt(op === 8 ? short() * 16 : long());
          saved.set(slot, "xmm" + info).set(slot + 8n, "xmm" + info);
        } else if (op !== 6) return;
        if (rbp === undefined) return;
      }
      if (!isChained) return { sp, rbp, saved };
      rva = codes.getUint32(padded + 8, true);
    }
  }

  // `low` holds the return address of the deallocator. Code without unwind data is JS or a thunk, which keeps rbp.
  const frames = [];
  for (let slot = low; ;) {
    const rva = rvaOf(at(slot));
    const fn = rva === undefined ? undefined : lookup(rva);
    const up = fn ? unwind(fn, slot + 8n, rbp) : { sp: rbp + 8n, rbp: at(rbp), saved: new Map([[rbp, "rbp"]]) };
    if (!up || up.rbp === undefined || up.sp <= slot || up.sp >= high) break;
    const title = rva === undefined ? "generated code" : symbolize(rva);
    frames.push({ rva, fn, title, from: slot + 8n, to: up.sp, saved: up.saved });
    ({ sp: slot, rbp } = up);
  }

  lines.push(`${process.execPath}: ${symbols.length} symbols, ${hex(high - low)} bytes of stack`);
  const stale = [];
  const dumped = new Map();
  const ends = frames.at(-1)?.to ?? low;
  for (const [index, frame] of [
    ...frames,
    { title: "not unwound", from: ends, to: high, saved: new Map() },
  ].entries()) {
    const { fn, title, from, to, saved } = frame;
    lines.push(`frame base-${hex(high - from)} size ${hex(to - from)} code ${fn ? fn.end - fn.begin : 0} ${title}`);
    for (let slot = from; slot < to; slot += 8n) {
      const cell = heap.cellAt(at(slot));
      const kept = cell ? heap.keeps(cell.id) : [];
      if (!kept.length) continue;
      const register = saved.get(slot);
      lines.push(
        `  word rsp+${hex(slot - from)}, top-${hex(to - slot)}, ${register ? "saved " + register : "not from the prologue"}` +
          ` = ${heap.name(cell.id)}+${cell.offset} keeps ${kept.length}, for one ${kept.at(-1)}`,
      );
      if (cell.offset < 96) stale.push([slot, at(slot)]);
      let last = index;
      if (register) while (last + 1 < frames.length && ![...frames[++last].saved.values()].includes(register));
      for (const other of frames.slice(Math.max(index - 1, 0), last + 1)) if (other.fn) dumped.set(other.rva, other);
    }
  }
  // Should the snapshot's collection have freed what the last round kept.
  const script = frames.findIndex(({ rva, fn }) => rva === undefined || !fn || fn.end - fn.begin > 200000);
  for (const { title, from, to } of frames.slice(Math.max(script - 8, 0), script + 3)) {
    const raw = [];
    for (let slot = from; slot < to && raw.length < 80; slot += 8n) raw.push(at(slot).toString(16));
    lines.push(`raw ${title}: ${raw.join(" ")}`);
  }

  const code = [];
  for (const { rva, fn } of dumped.values()) {
    const isWhole = fn.end - fn.begin <= 32768;
    const begin = isWhole ? fn.begin : Math.max(fn.begin, rva - 2048);
    const end = isWhole ? fn.end : Math.min(fn.end, rva + 512);
    const bytes = Buffer.from(image(begin, end - begin).buffer).toString("base64");
    code.push(`code ${hex(begin)} ${symbolize(begin)}`, ...bytes.match(/.{1,400}/g).map(line => "| " + line));
  }
  return { lines, code, stale };
}
