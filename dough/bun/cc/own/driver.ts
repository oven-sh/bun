// From flags and files to an executable or a shared library.
import { latin1 } from "dough";
import { chmodSync, closeSync, existsSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { Buf } from "./buf.ts";
import { Bytes, bytesOf } from "../../rust/bytes.ts";
import {
  Arch,
  AVX2,
  Compiler,
  compilerCompile,
  compilerGoOn,
  compilerIntoRelocatable,
  finalAddress,
  linkGlobal,
  newOptions,
  Options,
  optionsTakeFlags,
  Role,
  Source,
  ThrownDiagnostic,
} from "../all.ts";
import { Settings } from "../opt/pipeline.ts";
import { COUNTERS, Profile } from "../opt/profile.ts";
import { Optimizer } from "../opt/program.ts";
import { elfOf } from "./elf.ts";
import { Host } from "./host.ts";
import { NAME_OF_TAKER } from "./names.ts";
import { archIn, Places } from "./machine.ts";
import { NAME_OF_ANSWER, NAME_OF_QUESTION } from "../opt/wide.ts";
import { support } from "./support.ts";

function valueIn(words: string[], flag: string): string {
  for (const it of words) if (it.startsWith(flag)) return it.slice(flag.length);
  return "";
}

function profileFor(words: string[]): Profile | null {
  const path = valueIn(words, "-fprofile-use=");
  if (path !== "") return new Profile(path, readFileSync(path + ".keys", "utf8").split("\n"));
  return valueIn(words, "-fprofile-generate=") !== "" ? new Profile("", []) : null;
}

const levelIn = (words: string[]): string => words.findLast(it => it.startsWith("-O")) ?? "-O0";
const optimizes = (words: string[]): boolean => levelIn(words) !== "-O0";

export function optimizerFor(words: string[], options: Options, profile: Profile | null, settings: Settings): Optimizer | null {
  if (!optimizes(words)) return null;
  const valueOf = (flag: string): string => valueIn(words, flag);
  settings.isQuick = levelIn(words) === "-O1";
  settings.isShort = levelIn(words) === "-Os";
  settings.setsErrno = !options.noMathErrno;
  settings.knowsLibrary = !options.noBuiltin;
  settings.tellsApart = !words.includes("-fno-strict-aliasing");
  settings.mindsEdges = !words.includes("-mno-branches-within-32B-boundaries");
  settings.takesLanes = !words.includes("-fno-vectorize") && !words.includes("-fno-tree-vectorize");
  settings.packs = !words.includes("-fno-slp-vectorize") && !words.includes("-fno-tree-slp-vectorize");
  settings.doubles =
    options.target === Arch.X64 &&
    !settings.isQuick &&
    !words.includes("-mno-avx") &&
    !words.includes("-mno-avx2") &&
    options.features.and(AVX2).isZero();
  if (settings.doubles) options.askedFor.push(Buf.ofText(NAME_OF_ANSWER), Buf.ofText(NAME_OF_QUESTION));
  settings.checks = words.includes("-Wcheck-optimizer");
  settings.spoils = words.includes("-Wspoil-unset");
  settings.shown = valueOf("-Wshow=");
  if (valueOf("-Wl,--symbol-ordering-file=") !== "")
    settings.order = readFileSync(valueOf("-Wl,--symbol-ordering-file="), "utf8").split("\n");
  if (valueOf("-Wl,--at-the-end=") !== "")
    settings.atTheEnd = new Set<string>(readFileSync(valueOf("-Wl,--at-the-end="), "utf8").split("\n"));
  if (valueOf("-Wsteps=") !== "") settings.steps = parseInt(valueOf("-Wsteps=")) | 0;
  if (valueOf("-Wlast=") !== "") settings.last = parseInt(valueOf("-Wlast=")) | 0;
  return new Optimizer(settings, profile);
}

export const complaint = (e: ThrownDiagnostic): string =>
  `${latin1(e.error.path.bytes())}:${e.error.line}:${e.error.column}: error: ${e.error.message}`;

export class Driver {
  readonly settings = new Settings();
  private readonly options: Options;
  readonly host = new Host();
  private readonly sources: Source[];
  private readonly isShared: boolean;
  private readonly profile: Profile | null;

  /** Flags and files. */
  constructor(
    private readonly words: string[],
    expandsWhatIsSkipped: boolean,
  ) {
    const options = (this.options = newOptions(archIn(this.words)));
    options.expandsWhatIsSkipped = expandsWhatIsSkipped;
    const places = (this.host.libraries.places = new Places(options.target));
    this.profile = profileFor(this.words);
    const quoted = this.words
      .filter(it => !it.startsWith("-fprofile-") && !it.startsWith("--target="))
      .map(it => `"${it.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`);
    if (optimizes(this.words)) quoted.push("-D__STENCILS__=3", "-D__BRAIDS__", "-D__PLAITS__", "-D__AT_ONCE__", "-D__TAGS__");
    quoted.push("-D__QUIETS_NANS__");
    if (optimizes(this.words) && options.target === Arch.X64) quoted.push("-D__EDGES__=2");
    for (const it of places.headers) options.systemIncludeDirs.push(Buf.ofText(it));
    this.sources = optionsTakeFlags(options, bytesOf(quoted.join(" "))).map(it => new Source(it.bytes(), null));
    this.host.leavesOpen = this.isShared = this.words.includes("-shared");
    this.host.keepsNames = this.words.includes("-Wl,-z,private-names");
    this.host.dropsOwnNames = this.words.includes("-Wl,-X");
    this.host.libraries.glibc = valueIn(this.words, "-Wl,-z,glibc=");
    const list = valueIn(this.words, "-Wl,--dynamic-list=");
    if (list !== "") this.host.list(readFileSync(list, "utf8"));
  }

  /** What Bun's compiler writes, to compare it. */
  writeRelocatable(out: string): void {
    this.host.leavesOpen = true;
    writeFileSync(
      out,
      compilerIntoRelocatable(compilerCompile(this.host, this.options, null, this.sources, false), Role.EntryPoint).bytes(),
    );
  }

  /** With a `beginning`, that is the last source, and the rest of it is still to come. */
  compile(beginning: Bytes | null): Compiler {
    const counters = valueIn(this.words, "-fprofile-generate=");
    const counting = counters === "" ? "" : `#define __COUNTERS ${COUNTERS}\n#define __FILE_OF_COUNTERS "${counters}"\n`;
    const takes = this.isShared && this.host.keepsNames;
    const old = this.host.libraries.glibc === "" ? "" : "#define __FOR_OLD_GLIBC\n";
    const ahead = (this.isShared ? "#define __IN_LIBRARY\n" : "") + (takes ? "#define __TAKES_NAMES\n" : "") + counting + old;
    const [options, host, helpers] = [
      this.options,
      this.host,
      new Source(bytesOf("<support>.c"), bytesOf(ahead + support(this.options.target))),
    ];
    for (const it of host.libraries.places.libraries) options.systemLibraryDirs.push(Buf.ofText(it));
    host.libraries.addUsual();
    options.offers = this.isShared || this.words.includes("-rdynamic");
    if (!this.isShared) options.askedFor.push(Buf.ofText("_start"));
    if (!this.isShared && old !== "") options.askedFor.push(Buf.ofText("__construct"));
    if (takes) options.askedFor.push(Buf.ofText(NAME_OF_TAKER));
    const all = [...this.sources, helpers];
    if (beginning !== null) all.push(new Source(bytesOf("beginning.c"), beginning));
    return compilerCompile(host, options, optimizerFor(this.words, options, this.profile, this.settings), all, beginning !== null);
  }

  write(compiler: Compiler, out: string): void {
    const link = compiler.tu.g.link;
    const entry = this.isShared ? 0n : finalAddress(link, linkGlobal(link, bytesOf("_start"), true));
    if (this.settings.isAsked)
      compiler.interface_.constructors.unshift(finalAddress(link, linkGlobal(link, bytesOf(NAME_OF_QUESTION), true)));
    const isFile = statSync(out, { throwIfNoEntry: false })?.isFile() !== false;
    if (isFile && existsSync(out)) unlinkSync(out);
    const page = parseInt(valueIn(this.words, "-Wl,-z,max-page-size=") || (link.target === Arch.X64 ? "4096" : "65536")) | 0;
    const made = elfOf(link, this.options, compiler.interface_, this.host.libraries, entry, page);
    if (this.isShared) writeInPieces(out, made);
    else writeFileSync(out, made);
    if (isFile) chmodSync(out, 0o755);
    if (this.profile?.counts === null) writeFileSync(valueIn(this.words, "-fprofile-generate=") + ".keys", this.profile.keys.join("\n"));
  }
}

/** The system may map all that was written at once when a part of it is asked for. */
function writeInPieces(path: string, bytes: Uint8Array): void {
  const fd = openSync(path, 0o1101, 0o666);
  for (let at = 0; at < bytes.length;) at += writeSync(fd, bytes, at, Math.min(bytes.length - at, 65536), null);
  closeSync(fd);
}

/** Has read what many sources begin with. A copy of the process compiles the rest of one of them. */
export class Resident {
  private readonly driver: Driver;
  private readonly compiler: Compiler;

  constructor(flags: string[], beginning: Bytes) {
    this.driver = new Driver(flags.slice(), false);
    try {
      this.compiler = this.driver.compile(beginning);
    } catch (e) {
      throw e instanceof ThrownDiagnostic ? new Error(complaint(e)) : e;
    }
  }

  /** It can be done once. Returns what is wrong, or nothing. */
  finish(rest: Bytes, out: string, isQuick: boolean): string {
    this.driver.settings.isQuick ||= isQuick;
    try {
      compilerGoOn(this.compiler, new Source(bytesOf("rest.c"), rest));
    } catch (e) {
      if (!(e instanceof ThrownDiagnostic)) throw e;
      return complaint(e);
    }
    this.driver.write(this.compiler, out);
    return "";
  }
}
