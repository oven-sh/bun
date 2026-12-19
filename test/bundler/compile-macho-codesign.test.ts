// https://github.com/oven-sh/bun/issues/32159 — the ad-hoc signer must hash the last partial page unpadded and end the file at the signature.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "fs";
import { bunEnv, bunExe, isArm64, isMacOS, tempDir } from "harness";
import { createHash } from "node:crypto";
import { join } from "path";

const MH_MAGIC_64 = 0xfeedfacf;
const CPU_TYPE_ARM64 = 0x0100000c;
const CPU_TYPE_X86_64 = 0x01000007;
const MH_EXECUTE = 2;
const LC_SEGMENT_64 = 0x19;
const LC_UUID = 0x1b;
const LC_CODE_SIGNATURE = 0x1d;
const CSMAGIC_EMBEDDED_SIGNATURE = 0xfade0cc0;
const CSMAGIC_CODEDIRECTORY = 0xfade0c02;
const CSSLOT_CODEDIRECTORY = 0;
const PAGE_SIZE = 0x1000;

// Not page-aligned on purpose, so the last hashed page is partial.
const TEMPLATE_SIG_OFF = 0x8100;

// Larger than the ad-hoc signature, so a missing truncate leaves a stale tail.
const TEMPLATE_SIG_SIZE = 0x2000;

// The UUID that ld64.lld gave bun-darwin-aarch64 v1.5.0.
const TEMPLATE_UUID = "4c4c443955553144a1039644079a6c2e";

// Minimal Mach-O: __TEXT, __BUN with one __bun section, LC_UUID, __LINKEDIT ending in LC_CODE_SIGNATURE.
function machoTemplate(cpuType = CPU_TYPE_ARM64): Buffer {
  const fileSize = TEMPLATE_SIG_OFF + TEMPLATE_SIG_SIZE;
  const segCmdSize = 72; // sizeof(segment_command_64)
  const sectSize = 80; // sizeof(section_64)
  const uuidCmdSize = 24; // sizeof(uuid_command)
  const sigCmdSize = 16; // sizeof(linkedit_data_command)
  const sizeofcmds = segCmdSize + (segCmdSize + sectSize) + uuidCmdSize + segCmdSize + sigCmdSize;

  // Non-zero fill so pages (especially the partial last one) hash real content.
  const buf = Buffer.alloc(fileSize, 0xc3);
  const writeName = (off: number, name: string) => {
    buf.fill(0, off, off + 16);
    buf.write(name, off, 16, "latin1");
  };

  // mach_header_64
  buf.writeUInt32LE(MH_MAGIC_64, 0);
  buf.writeInt32LE(cpuType, 4);
  buf.writeInt32LE(0, 8); // cpusubtype
  buf.writeUInt32LE(MH_EXECUTE, 12);
  buf.writeUInt32LE(5, 16); // ncmds
  buf.writeUInt32LE(sizeofcmds, 20);
  buf.writeUInt32LE(0, 24); // flags
  buf.writeUInt32LE(0, 28); // reserved

  // LC_SEGMENT_64 __TEXT [0, 0x4000)
  let o = 32;
  buf.writeUInt32LE(LC_SEGMENT_64, o);
  buf.writeUInt32LE(segCmdSize, o + 4);
  writeName(o + 8, "__TEXT");
  buf.writeBigUInt64LE(0x1_0000_0000n, o + 24); // vmaddr
  buf.writeBigUInt64LE(0x4000n, o + 32); // vmsize
  buf.writeBigUInt64LE(0n, o + 40); // fileoff
  buf.writeBigUInt64LE(0x4000n, o + 48); // filesize
  buf.writeInt32LE(5, o + 56); // maxprot r-x
  buf.writeInt32LE(5, o + 60); // initprot
  buf.writeUInt32LE(0, o + 64); // nsects

  // LC_SEGMENT_64 __BUN [0x4000, 0x8000) with one __bun section
  o += segCmdSize;
  buf.writeUInt32LE(LC_SEGMENT_64, o);
  buf.writeUInt32LE(segCmdSize + sectSize, o + 4);
  writeName(o + 8, "__BUN");
  buf.writeBigUInt64LE(0x1_0000_4000n, o + 24); // vmaddr
  buf.writeBigUInt64LE(0x4000n, o + 32); // vmsize
  buf.writeBigUInt64LE(0x4000n, o + 40); // fileoff
  buf.writeBigUInt64LE(0x4000n, o + 48); // filesize
  buf.writeInt32LE(3, o + 56); // maxprot rw-
  buf.writeInt32LE(3, o + 60); // initprot
  buf.writeUInt32LE(1, o + 64); // nsects

  // section_64 __bun
  o += segCmdSize;
  writeName(o, "__bun");
  writeName(o + 16, "__BUN");
  buf.writeBigUInt64LE(0x1_0000_4000n, o + 32); // addr
  buf.writeBigUInt64LE(0x4000n, o + 40); // size
  buf.writeUInt32LE(0x4000, o + 48); // offset
  buf.writeUInt32LE(14, o + 52); // align = 2^14

  // LC_UUID (uuid_command)
  o += sectSize;
  buf.writeUInt32LE(LC_UUID, o);
  buf.writeUInt32LE(uuidCmdSize, o + 4);
  buf.write(TEMPLATE_UUID, o + 8, 16, "hex");

  // LC_SEGMENT_64 __LINKEDIT [0x8000, fileSize)
  o += uuidCmdSize;
  buf.writeUInt32LE(LC_SEGMENT_64, o);
  buf.writeUInt32LE(segCmdSize, o + 4);
  writeName(o + 8, "__LINKEDIT");
  buf.writeBigUInt64LE(0x1_0000_8000n, o + 24); // vmaddr
  buf.writeBigUInt64LE(0x3000n, o + 32); // vmsize
  buf.writeBigUInt64LE(0x8000n, o + 40); // fileoff
  buf.writeBigUInt64LE(BigInt(fileSize - 0x8000), o + 48); // filesize
  buf.writeInt32LE(1, o + 56); // maxprot r--
  buf.writeInt32LE(1, o + 60); // initprot
  buf.writeUInt32LE(0, o + 64); // nsects

  // LC_CODE_SIGNATURE (linkedit_data_command)
  o += segCmdSize;
  buf.writeUInt32LE(LC_CODE_SIGNATURE, o);
  buf.writeUInt32LE(sigCmdSize, o + 4);
  buf.writeUInt32LE(TEMPLATE_SIG_OFF, o + 8); // dataoff
  buf.writeUInt32LE(TEMPLATE_SIG_SIZE, o + 12); // datasize

  return buf;
}

