import { describe, expect, test } from "bun:test";
import { isASAN, isLinux, isMacOS, isMusl, isWindows } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { unsupported } from "../aot/harness/compiler";
import { run } from "../aot/harness/run";
import { sharedBuilds } from "../aot/harness/shared-builds";
import { copyWithoutDebugInformation as executablePath } from "../aot/harness/without-debug-information";
import {
  canTrim,
  featureNamed,
  featureOf,
  featuresThatKeep,
  trimFeatureNamed,
  withoutFeatures,
} from "./compile-trim-features";
import {
  addressesOf,
  addressThatPointsTo,
  placesThatCall,
  placesThatMakeSystemCalls,
} from "./what-an-executable-can-call";

const featuresOf = (...names: string[]) => names.flatMap(name => trimFeatureNamed(name).features);

const startsAProgram = {
  functions: [
    "fork",
    "vfork",
    "execve",
    "execvp",
    "execv",
    "execvpe",
    "fexecve",
    "posix_spawn",
    "posix_spawnp",
    "pidfd_spawn",
    "pidfd_spawnp",
    "system",
    "popen",
    "clone",
    "daemon",
    "forkpty",
  ],
  systemCalls: process.arch === "arm64" ? [220, 221, 281, 435] : [56, 57, 58, 59, 322, 435],
  features: featuresOf("cli", "spawn", "native-code"),
};

const sendsACrashReport = ["fork", "execve"];

const loadsNativeCode = {
  functions: ["dlopen", "dlmopen"],
  features: [
    ...featuresOf("cli", "native-code", "sqlite", "secrets", "terminal", "webview", "image", "dns", "bundler"),
    featureNamed("NodeFs"),
    featureOf("process.versions"),
    // macOS reads the system's certificates through Security.framework, which it opens by name.
    ...(isMacOS
      ? [
          ...featuresOf("sql", "redis", "s3", "fetch", "sockets", "http3", "websocket"),
          featureNamed("Tls"),
          featureNamed("TlsSockets"),
        ]
      : []),
  ],
};

const shared = sharedBuilds("compile-trim-capabilities", {
  "tsconfig.json": `{ "compilerOptions": { "types": ["bun"] } }`,
  "hello.ts": `console.log("hello world");`,
});
const { folder } = shared;
const saysHello = { stdout: "hello world\n", stderr: "", exitCode: 0 };

async function build(without: string[]) {
  const trim = without.length > 0 ? ["--trim", ...withoutFeatures([...new Set(without)])] : [];
  const built = await shared.build("hello.ts", ...trim);
  return { executable: built.executable, file: readFileSync(built.file) };
}

const namesOf = (places: { name: string }[]) => [...new Set(places.map(place => place.name))].sort();

// What every executable calls, whatever --trim removed. A scan that finds neither has not read the code of the file.
const alwaysCalled = ["mmap", "write"];

function placesLeftThatCall(trimmed: Uint8Array, names: readonly string[]) {
  const places = placesThatCall(trimmed, [...names, ...alwaysCalled]);
  expect(namesOf(places.filter(place => alwaysCalled.includes(place.name)))).toEqual(alwaysCalled);
  return places.filter(place => !alwaysCalled.includes(place.name));
}

const numbersOf = (places: { number: number }[]) =>
  [...new Set(places.map(place => place.number))].sort((a, b) => a - b);

if (isASAN)
  console.error(
    "SKIPPED: compile-trim-capabilities.test.ts: a Bun built with AddressSanitizer can't trim, and calls the sanitizer's own dlopen",
  );

