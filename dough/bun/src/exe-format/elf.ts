"use on demand";
import { bytesOf64, repeated, zeros } from "../../rust/buf.ts";
import { type Bytes, isText, startsWithText } from "../../rust/bytes.ts";
import { failureOf } from "../../rust/core.ts";
import { Formatter } from "../../rust/formatting.ts";
import { checkedAddUsize, saturatingAddU64, saturatingMulU64, usizeOf } from "../../rust/integers.ts";
import { addBits } from "../../rust/pointers.ts";
import { pinned } from "../../rust/vec.ts";
import { Ordered, Relaxed, letters, load16, load32, load64, store16, store32, store64, u64 } from "dough";
import {
  FileFile as File,
  PT_INTERP,
  RDONLY,
  ThrownSysErrorError,
  BUN_DEBUG_FORCE_NIX_HOST,
  directoryExistsAt,
  existsZ,
  readStruct_Elf64Ehdr,
  readStruct_Elf64Phdr,
  sliceToNul,
} from "../ahead.ts";
import { fdCwd, zStrFromSliceWithNul } from "../bun-core/util.ts";

export function loadElf64Ehdr(from: Bytes, at: usize): Elf64Ehdr {
  return new Elf64Ehdr(
    /* eIdent */ from.subarray(at, at + 16).slice(),
    /* eType */ load16(from, at + 16),
    /* eMachine */ load16(from, at + 18),
    /* eVersion */ load32(from, at + 20),
    /* eEntry */ load64(from, at + 24),
    /* ePhoff */ load64(from, at + 32),
    /* eShoff */ load64(from, at + 40),
    /* eFlags */ load32(from, at + 48),
    /* eEhsize */ load16(from, at + 52),
    /* ePhentsize */ load16(from, at + 54),
    /* ePhnum */ load16(from, at + 56),
    /* eShentsize */ load16(from, at + 58),
    /* eShnum */ load16(from, at + 60),
    /* eShstrndx */ load16(from, at + 62),
  );
}

export function loadElf64Phdr(from: Bytes, at: usize): Elf64Phdr {
  return new Elf64Phdr(
    /* pType */ load32(from, at),
    /* pFlags */ load32(from, at + 4),
    /* pOffset */ load64(from, at + 8),
    /* pVaddr */ load64(from, at + 16),
    /* pPaddr */ load64(from, at + 24),
    /* pFilesz */ load64(from, at + 32),
    /* pMemsz */ load64(from, at + 40),
    /* pAlign */ load64(from, at + 48),
  );
}

export function loadElf64Shdr(from: Bytes, at: usize): Elf64Shdr {
  return new Elf64Shdr(
    /* shName */ load32(from, at),
    /* shType */ load32(from, at + 4),
    /* shFlags */ load64(from, at + 8),
    /* shAddr */ load64(from, at + 16),
    /* shOffset */ load64(from, at + 24),
    /* shSize */ load64(from, at + 32),
    /* shLink */ load32(from, at + 40),
    /* shInfo */ load32(from, at + 44),
    /* shAddralign */ load64(from, at + 48),
    /* shEntsize */ load64(from, at + 56),
  );
}

export function elfErrorFmt(self: ElfError, formatter: Formatter): true | null {
  switch (self) {
    case ElfError.InvalidElfFile:
      formatter.add("InvalidElfFile");
      return true;
    case ElfError.Not64Bit:
      formatter.add("Not64Bit");
      return true;
    case ElfError.NotLittleEndian:
      formatter.add("NotLittleEndian");
      return true;
    case ElfError.BunSectionNotFound:
      formatter.add("BunSectionNotFound");
      return true;
    case ElfError.NoWritableLoadSegment:
      formatter.add("NoWritableLoadSegment");
      return true;
    case ElfError.NewVaddrCollides:
      formatter.add("NewVaddrCollides");
      return true;
    default:
      formatter.add("BunSectionAlreadyWritten");
      return true;
  }
}

export const enum ElfError {
  InvalidElfFile,
  Not64Bit,
  NotLittleEndian,
  BunSectionNotFound,
  NoWritableLoadSegment,
  NewVaddrCollides,
  BunSectionAlreadyWritten,
}