function readUuid(buf: Buffer): string {
  let p = 32;
  for (let i = buf.readUInt32LE(16); i > 0; i--) {
    if (buf.readUInt32LE(p) === LC_UUID) return buf.toString("hex", p + 8, p + 24);
    p += buf.readUInt32LE(p + 4);
  }
  throw new Error("no LC_UUID");
}

type Mismatch = { slot: number; stored: string; expected: string };

type ParsedSignature = {
  dataoff: number;
  datasize: number;
  superBlobMagic: number;
  cdMagic: number;
  codeLimit: number;
  nCodeSlots: number;
  hashSize: number;
  hashType: number;
  pageSizeLog2: number;
  mismatches: Mismatch[];
};

// Recompute every CodeDirectory slot hash the way Apple's verifier does (last page unpadded).
function parseAndVerifySignature(buf: Buffer): ParsedSignature {
  expect(buf.length).toBeGreaterThan(32);
  expect(buf.readUInt32LE(0)).toBe(MH_MAGIC_64);
  const ncmds = buf.readUInt32LE(16);

  let dataoff = 0;
  let datasize = 0;
  let p = 32;
  for (let i = 0; i < ncmds; i++) {
    const cmd = buf.readUInt32LE(p);
    const cmdsize = buf.readUInt32LE(p + 4);
    expect(cmdsize).toBeGreaterThanOrEqual(8);
    if (cmd === LC_CODE_SIGNATURE) {
      dataoff = buf.readUInt32LE(p + 8);
      datasize = buf.readUInt32LE(p + 12);
    }
    p += cmdsize;
  }
  expect(dataoff).toBeGreaterThan(0);
  // The advertised signature region must physically exist in the file.
  expect(dataoff + datasize).toBeLessThanOrEqual(buf.length);

  // SuperBlob and everything inside it is big-endian.
  const superBlobMagic = buf.readUInt32BE(dataoff);
  const blobCount = buf.readUInt32BE(dataoff + 8);
  let cd = 0;
  for (let i = 0; i < blobCount; i++) {
    const type = buf.readUInt32BE(dataoff + 12 + i * 8);
    const offset = buf.readUInt32BE(dataoff + 16 + i * 8);
    if (type === CSSLOT_CODEDIRECTORY) cd = dataoff + offset;
  }
  expect(cd).toBeGreaterThan(0);

  const cdMagic = buf.readUInt32BE(cd);
  const hashOffset = buf.readUInt32BE(cd + 16);
  const nSpecialSlots = buf.readUInt32BE(cd + 24);
  const nCodeSlots = buf.readUInt32BE(cd + 28);
  const codeLimit = buf.readUInt32BE(cd + 32);
  const hashSize = buf.readUInt8(cd + 36);
  const hashType = buf.readUInt8(cd + 37);
  const pageSizeLog2 = buf.readUInt8(cd + 39);
  expect(nSpecialSlots).toBe(0);
  expect(cd + hashOffset + nCodeSlots * hashSize).toBeLessThanOrEqual(buf.length);

  const pageSize = 1 << pageSizeLog2;
  const mismatches: Mismatch[] = [];
  for (let slot = 0; slot < nCodeSlots; slot++) {
    const stored = buf
      .subarray(cd + hashOffset + slot * hashSize, cd + hashOffset + (slot + 1) * hashSize)
      .toString("hex");
    const pageStart = slot * pageSize;
    const pageEnd = Math.min(pageStart + pageSize, codeLimit);
    const expected = createHash("sha256").update(buf.subarray(pageStart, pageEnd)).digest("hex");
    if (stored !== expected) mismatches.push({ slot, stored, expected });
  }

  return {
    dataoff,
    datasize,
    superBlobMagic,
    cdMagic,
    codeLimit,
    nCodeSlots,
    hashSize,
    hashType,
    pageSizeLog2,
    mismatches,
  };
}