(isWindows || isASAN || !canTrim ? describe.skip : describe.concurrent)(
  "an executable without what starts programs",
  () => {
    test("holds no place that calls a function, or makes a system call, that starts one", async () => {
      const whole = await build([]);
      expect(namesOf(placesThatCall(whole.file, startsAProgram.functions))).toEqual(
        expect.arrayContaining(["execve", "fork"]),
      );
      if (isLinux) expect(numbersOf(placesThatMakeSystemCalls(whole.file, startsAProgram.systemCalls))).toContain(435);

      const cut = await build(startsAProgram.features);
      expect(placesLeftThatCall(cut.file, startsAProgram.functions)).toEqual([]);
      expect(placesThatMakeSystemCalls(cut.file, startsAProgram.systemCalls)).toEqual([]);
      expect(await run([cut.executable], folder)).toEqual(saysHello);
    });

    test.skipIf(!!unsupported)(
      "a program that starts none, built with compile: { aot: true, trim: true }, keeps only what sends a crash report",
      async () => {
        await Bun.build({
          entrypoints: [join(folder, "hello.ts")],
          compile: { outfile: join(folder, "named"), aot: true, trim: true, ...(executablePath && { executablePath }) },
        });
        const file = readFileSync(join(folder, "named"));
        expect(
          namesOf(placesLeftThatCall(file, startsAProgram.functions)).filter(name => !sendsACrashReport.includes(name)),
        ).toEqual([]);
        expect(placesThatMakeSystemCalls(file, startsAProgram.systemCalls)).toEqual([]);
        expect(await run([join(folder, "named")], folder)).toEqual(saysHello);
      },
    );
  },
);

(isWindows || isASAN || !canTrim ? describe.skip : describe.concurrent)(
  "an executable without what loads native code",
  () => {
    test.skipIf(!isLinux || isMusl)(
      "a word of the data is a place only where it holds the address that the linker gave the import",
      async () => {
        const { file } = await build([]);
        const free = (file.indexOf(Buffer.alloc(24), 1 << 20) + 15) & ~7;
        const newPlaces = (name: string, addresses: number[]) => {
          const before = placesThatCall(file, [name]).length;
          return addresses.map(address => {
            const changed = Buffer.from(file);
            changed.writeBigUInt64LE(BigInt(address), free);
            return placesThatCall(changed, [name]).length - before;
          });
        };
        // Bun takes the address of dlopen, so the linker gave its symbol one. It only calls execve.
        const pointer = addressThatPointsTo(file, "dlopen");
        expect(pointer).toBeDefined();
        const slot = addressesOf(file, "dlopen")[0]!;
        expect(newPlaces("dlopen", [slot, pointer!])).toEqual([0, pointer! % 65536 === 0 ? 0 : 1]);
        expect(addressThatPointsTo(file, "execve")).toBeUndefined();
        expect(newPlaces("execve", addressesOf(file, "execve"))).toEqual([0, 0]);
      },
    );

    test("holds no place that calls dlopen", async () => {
      const whole = await build([]);
      const places = placesThatCall(whole.file, loadsNativeCode.functions);
      expect(namesOf(places)).toEqual(["dlopen"]);
      // The linker gives an import an address only where something takes it. On x64 a word of the data or an
      // instruction then holds that address, and the scan has to find it there. If it did not, the cut executable
      // could keep that place unseen. A multiple of 65536 is the one address that the scan does not look for.
      const pointer = isLinux && process.arch === "x64" ? addressThatPointsTo(whole.file, "dlopen") : undefined;
      if (pointer !== undefined && pointer % 65536 !== 0) {
        const bytes = Buffer.alloc(4);
        bytes.writeUInt32LE(pointer);
        expect(places.filter(place => Buffer.from(place.code, "hex").includes(bytes)).length).toBeGreaterThan(0);
      }

      const cut = await build(loadsNativeCode.features);
      expect(
        placesLeftThatCall(cut.file, loadsNativeCode.functions).map(place => ({
          ...place,
          keptBy: featuresThatKeep(place.address, loadsNativeCode.features),
        })),
      ).toEqual([]);
      expect(await run([cut.executable], folder)).toEqual(saysHello);
    });
  },
);