export class BunSectionInfo implements Value {
  constructor(
    /** File offset of the .bun section's data (sh_offset). */
    readonly fileOffset: u64,
    /** Virtual address of the .bun section (sh_addr). */
    readonly vaddr: u64,
    /** Size of the .bun section (sh_size). */
    readonly size: u64,
    /** Index of the .bun section in the section header table. */
    readonly sectionIndex: u16,
  ) {}
}

export const INTERP_MAP: [[Bytes, Bytes], [Bytes, Bytes], [Bytes, Bytes], [Bytes, Bytes]] = [
  [letters("ld-linux-x86-64.so.2"), letters("/lib64/ld-linux-x86-64.so.2")],
  [letters("ld-linux-aarch64.so.1"), letters("/lib/ld-linux-aarch64.so.1")],
  [letters("ld-musl-x86_64.so.1"), letters("/lib/ld-musl-x86_64.so.1")],
  [letters("ld-musl-aarch64.so.1"), letters("/lib/ld-musl-aarch64.so.1")],
];

export function readEhdr(data: Bytes): Pinned<Elf64Ehdr> {
  return readStruct_Elf64Ehdr(data.subarray(0, 64));
}

/**
 * Full ELF64-LE header validation (magic + class + endian). This is the strict
 * check used before parsing program/section headers — NOT a format sniff. Do
 * not route `macho::utils::is_elf` through this; that function is intentionally
 * a 4-byte-magic-only sniff used for elf-vs-macho dispatch and must accept
 * 32-bit/BE ELF.
 */
export function validateElf64Le(data: Bytes): void {
  if (data.length < 64) throw new ThrownElfError(ElfError.InvalidElfFile);
  if (!isText(data.subarray(0, 4), "\x7fELF")) throw new ThrownElfError(ElfError.InvalidElfFile);
  if (data[EI_CLASS] !== ELFCLASS64) throw new ThrownElfError(ElfError.Not64Bit);
  if (data[EI_DATA] !== ELFDATA2LSB) throw new ThrownElfError(ElfError.NotLittleEndian);
}

/**
 * True iff the host bun is running on is managed by Nix or Guix — in which
 * case the "generic" FHS linker path `/lib64/ld-linux-x86-64.so.2` is a stub
 * that rejects generic binaries, and rewriting PT_INTERP to it would break
 * locally-run `bun build --compile` output. See #29290.
 *
 * Checks (any one is sufficient):
 *   1. `BUN_DEBUG_FORCE_NIX_HOST` — test-only override used by #29290's
 *      regression test to exercise this branch without writing to `/etc`.
 *   2. The running bun process's own PT_INTERP (via `/proc/self/exe`). NixOS
 *      `autoPatchelfHook` rewrites installed binaries to `/nix/store/...`
 *      loaders; this is the most precise signal.
 *   3. `/etc/NIXOS` — canonical NixOS marker, present on every NixOS system
 *      regardless of how bun itself was installed (e.g. a statically-linked
 *      bun built elsewhere).
 *   4. `/gnu/store` directory — Guix's equivalent of /nix/store.
 *
 * Result is cached — this is called once per `bun build --compile`.
 *
 * Always `false` on non-Linux hosts: `bun build --compile` for a Linux target
 * can run on macOS/Windows, in which case the host's linker layout is
 * irrelevant and we want to normalize for portability (#24742).
 */
export function hostUsesNixStoreInterpreter(): boolean {
  const old = Ordered.load(COMPUTED, 0);
  if (old === 1) return false;
  if (old === 2) return true;
  const result = hostUsesNixStoreInterpreterCheck();
  Relaxed.store(COMPUTED, 0, result ? 2 : 1);
  return result;
}

const COMPUTED: Bytes = repeated(0, 1);

function hostUsesNixStoreInterpreterCheck(): boolean {
  // Test-only override: lets #29290's regression test force the
  // Nix-host branch without mutating `/etc/NIXOS` on the shared
  // rootfs (which would poison concurrent test workers).
  // env_var .get() returns Option<bool> (nullability
  // collapsed in the macro port); default-false makes None ≡ false.
  if (BUN_DEBUG_FORCE_NIX_HOST.get() === true) return true;
  if (selfInterpIsNixStore()) return true;
  // Canonical NixOS marker — present even when bun itself was not
  // installed via Nix (statically-linked bun, downloaded tarball).
  if (existsZ(zStrFromSliceWithNul(letters("/etc/NIXOS\u0000")))) return true;
  // Guix equivalent.
  let result: boolean;
  try {
    result = directoryExistsAt(fdCwd(), zStrFromSliceWithNul(letters("/gnu/store\u0000")));
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    result = false;
  }
  if (result) return true;
  return false;
}