// tiny fits the template's __BUN slot (size_diff == 0); large shifts __LINKEDIT forward.
const bundles = {
  tiny: `console.log("hi");`,
  large: `console.log("${Buffer.alloc(32 * 1024, "a").toString()}");`,
};

test.each(Object.entries(bundles))(
  "--compile --target=bun-darwin-arm64 stores Apple-style page hashes, including the final partial page (%s bundle)",
  async (label, source) => {
    using dir = tempDir(`compile-macho-codesign-${label}`, {
      "entry.ts": source,
    });
    const cwd = String(dir);
    const template = join(cwd, "template");
    await Bun.write(template, machoTemplate());
    const out = join(cwd, `out-${label}`);

    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "build",
        "--compile",
        "--target=bun-darwin-arm64",
        "--compile-executable-path",
        template,
        join(cwd, "entry.ts"),
        "--outfile",
        out,
      ],
      env: bunEnv,
      cwd,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).not.toContain("error:");
    expect(exitCode).toBe(0);

    const outBytes = readFileSync(out);
    const sig = parseAndVerifySignature(outBytes);
    expect(sig.superBlobMagic).toBe(CSMAGIC_EMBEDDED_SIGNATURE);
    expect(sig.cdMagic).toBe(CSMAGIC_CODEDIRECTORY);
    expect(sig.hashType).toBe(2); // SHA-256
    expect(sig.hashSize).toBe(32);
    expect(1 << sig.pageSizeLog2).toBe(PAGE_SIZE);

    // codeLimit covers everything before the signature blob.
    expect(sig.codeLimit).toBe(sig.dataoff);
    expect(sig.nCodeSlots).toBe(Math.ceil(sig.codeLimit / PAGE_SIZE));
    // The layout must end in a partial page or the test is vacuous.
    expect(sig.codeLimit % PAGE_SIZE).not.toBe(0);

    // codesign strict validation requires the signature to end at EOF.
    expect(outBytes.length).toBe(sig.dataoff + sig.datasize);

    expect(sig.mismatches).toStrictEqual([]);
  },
);