// A Mach-O file for arm64 of 1.1 KB: a stub and a slot for posix_spawn, a section of code that calls the stub, and a
// section of constants with the same four bytes and with a run of 0x10 bytes. Four of those read as `adr x16, .+0x20200`,
// and the slot lies that far behind the first. The constants are in __TEXT or, as --trim leaves them behind a cut, in a
// segment of their own. Both are mapped for execution.
function machOWithOneStub(isTrimmed: boolean) {
  type Section = [offset: number, size: number, flags: number, address?: number, indirect?: number, stubSize?: number];
  const file = Buffer.alloc(0x480);
  const base = 0x1_0000_0000;
  const [text, stubs, constants, slot, symbols, strings, indirect] = [0x300, 0x340, 0x380, 0x3c0, 0x400, 0x420, 0x440];
  const functionStarts = 0x460;
  const slotAddress = base + constants + 8 + 0x20200;
  let at = 32;
  // LC_SEGMENT_64: the bytes of the file from `start` to `end`, mapped at `address`. Protection 5 is read and execute.
  const segment = (protection: number, address: number, start: number, end: number, sections: Section[]) => {
    file.writeUInt32LE(0x19, at);
    file.writeUInt32LE(72 + sections.length * 80, at + 4);
    file.writeBigUInt64LE(BigInt(address), at + 24);
    file.writeBigUInt64LE(BigInt(start), at + 40);
    file.writeBigUInt64LE(BigInt(end - start), at + 48);
    file.writeUInt32LE(protection, at + 60);
    file.writeUInt32LE(sections.length, at + 64);
    at += 72;
    for (const [offset, size, flags, sectionAddress = base + offset, indirectIndex = 0, stubSize = 0] of sections) {
      file.writeBigUInt64LE(BigInt(sectionAddress), at + 32);
      file.writeBigUInt64LE(BigInt(size), at + 40);
      file.writeUInt32LE(offset, at + 48);
      file.writeUInt32LE(flags, at + 64);
      file.writeUInt32LE(indirectIndex, at + 68);
      file.writeUInt32LE(stubSize, at + 72);
      at += 80;
    }
  };
  const code: Section[] = [
    [text, 16, 0x80000400], // __text: S_ATTR_PURE_INSTRUCTIONS | S_ATTR_SOME_INSTRUCTIONS
    [stubs, 12, 0x80000408, base + stubs, 0, 12], // __stubs: the same, and S_SYMBOL_STUBS
  ];
  const data: Section[] = [[constants, 24, 0]]; // __const
  file.writeUInt32LE(0xfeedfacf, 0);
  file.writeUInt32LE(0x0100000c, 4);
  file.writeUInt32LE(isTrimmed ? 6 : 5, 16);
  if (isTrimmed) {
    segment(5, base, 0, constants, code);
    segment(5, base + constants, constants, slot, data);
  } else segment(5, base, 0, slot, [...code, ...data]);
  segment(3, slotAddress, slot, slot + 8, [[slot, 8, 6, slotAddress, 1]]); // __got: S_NON_LAZY_SYMBOL_POINTERS
  // LC_SYMTAB, LC_DYSYMTAB: the stub and the slot are for symbol 0, whose name is at 1 in the strings.
  file.writeUInt32LE(2, at);
  file.writeUInt32LE(24, at + 4);
  file.writeUInt32LE(symbols, at + 8);
  file.writeUInt32LE(strings, at + 16);
  file.writeUInt32LE(11, at + 24);
  file.writeUInt32LE(80, at + 28);
  file.writeUInt32LE(indirect, at + 24 + 56);
  file.writeUInt32LE(1, symbols);
  file.write("_posix_spawn", strings + 1, "latin1");
  // LC_FUNCTION_STARTS, for the caller to fill.
  [0x26, 16, functionStarts, 8].forEach((word, index) => file.writeUInt32LE(word, at + 24 + 80 + index * 4));
  const callOfStub = (from: number) => (0x94000000 | (((stubs - from) / 4) & 0x03ffffff)) >>> 0; // bl
  file.writeUInt32LE(callOfStub(text + 4), text + 4);
  file.writeUInt32LE(callOfStub(constants + 4), constants + 4);
  file.fill(0x10, constants + 8, constants + 24);
  return { file, call: base + text + 4, base, text, functionStarts };
}