function selfInterpIsNixStore(): boolean {
  // 4 KiB is enough: PT_INTERP on a glibc-linked binary points into
  // the first page. Read just the leading bytes to avoid slurping
  // the whole bun binary.
  const buf = zeros(4096);
  const exe = zStrFromSliceWithNul(letters("/proc/self/exe\u0000"));
  let n: usize | ThrownSysErrorError;
  try {
    const open = pinned(File.open(exe, RDONLY, 0));
    const f = (file: Pinned<File>): usize => {
      try {
        return file.read(buf);
      } finally {
        file.drop();
      }
    };
    n = f(open);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    n = e;
  }
  if (!!(n instanceof ThrownSysErrorError)) return false;
  const data = buf.subarray(0, n);
  const result2 = failureOf(() => validateElf64Le(data), ThrownElfError);
  if (result2 instanceof ThrownElfError) return false;
  const ehdr = readEhdr(data);
  const phdrSize = 56;
  const tableEnd = saturatingAddU64(ehdr.ePhoff, saturatingMulU64(u64(ehdr.ePhnum), u64(phdrSize)));
  if (tableEnd > u64(data.length)) return false;
  const end = ehdr.ePhnum;
  for (let i = 0; i < end; i++) {
    const off = usizeOf(ehdr.ePhoff) + i * phdrSize;
    const phdr = readStruct_Elf64Phdr(data.subarray(off, off + phdrSize));
    if (phdr.pType !== PT_INTERP) continue;
    const interpOff = usizeOf(phdr.pOffset);
    const interpSz = usizeOf(phdr.pFilesz);
    const addUsize = checkedAddUsize(interpOff, interpSz);
    const isInterpInData = addUsize !== null && addUsize <= data.length;
    if (!isInterpInData) return false;
    const interp = sliceToNul(data.subarray(interpOff, interpOff + interpSz));
    return startsWithText(interp, "/nix/store/") || startsWithText(interp, "/gnu/store/");
  }
  return false;
}

export const EI_CLASS: usize = 4;
export const EI_DATA: usize = 5;
export const ELFCLASS64: u8 = 2;
export const ELFDATA2LSB: u8 = 1;
export const PF_W: u32 = 2;
export const SHT_NOBITS: u32 = 8;
export const SHF_ALLOC: u64 = 2n;
export const SHF_TLS: u64 = 0x400n;
export const EM_PPC64: u16 = 21;
export const EM_AARCH64: u16 = 183;
export const EM_X86_64: u16 = 62;
export const SHT_PROGBITS: u32 = 1;
export const SHT_SYMTAB: u32 = 2;
export const SHT_STRTAB: u32 = 3;
export const SHN_LORESERVE: usize = 65280;
export const STT_FUNC: u8 = 2;
export const SHF_WRITE: u64 = 1n;
export const SHF_EXECINSTR: u64 = 4n;

export class Elf64Ehdr implements Value {
  constructor(
    readonly eIdent: Inline<Bytes, 16>,
    readonly eType: u16,
    readonly eMachine: u16,
    readonly eVersion: u32,
    readonly eEntry: u64,
    public ePhoff: u64,
    public eShoff: u64,
    readonly eFlags: u32,
    readonly eEhsize: u16,
    readonly ePhentsize: u16,
    public ePhnum: u16,
    readonly eShentsize: u16,
    public eShnum: u16,
    readonly eShstrndx: u16,
  ) {}

  copy(): Elf64Ehdr {
    return new Elf64Ehdr(
      this.eIdent.slice(),
      this.eType,
      this.eMachine,
      this.eVersion,
      this.eEntry,
      this.ePhoff,
      this.eShoff,
      this.eFlags,
      this.eEhsize,
      this.ePhentsize,
      this.ePhnum,
      this.eShentsize,
      this.eShnum,
      this.eShstrndx,
    );
  }

