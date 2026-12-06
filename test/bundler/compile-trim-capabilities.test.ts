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
import { addressesOf, placesThatCall, placesThatMakeSystemCalls } from "./what-an-executable-can-call";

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

const speaksTls = [
  ...featuresOf("sql", "redis", "s3", "fetch", "sockets", "http3", "websocket"),
  featureNamed("Tls"),
  featureNamed("TlsSockets"),
  featureNamed("NodeDtls"),
];

const loadsNativeCode = {
  functions: ["dlopen", "dlmopen"],
  features: [
    ...featuresOf("cli", "native-code", "sqlite", "secrets", "terminal", "webview", "image", "dns", "bundler"),
    featureNamed("NodeFs"),
    featureOf("process.versions"),
    // macOS reads the system's certificates through Security.framework, which it opens by name.
    ...(isMacOS ? speaksTls : []),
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
      "a word of the data is a place only where the address of the import is taken",
      async () => {
        const { file } = await build([]);
        const free = (file.indexOf(Buffer.alloc(24), 1 << 20) + 15) & ~7;
        const newPlaces = (name: string) => {
          const before = placesThatCall(file, [name]).length;
          return addressesOf(file, name).map(address => {
            const changed = Buffer.from(file);
            changed.writeBigUInt64LE(BigInt(address), free);
            return placesThatCall(changed, [name]).length - before;
          });
        };
        // Bun takes the address of dlopen. It only calls execve.
        expect(newPlaces("dlopen")).toEqual([1, 1]);
        expect(newPlaces("execve")).toEqual([0, 0]);
      },
    );

    test("holds no place that calls dlopen", async () => {
      const whole = await build([]);
      expect(namesOf(placesThatCall(whole.file, loadsNativeCode.functions))).toEqual(["dlopen"]);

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

test.skipIf(!isLinux || isASAN || !canTrim)(
  "an executable without TLS and the tools does not read the certificates of the system",
  async () => {
    const path = "/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem";
    expect((await build([])).file.includes(path)).toBe(true);
    expect((await build([...loadsNativeCode.features, ...speaksTls])).file.includes(path)).toBe(false);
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

// The slot lies 0x588 bytes into the page that is 0x20 pages behind the code.
test.each([
  // adrp x8, the page; strb w9, [x8, #0x8ec]; adrp x8, another page; add x8, x8, #0x588
  ["an `add` behind a second `adrp` of the register belongs to the second", "0801009009b123390802009008211691", []],
  // the same with ldr x8, [x8, #0x588]
  ["an `ldr` behind a second `adrp` of the register belongs to the second", "0801009009b123390802009008c542f9", []],
  // the same with adr x8, .+0x100
  ["an `add` behind an `adr` of the register belongs to the `adr`", "0801009009b123390808001008211691", []],
  // adrp x8, another page; strb w9, [x8, #0x8ec]; adrp x8, the page; add x8, x8, #0x588
  ["the second `adrp` of a register is a place", "0802009009b123390801009008211691", [8]],
  // adrp x8, the page; a branch to .+8; adrp x8, another page; ldr x8, [x8, #0x588]
  ["the first `adrp` is a place if `cbz` can jump over the second", "08010090400000340802009008c542f9", [0]],
  ["the first `adrp` is a place if `tbz` can jump over the second", "08010090400000360802009008c542f9", [0]],
  ["the first `adrp` is a place if `b.eq` can jump over the second", "08010090400000540802009008c542f9", [0]],
  ["the first `adrp` is a place if `b` jumps over the second", "08010090020000140802009008c542f9", [0]],
  // adrp x8, the page; an instruction that ends in 8 and leaves x8 alone; ldr x8, [x8, #0x588]
  ["`str x8, [sp]` changes nothing", "08010090e80300f908c542f9", [0]],
  ["`ldr d8, .+0x40` changes nothing", "080100900802005c08c542f9", [0]],
  // adrp x8, the page; adrp of a register whose number differs in one bit; ldr x8, [x8, #0x588]
  ...["09", "0a", "0c", "00", "18"].map(register => [
    `an \`adrp x${parseInt(register, 16)}\` changes nothing`,
    `08010090${register}02009008c542f9`,
    [0],
  ]),
] as [string, string, number[]][])("in a Mach-O file for arm64 %s", (_, code, places) => {
  const { file, base, text } = machOWithOneStub(false);
  file.write(code, text, "hex");
  expect(placesThatCall(file, ["posix_spawn"]).map(({ address }) => address - base - text)).toEqual(places);
});