test.each([
  ["of __TEXT", false],
  ["that --trim left in a segment of their own", true],
])("in a Mach-O file no word of the constants %s is a place", (_, isTrimmed) => {
  const { file, call } = machOWithOneStub(isTrimmed);
  expect(placesThatCall(file, ["posix_spawn"]).map(place => place.address)).toEqual([call]);
});

// The code begins 0x300 bytes behind the header, which the list writes as `80 06`, and 0x40 bytes ahead of the stub.
test.each([
  // mov ecx, [rip + 0x37e8ea8c]; add [rax], al; add al, al; call stub
  ["a call is a place, and an `e8` in the operand of a `mov` is none", "8b0d8ceae837000000c0e831000000", "8006", 11],
  // cmp dword [rbp - 1], 5; cmp [rax], al; add [rax], al; lea rax, [rip + stub]
  ["an operand is a place, and an `ff 05` at the end of a `cmp` is none", "837dff0538000000488d0531000000", "8006", 11],
  // mov al, 15; test [rcx], bh; add [rax], al; add al, al; je stub
  [
    "a conditional jump is a place, and an `0f 84` across two instructions is none",
    "b00f8439000000c00f8432000000",
    "8006",
    10,
  ],
  // ret; one zero; jmp stub
  ["a jump that begins the second function is a place", "c300e939000000", "800602", 3],
  // the last byte of an instruction; call stub
  ["a call in a function that begins ahead of the section is a place", "00e83a000000", "f005", 2],
  // ret; one zero; mov rax, [rip + stub]
  ["an operand behind `ret` and a zero that pads is a place", "c300488b0537000000", "8006", 5],
  // The same ahead of a call.
  ["a call behind `rep ret` and a zero is a place", "f3c300e838000000", "8006", 4],
  ["a call behind `int3` and a zero is a place", "cc00e839000000", "8006", 3],
  ["a call behind `hlt` and a zero is a place", "f400e839000000", "8006", 3],
  ["a call behind `ud2` and a zero is a place", "0f0b00e838000000", "8006", 4],
  ["a call behind `jmp rel8` and a zero is a place", "ebfe00e838000000", "8006", 4],
  ["a call behind `jmp rel32` and a zero is a place", "e9fbffffff00e835000000", "8006", 7],
  ["a call behind `jmp r11` and a zero is a place", "41ffe300e837000000", "8006", 5],
  // vprotd xmm0, xmm1, 7; call [rip + stub]
  ["a call behind an XOP instruction is a place", "8fe878c2c107ff1534000000", "8006", 8],
])("in a Mach-O file for x64 %s", (_, code, distances, place) => {
  const { file, base, text, functionStarts } = machOWithOneStub(false);
  file.writeUInt32LE(0x01000007, 4);
  file.fill(0, text, text + 16).write(code, text, "hex");
  file.write(distances, functionStarts, "hex");
  expect(placesThatCall(file, ["posix_spawn"]).map(({ address }) => address)).toEqual([base + text + place]);
});