// https://github.com/oven-sh/bun/issues/51233: macOS tells programs apart by LC_UUID, and every executable had its template's.
describe.each([
  { target: "bun-darwin-arm64", cpuType: CPU_TYPE_ARM64, isSigned: true },
  { target: "bun-darwin-x64", cpuType: CPU_TYPE_X86_64, isSigned: false },
])("--compile --target=$target", ({ target, cpuType, isSigned }) => {
  // The bytes of the UUID that name the executable. The others are the identity of the Bun that it is made of.
  const nameBytes = [1, 2, 4, 5, 7];
  const splitUuid = (uuid: string) => {
    const bytes = uuid.match(/../g)!;
    return {
      name: nameBytes.map(at => bytes[at]).join(""),
      identity: bytes.map((byte, at) => (nameBytes.includes(at) ? "__" : byte)).join(""),
    };
  };

  test("gives each executable a UUID of its own, which follows from what it holds", async () => {
    using dir = tempDir("compile-macho-uuid", {
      // Of one length, so that the load commands differ in nothing but the UUID.
      "one.ts": `console.log("one");`,
      "two.ts": `console.log("two");`,
      "six.ts": `console.log("six");`,
      "api.ts": `
        const [entry, outfile] = process.argv.slice(2);
        const result = await Bun.build({
          entrypoints: [entry],
          compile: { target: ${JSON.stringify(target)}, executablePath: "./template", outfile },
        });
        if (!result.success) throw new AggregateError(result.logs);
      `,
    });
    const cwd = String(dir);
    const template = machoTemplate(cpuType);
    await Bun.write(join(cwd, "template"), template);

    async function compiled(out: string, cmd: string[]): Promise<Buffer> {
      await using proc = Bun.spawn({ cmd: [bunExe(), ...cmd], env: bunEnv, cwd, stdout: "pipe", stderr: "pipe" });
      const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).not.toContain("error:");
      expect(exitCode).toBe(0);
      return readFileSync(join(cwd, out));
    }
    const cli = (entry: string, out: string) =>
      compiled(out, [
        "build",
        "--compile",
        `--target=${target}`,
        "--compile-executable-path",
        "./template",
        entry,
        "--outfile",
        out,
      ]);

    const one = await cli("./one.ts", "out-one");
    const two = await cli("./two.ts", "out-two");
    const oneAgain = await cli("./one.ts", "out-one");
    const fromApi = await compiled("out-api", ["api.ts", "./six.ts", "out-api"]);

    const uuids = [template, one, two, fromApi].map(file => splitUuid(readUuid(file)));
    expect(new Set(uuids.map(uuid => uuid.identity))).toEqual(new Set([splitUuid(TEMPLATE_UUID).identity]));
    expect(new Set(uuids.map(uuid => uuid.name)).size).toBe(uuids.length);
    expect(oneAgain.equals(one)).toBe(true);

    // Nothing else in the load commands follows the name, and the signature covers the page that holds it.
    const withoutName = (file: Buffer) => {
      const commands = Buffer.from(file.subarray(0, 32 + file.readUInt32LE(20)));
      const uuid = commands.indexOf(Buffer.from(readUuid(file), "hex"));
      for (const at of nameBytes) commands[uuid + at] = 0;
      return commands.toString("hex");
    };
    expect(withoutName(two)).toBe(withoutName(one));
    if (isSigned) expect(parseAndVerifySignature(one).mismatches).toStrictEqual([]);
  });
});

test.skipIf(!isMacOS)(
  "a natively compiled executable has a UUID that is neither Bun's nor another executable's, and runs",
  async () => {
    using dir = tempDir("compile-macho-uuid-native", {
      "first.ts": `console.log("first");`,
      "second.ts": `console.log("second");`,
    });
    const cwd = String(dir);
    const uuids = [readUuid(readFileSync(bunExe()))];
    for (const name of ["first", "second"]) {
      await using build = Bun.spawn({
        cmd: [bunExe(), "build", "--compile", `./${name}.ts`, "--outfile", name],
        env: bunEnv,
        cwd,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [, buildStderr, buildExitCode] = await Promise.all([
        build.stdout.text(),
        build.stderr.text(),
        build.exited,
      ]);
      expect(buildStderr).not.toContain("error:");
      expect(buildExitCode).toBe(0);
      uuids.push(readUuid(readFileSync(join(cwd, name))));

      await using run = Bun.spawn({ cmd: [join(cwd, name)], env: bunEnv, cwd, stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([run.stdout.text(), run.stderr.text(), run.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
    }
    expect(new Set(uuids).size).toBe(uuids.length);
  },
  60_000,
);

test.skipIf(!isMacOS || !isArm64)(
  "codesign verifies a natively compiled executable",
  async () => {
    using dir = tempDir("compile-macho-codesign-native", {
      "entry.ts": `console.log("hi");`,
    });
    const cwd = String(dir);
    const out = join(cwd, "out-native");

    await using proc = Bun.spawn({
      cmd: [bunExe(), "build", "--compile", join(cwd, "entry.ts"), "--outfile", out],
      env: bunEnv,
      cwd,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [, buildStderr, buildExitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(buildStderr).not.toContain("error:");
    expect(buildExitCode).toBe(0);

    await using codesign = Bun.spawn({
      cmd: ["codesign", "--verify", out],
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      codesign.stdout.text(),
      codesign.stderr.text(),
      codesign.exited,
    ]);
    expect(stderr).toBe("");
    expect(stdout).toBe("");
    expect(exitCode).toBe(0);
  },
  60_000,
);