  store(this: Pinned<Elf64Ehdr>, to: Bytes, at: usize): void {
    addBits(to, at, this.eIdent);
    store16(to, at + 16, load16(to, at + 16) | this.eType);
    store16(to, at + 18, load16(to, at + 18) | this.eMachine);
    store32(to, at + 20, (load32(to, at + 20) | this.eVersion) >>> 0);
    store64(to, at + 24, load64(to, at + 24) | this.eEntry);
    store64(to, at + 32, load64(to, at + 32) | this.ePhoff);
    store64(to, at + 40, load64(to, at + 40) | this.eShoff);
    store32(to, at + 48, (load32(to, at + 48) | this.eFlags) >>> 0);
    store16(to, at + 52, load16(to, at + 52) | this.eEhsize);
    store16(to, at + 54, load16(to, at + 54) | this.ePhentsize);
    store16(to, at + 56, load16(to, at + 56) | this.ePhnum);
    store16(to, at + 58, load16(to, at + 58) | this.eShentsize);
    store16(to, at + 60, load16(to, at + 60) | this.eShnum);
    store16(to, at + 62, load16(to, at + 62) | this.eShstrndx);
  }
}

export class Elf64Phdr implements Value {
  constructor(
    readonly pType: u32,
    readonly pFlags: u32,
    readonly pOffset: u64,
    readonly pVaddr: u64,
    readonly pPaddr: u64,
    readonly pFilesz: u64,
    readonly pMemsz: u64,
    readonly pAlign: u64,
  ) {}

  withPAlign(value: u64): Elf64Phdr {
    "use inline";
    return new Elf64Phdr(this.pType, this.pFlags, this.pOffset, this.pVaddr, this.pPaddr, this.pFilesz, this.pMemsz, /* pAlign */ value);
  }

  store(to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.pType) >>> 0);
    store32(to, at + 4, (load32(to, at + 4) | this.pFlags) >>> 0);
    store64(to, at + 8, load64(to, at + 8) | this.pOffset);
    store64(to, at + 16, load64(to, at + 16) | this.pVaddr);
    store64(to, at + 24, load64(to, at + 24) | this.pPaddr);
    store64(to, at + 32, load64(to, at + 32) | this.pFilesz);
    store64(to, at + 40, load64(to, at + 40) | this.pMemsz);
    store64(to, at + 48, load64(to, at + 48) | this.pAlign);
  }
}

export const ELF64_PHDR_ZEROED: Elf64Phdr = new Elf64Phdr(
  /* pType */ 0,
  /* pFlags */ 0,
  /* pOffset */ 0n,
  /* pVaddr */ 0n,
  /* pPaddr */ 0n,
  /* pFilesz */ 0n,
  /* pMemsz */ 0n,
  /* pAlign */ 0n,
);

export class Elf64Shdr implements Value {
  constructor(
    public shName: u32,
    readonly shType: u32,
    public shFlags: u64,
    public shAddr: u64,
    public shOffset: u64,
    public shSize: u64,
    readonly shLink: u32,
    public shInfo: u32,
    readonly shAddralign: u64,
    readonly shEntsize: u64,
  ) {}

  copy(): Elf64Shdr {
    return new Elf64Shdr(
      this.shName,
      this.shType,
      this.shFlags,
      this.shAddr,
      this.shOffset,
      this.shSize,
      this.shLink,
      this.shInfo,
      this.shAddralign,
      this.shEntsize,
    );
  }

  store(this: Pinned<Elf64Shdr>, to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.shName) >>> 0);
    store32(to, at + 4, (load32(to, at + 4) | this.shType) >>> 0);
    store64(to, at + 8, load64(to, at + 8) | this.shFlags);
    store64(to, at + 16, load64(to, at + 16) | this.shAddr);
    store64(to, at + 24, load64(to, at + 24) | this.shOffset);
    store64(to, at + 32, load64(to, at + 32) | this.shSize);
    store32(to, at + 40, (load32(to, at + 40) | this.shLink) >>> 0);
    store32(to, at + 44, (load32(to, at + 44) | this.shInfo) >>> 0);
    store64(to, at + 48, load64(to, at + 48) | this.shAddralign);
    store64(to, at + 56, load64(to, at + 56) | this.shEntsize);
  }
}

export function writeU64Le(bytes: Bytes, value: u64): void {
  bytes.set(bytesOf64(value));
}

export class ThrownElfError {
  constructor(readonly error: ElfError) {}
}