// An ELF file for x64 of 680 bytes, linked for one address: a stub and a slot for dlopen, code that calls the stub, and
// room for 128 bytes of constants. Where something takes the address of dlopen, the linker gives the symbol the stub's.
function elfWithOneStub(stub: number, isTaken: boolean) {
  const file = Buffer.alloc(0x2a8);
  const base = 0x200000;
  const [symbols, strings, relocations, constants, code, dynamic, slotAt] = [
    0x120, 0x150, 0x158, 0x180, 0x200, 0x240, 0x2a0,
  ];
  const [codeAddress, dataAddress] = [stub - 0x20, stub + 0x2000];
  const slot = dataAddress + slotAt - dynamic;
  const u64 = (value: number, at: number) => file.writeBigUInt64LE(BigInt(value), at);
  // The header: 64 bits, x86-64, ET_EXEC, and four program headers of 56 bytes behind it.
  file.write("7f454c46020101", 0, "hex");
  [2, 62].forEach((word, index) => file.writeUInt16LE(word, 16 + index * 2));
  u64(0x40, 0x20);
  [56, 4].forEach((word, index) => file.writeUInt16LE(word, 0x36 + index * 2));
  // A program header: the bytes of the file from `start` to `end`, mapped at `address`. Type 1 is PT_LOAD, 2 is
  // PT_DYNAMIC. Flags 4 are read, 5 read and execute, 6 read and write.
  let at = 0x40;
  const segment = (type: number, flags: number, start: number, end: number, address: number) => {
    file.writeUInt32LE(type, at);
    file.writeUInt32LE(flags, at + 4);
    u64(start, at + 8);
    u64(address, at + 16);
    u64(end - start, at + 32);
    at += 56;
  };
  segment(1, 4, 0, code, base);
  segment(1, 5, code, dynamic, codeAddress);
  segment(1, 6, dynamic, file.length, dataAddress);
  segment(2, 6, dynamic, slotAt, dataAddress);
  // .dynsym, .dynstr, .rela.plt: symbol 1 is dlopen, a function that another file defines, and the slot is for it
  // (R_X86_64_JUMP_SLOT).
  file.writeUInt32LE(1, symbols + 24);
  file[symbols + 24 + 4] = 0x12;
  if (isTaken) u64(stub, symbols + 24 + 8);
  file.write("dlopen", strings + 1, "latin1");
  u64(slot, relocations);
  [7, 1].forEach((word, index) => file.writeUInt32LE(word, relocations + 8 + index * 4));
  // .dynamic: DT_SYMTAB, DT_STRTAB, DT_STRSZ, DT_JMPREL, DT_PLTRELSZ, each with its value.
  const tags = [6, base + symbols, 5, base + strings, 10, 8, 23, base + relocations, 2, 24];
  tags.forEach((word, index) => u64(word, dynamic + index * 8));
  // xor eax, eax; call stub; ret. The stub, 32 bytes behind: jmp [slot]; push 0; jmp. The slot holds the address of
  // the push, as it does before the first call.
  file.write("31c0e819000000c3", code, "hex");
  file.write("ff25", code + 0x20, "hex");
  file.writeInt32LE(slot - (stub + 6), code + 0x22);
  file.write("6800000000e900000000", code + 0x26, "hex");
  u64(stub + 6, slotAt);
  return { file, call: codeAddress + 3, stub, slot, base, constants, code, codeAddress };
}

test.each([
  // Indexes in the trie of ICU's character properties, as they lay at 0xff0db8 in an executable whose stub of dlopen
  // was at 0x83d0000.
  [
    "an index of a trie",
    0x083d0000,
    "3d083d083d083d083d083d083d083d0800003d08000000003d083d083d083d083d083d083d080000",
  ],
  // Two of JavaScriptCore's options. Each has two texts with their lengths, then its type, its availability and its
  // offset among the options.
  [
    "the offset of an option",
    0x07ec0000,
    "8cc4f500000000003a000000000000000000ec07000000004609f500000000001a00000000000000",
  ],
])("in an ELF file %s that reads as the address of a stub is no place", (_, stub, numbers) => {
  const { file, call, constants } = elfWithOneStub(stub, true);
  file.write(numbers, constants, "hex");
  expect(file.readBigUInt64LE(constants + 16)).toBe(BigInt(stub));
  expect(placesThatCall(file, ["dlopen"]).map(place => place.address)).toEqual([call]);
});

test("in an ELF file a word of the data is a place only where it holds the address that the linker gave the import", () => {
  const placesWhere = (isTaken: boolean, holds: "stub" | "slot") => {
    const elf = elfWithOneStub(0x083d0010, isTaken);
    elf.file.writeBigUInt64LE(BigInt(elf[holds]), elf.constants);
    return placesThatCall(elf.file, ["dlopen"]).map(({ address }) =>
      address === elf.call ? "the call" : address === elf.base + elf.constants ? "the word" : address,
    );
  };
  expect({
    stubWhoseAddressIsTaken: placesWhere(true, "stub"),
    slotOfIt: placesWhere(true, "slot"),
    stubThatIsOnlyCalled: placesWhere(false, "stub"),
  }).toEqual({
    stubWhoseAddressIsTaken: ["the word", "the call"],
    slotOfIt: ["the call"],
    stubThatIsOnlyCalled: ["the call"],
  });
});

// The same file with a second function, 16 bytes behind the first. The linker fills the room between two functions with
// `cc`, and the scan takes a multiple of 16 behind a `cc` for the beginning of one. Here an opcode that x64 does not have
// is behind the first function, so that no instruction of it leads on to the second. The stub of dlopen is at 0x83d0010,
// which is `10003d08` in an instruction, and its slot at 0x83d2070. The stub lies 16 bytes behind the second function,
// and what of `code` does not fit ahead of it goes behind it.
function placesWithASecondFunction(code: string, { isTaken = true, stub = 0x083d0010, wanted = "dlopen" } = {}) {
  const elf = elfWithOneStub(stub, isTaken);
  elf.file.write("06000000000000cc", elf.code + 8, "hex");
  elf.file.write(code.slice(0, 32), elf.code + 16, "hex");
  elf.file.write(code.slice(32), elf.code + 48, "hex");
  return placesThatCall(elf.file, [wanted]).map(({ address }) =>
    address === elf.call ? "the call" : address - (elf.codeAddress + 16),
  );
}

test.each([
  // mov qword ptr [rbp - 0x428], 0x83d0010. So bun:ffi puts the address of dlopen into the table that it gives TinyCC.
  ["a `mov` to memory", "48c785d8fbffff10003d08", 7],
  // mov qword ptr [rsp + 0x3d8], 0x83d0010
  ["a `mov` to memory that rsp addresses", "48c78424d803000010003d08", 8],
  // push rbp; mov rbp, rsp; mov esi, 0x83d0010
  ["a `mov` to a register, behind other instructions", "554889e5be10003d08", 5],
  // mov r9d, 0x83d0010
  ["a `mov` to one of the upper registers", "41b910003d08", 2],
  // mov rax, [rax + rdi * 4 + 0x83d0010]; mov esi, 0x83d0010
  ["a `mov` behind an instruction that holds the same four bytes as a distance", "488b84b810003d08be10003d08", 9],
  // 16 times nop, the three instructions of the stub, then mov esi, 0x83d0010
  ["a `mov` 32 bytes behind the beginning of its function", "90909090909090909090909090909090be10003d08", 33],
  // mov rax, 0x83d0010, as an assembler writes it
  ["a `mov` to a 64-bit register", "48c7c010003d08", 3],
  // push 0x83d0010
  ["a `push`", "6810003d08", 1],
  // cmp rdi, 0x83d0010
  ["a `cmp` with a register", "4881ff10003d08", 3],
  // cmp rax, 0x83d0010
  ["a `cmp` with rax", "483d10003d08", 2],
])("in an ELF file for x64 the address of a stub as the immediate of %s is a place", (_, code, place) => {
  expect(placesWithASecondFunction(code)).toEqual(["the call", place]);
});

test.each([
  // mov rax, [rax + rdi * 4 + 0x83d0010]. The byte `b8` names the registers, and the four bytes are a distance.
  ["behind a `b8` in the operand of another instruction", "488b84b810003d08"],
  // mov qword ptr [rbp + 0x83d0010], 0x11223344
  ["as the distance in a `mov` that stores another number", "48c78510003d0844332211"],
  // mov rax, 0x83d001000000000
  ["as the upper half of a 64-bit number", "48b80000000010003d08"],
  // mov dword ptr [rbp - 8], 0x83d0010
  ["as a 32-bit number that a `mov` stores", "c745f810003d08"],
  // cmp edi, 0x83d0010; cmp eax, 0x83d0010
  ["as a 32-bit number that a `cmp` compares", "81ff10003d083d10003d08"],
  // add rdi, 0x83d0010
  ["as a number that an `add` adds", "4881c710003d08"],
  // xbegin, which has the opcode of `mov` to memory. The four bytes are a distance.
  ["as the distance of an `xbegin`", "48c7f810003d08"],
  // An opcode that x64 does not have, then mov esi, 0x83d0010
  ["in a `mov` behind an instruction that the scan does not know", "06be10003d08"],
])("in an ELF file for x64 the address of a stub %s is no place", (_, code) => {
  expect(placesWithASecondFunction(code)).toEqual(["the call"]);
});

test("in an ELF file for x64 an immediate is a place only where it holds the address that the linker gave the import", () => {
  // mov esi, 0x83d0010. Then the same with the address of the slot, with a stub at 0x83d0000, and with a stub at
  // 0x1083d0010, of whose address the instruction holds the lower half. The last scan wants another import.
  expect({
    stubWhoseAddressIsTaken: placesWithASecondFunction("be10003d08"),
    slotOfIt: placesWithASecondFunction("be70203d08"),
    stubThatIsOnlyCalled: placesWithASecondFunction("be10003d08", { isTaken: false }),
    stubAtAMultipleOf65536: placesWithASecondFunction("be00003d08", { stub: 0x083d0000 }),
    stubAbove4GiB: placesWithASecondFunction("be10003d08", { stub: 0x1_083d_0010 }),
    stubOfAnImportThatIsNotWanted: placesWithASecondFunction("be10003d08", { wanted: "execve" }),
  }).toEqual({
    stubWhoseAddressIsTaken: ["the call", 1],
    slotOfIt: ["the call"],
    stubThatIsOnlyCalled: ["the call"],
    stubAtAMultipleOf65536: ["the call"],
    stubAbove4GiB: ["the call"],
    stubOfAnImportThatIsNotWanted: [],
  });
});

test("in an ELF file for arm64 the bytes of an x64 `mov` with the address of a stub are no place", () => {
  // The same file with mov esi, 0x83d0010 in a second function, but its header says arm64. Its bytes are no code for
  // arm64, so the scan finds no stub, and no call.
  const elf = elfWithOneStub(0x083d0010, true);
  elf.file.write("ccbe10003d08", elf.code + 15, "hex");
  elf.file.writeUInt16LE(183, 18);
  expect(placesThatCall(elf.file, ["dlopen"])).toEqual([]);
});

test("in an ELF file for x64 a function begins at the first byte of the code, and at a multiple of 16 only behind `cc`", () => {
  // The first function is xor eax, eax; call stub; ret. Zeros follow it, and `code` goes behind the `ret`.
  const placesBehindTheFirstFunction = (code: string) => {
    const elf = elfWithOneStub(0x083d0010, true);
    elf.file.write(code, elf.code + 8, "hex");
    return placesThatCall(elf.file, ["dlopen"]).map(({ address }) =>
      address === elf.call ? "the call" : address - elf.codeAddress,
    );
  };
  expect({
    // mov esi, 0x83d0010
    behindTheFirstByte: placesBehindTheFirstFunction("be10003d08"),
    // An opcode that x64 does not have, so that no instruction leads on from the first byte. Then zeros, and the same
    // `mov` 16 bytes behind the first byte.
    behindNoBeginning: placesBehindTheFirstFunction("0600000000000000be10003d08"),
  }).toEqual({
    behindTheFirstByte: ["the call", 9],
    behindNoBeginning: ["the call"],
  });
});

test("in an ELF file for x64 bytes of the data that read as a `mov` with the address of a stub are no place", () => {
  // The slot is the last word of the file, and the scan does not read what it holds: `cc`, then mov esi, 0x83d0010.
  const { file, call } = elfWithOneStub(0x083d0010, true);
  file.write("ccbe10003d08", file.length - 9, "hex");
  expect(placesThatCall(file, ["dlopen"]).map(place => place.address)).toEqual([call]);
});
