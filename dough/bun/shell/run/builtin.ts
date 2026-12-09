// From Builtin.rs, and those in builtin/ that leave the file system alone
"use on demand";
import { latin1 } from "dough";
import { bytesOf } from "../../rust/bytes.ts";
import { parseHexPrefix, parseUnsigned } from "../../rust/numbers.ts";
import { messageOf } from "../../sys/messages.ts";
import { which } from "../../which/which.ts";
import { cp } from "./cp.ts";
import type { Env } from "./env.ts";
import { File, IO, nextTurn } from "./io.ts";
import { ls } from "./ls.ts";
import { mkdir, touch } from "./mkdir.ts";
import { mv } from "./mv.ts";
import { basename, dirname, E, Failure, openAt, withoutTrailingSlash } from "./paths.ts";
import { rm } from "./rm.ts";

const ALWAYS = "true false pwd exit basename dirname cd echo export mv rm which ls mkdir touch seq yes".split(" ");
const SEQ_USAGE = "usage: seq [-w] [-f format] [-s string] [-t string] [first [incr]] last\n";
const ESCAPES = "\\\\a\x07b\be\x1bE\x1bf\fn\nr\rt\tv\v";

export function isBuiltin(name: string, hasAll: boolean): boolean {
  return ALWAYS.includes(name) || (hasAll && (name === "cat" || name === "cp"));
}

/** What `echo -e` makes of it, and whether that is the end. */
function unescaped(input: string): [string, boolean] {
  let out = "";
  for (let i = 0; i < input.length;) {
    const c = input[i++];
    if (c !== "\\" || i === input.length) {
      out += c;
      continue;
    }
    const escape = input[i++];
    const known = ESCAPES.indexOf(escape);
    const [hex, digits] = parseHexPrefix(bytesOf(input.slice(i, i + 2)), 2);
    if (escape === "c") return [out, true];
    if (known >= 0 && known % 2 === 0) out += ESCAPES[known + 1];
    else if (escape === "x" && digits > 0) {
      out += String.fromCharCode(hex);
      i += digits;
    } else if (escape === "0") {
      let octal = 0;
      for (const end = Math.min(i + 3, input.length); i < end && input[i] >= "0" && input[i] <= "7"; i++) {
        octal = (octal * 8 + input.charCodeAt(i) - 48) & 0xff;
      }
      out += String.fromCharCode(octal);
    } else out += "\\" + escape;
  }
  return [out, false];
}

function singleOf(text: string): number {
  return text.trim() !== text || text === "" || "xXoObB".includes(text.at(1) ?? "0") ? NaN : Math.fround(Number(text));
}

/** The fewest digits that tell it from other 32-bit numbers, without an exponent. */
function textOfSingle(n: number): string {
  if (Number.isInteger(n) && Math.abs(n) < 16777216) return Object.is(n, -0) ? "-0" : String(n);
  let digits = 0;
  while (digits < 8 && Math.fround(Number(n.toExponential(digits))) !== n) digits++;
  const [mantissa, exponent] = n.toExponential(digits).split("e");
  const all = mantissa.replace("-", "").replace(".", "");
  const point = (parseInt(exponent) | 0) + 1;
  const sign = n < 0 ? "-" : "";
  if (point <= 0) return sign + "0." + "0".repeat(0 - point) + all;
  return sign + (point >= all.length ? all.padEnd(point, "0") : all.slice(0, point) + "." + all.slice(point));
}

export class Builtin implements Alone {
  /** Those up to the first that does not begin with `-` */
  readonly flags: string[];
  readonly operands: string[];
  hasFailed = false;

  constructor(
    private readonly name: string,
    private readonly args: string[],
    readonly env: Env,
    private readonly io: IO,
  ) {
    const count = this.args.findIndex(arg => !arg.startsWith("-"));
    this.flags = this.args.slice(0, count < 0 ? this.args.length : count);
    this.operands = this.args.slice(this.flags.length);
  }

  private codeOfFailedWrite(errno: int): int {
    if (this.name === "echo" || this.name === "which") return 65536 - errno;
    return this.name === "cat" || this.name === "rm" ? errno : 1;
  }

  async print(text: string): Promise<int> {
    if (this.io.stdout.keeps(text)) return 0;
    const errno = await this.io.stdout.write(bytesOf(text));
    return errno === 0 ? 0 : this.codeOfFailedWrite(errno);
  }

  async complain(text: string, code: int = 1): Promise<int> {
    const errno = await this.io.stderr.write(bytesOf(text));
    return errno === 0 ? code : this.codeOfFailedWrite(errno);
  }

  fail(message: string): Promise<int> {
    return this.complain(this.name + ": " + message + "\n");
  }

  illegal(flag: string): Promise<int> {
    return this.fail("illegal option -- " + flag);
  }

  unsupported(flag: string): Promise<int> {
    return this.fail("unsupported option, please open a GitHub issue -- " + flag);
  }

  describe(failure: Failure): string {
    const words = messageOf(failure.errno);
    if (words === "") return this.name + ": unknown error " + failure.errno + "\n";
    return this.name + ": " + (failure.path === "" ? "" : failure.path + ": ") + words + "\n";
  }

  /** What has become of one of several tasks */
  async report(complaint: string, output: string): Promise<void> {
    this.hasFailed ||= complaint !== "";
    await this.io.stderr.write(bytesOf(complaint));
    await this.io.stdout.write(bytesOf(output));
  }

  run(): Promise<int> {
    switch (this.name) {
      case "true":
        return Promise.resolve<int>(0);
      case "false":
        return Promise.resolve<int>(1);
      case "pwd":
        return this.args.length > 0 ? this.fail("too many arguments") : this.print(this.env.cwd + "\n");
      case "exit":
        return this.exit();
      case "basename":
        return this.eachPath(path => basename(path) || withoutTrailingSlash(path));
      case "dirname":
        return this.eachPath(path => dirname(path) ?? (path.startsWith("/") ? "/" : "."));
      case "cd":
        return this.cd();
      case "echo":
        return this.echo();
      case "export":
        return this.export();
      case "cat":
        return this.cat();
      case "which":
        return this.which();
      case "seq":
        return this.seq();
      case "mv":
        return mv(this);
      case "rm":
        return rm(this);
      case "ls":
        return ls(this);
      case "mkdir":
        return mkdir(this);
      case "touch":
        return touch(this);
      case "cp":
        return cp(this);
      default:
        return this.yes();
    }
  }

  private async exit(): Promise<int> {
    if (this.args.length === 0) return 0;
    if (this.args.length > 1) return await this.fail("too many arguments");
    const n = parseUnsigned(bytesOf(this.args[0].slice(this.args[0].startsWith("+") ? 1 : 0)), 10);
    return n === null ? await this.fail("numeric argument required") : Number(n & 255n) | 0;
  }

  private eachPath(part: (path: string) => string): Promise<int> {
    if (this.args.length === 0) return this.complain("usage: " + this.name + " string\n");
    return this.print(this.args.map(path => part(path) + "\n").join(""));
  }

  private async cd(): Promise<int> {
    if (this.args.length > 1) return await this.fail("too many arguments");
    const to = this.args.length === 0 ? this.env.get("HOME") : this.args[0] === "-" ? this.env.previousCwd : this.args[0];
    if (to === "" && this.args.length === 0) return await this.fail("HOME not set");
    const failure = this.env.changeCwd(to);
    if (failure === null) return 0;
    if (failure.errno === E.NOTDIR || failure.errno === E.NOENT) return await this.fail("not a directory: " + to);
    if (failure.errno === E.NAMETOOLONG) return await this.fail("file name too long");
    return await this.fail((messageOf(failure.errno) || "unknown error") + ": " + to);
  }

  private echo(): Promise<int> {
    let endsLine = true;
    let hasEscapes = false;
    let first = 0;
    for (; first < this.flags.length && this.flags[first].length > 1; first++) {
      const letters = this.flags[first].slice(1).split("");
      if (!letters.every(c => "neE".includes(c))) break;
      for (const c of letters) {
        if (c === "n") endsLine = false;
        else hasEscapes = c === "e";
      }
    }
    let out = "";
    for (let i = first; i < this.args.length; i++) {
      const arg = this.args[i];
      if (i > first) out += " ";
      if (hasEscapes) {
        const [text, isEnd] = unescaped(arg);
        out += text;
        if (isEnd) return this.print(out);
      } else if (i + 1 === this.args.length && arg.endsWith("\n")) {
        let end = arg.length;
        while (end > 2 && arg[end - 2] === "\n") end--;
        return this.print(out + arg.slice(0, end));
      } else out += arg;
    }
    return this.print(endsLine ? out + "\n" : out);
  }

  private async export(): Promise<int> {
    const exported = this.env.exported;
    if (this.args.length === 0)
      return await this.print(
        [...exported.all.keys()]
          .sort()
          .map(name => name + "=" + exported.all.get(name)! + "\n")
          .join(""),
      );
    for (const arg of this.args) {
      const at = arg.indexOf("=");
      if (arg !== "") exported.set(at < 0 ? arg : arg.slice(0, at), at < 0 ? "" : arg.slice(at + 1));
    }
    return 0;
  }

  private async copyOut(from: File): Promise<int> {
    for (;;) {
      const read = await from.read();
      if (typeof read === "number") return read;
      if (read.length === 0) return 0;
      const errno = await this.io.stdout.write(read);
      if (errno !== 0) return errno;
    }
  }

  private async cat(): Promise<int> {
    if (this.flags.length > 0) {
      const flag = this.flags[0];
      if (flag.length < 2) return await this.illegal(flag);
      return "benstuv".includes(flag[1]) ? await this.unsupported(flag.slice(0, 2)) : await this.illegal(flag.slice(2));
    }
    const stdin = this.io.stdin;
    if (this.args.length === 0) return stdin === null ? await this.io.stdout.write(this.io.input) : await this.copyOut(stdin);
    for (let i = 0; i < this.args.length; i++) {
      const fd = openAt(this.env.fd, this.args[i], 0);
      if (typeof fd === "number") return await this.complain(this.describe(new Failure(0 - fd, this.args[i])));
      const file = File.of(fd);
      const code = await this.copyOut(file);
      file.close();
      if (code !== 0) return code;
    }
    return 0;
  }

  private async which(): Promise<int> {
    if (this.args.length === 0) return (await this.print("\n")) || 1;
    let code = 0;
    for (let i = 0; i < this.args.length; i++) {
      const found = which(bytesOf(this.env.exported.all.get("PATH") ?? ""), bytesOf(this.env.cwd), bytesOf(this.args[i]));
      const missing = (this.io.stdout.file === null ? "which: " : "") + this.args[i] + " not found";
      if (found === null) code = 1;
      const failed = await this.print((found === null ? missing : latin1(found.view())) + "\n");
      if (failed !== 0) return failed;
    }
    return code;
  }

  private seq(): Promise<int> {
    let separator = "\n";
    let terminator = "";
    let at = 0;
    for (; at < this.args.length; at++) {
      const flag = this.args[at];
      const letter = flag === "--separator" || flag.startsWith("-s") ? "s" : flag === "--terminator" || flag.startsWith("-t") ? "t" : "";
      if (flag === "-w" || flag === "--fixed-width") continue;
      if (letter === "") break;
      const isApart = flag.length === 2 || flag.startsWith("--");
      if (isApart && ++at === this.args.length) return this.fail("option requires an argument -- " + letter);
      const value = isApart ? this.args[at] : flag.slice(2);
      if (letter === "s") separator = value;
      else terminator = value;
    }
    if (at === this.args.length) return this.complain(SEQ_USAGE);
    const numbers = this.args.slice(at, at + 3).map(singleOf);
    if (!numbers.every(n => Number.isFinite(n))) return this.fail("invalid argument");
    const start = numbers.length === 1 ? 1 : numbers[0];
    const end = numbers[numbers.length - 1];
    const step = numbers.length === 3 ? numbers[1] : start > end ? -1 : 1;
    if (step === 0) return this.fail("zero increment");
    if (start > end && step > 0) return this.fail("needs negative decrement");
    if (start < end && step < 0) return this.fail("needs positive increment");
    let out = "";
    for (let n = start; step > 0 ? n <= end : n >= end; n = Math.fround(n + step)) {
      out += textOfSingle(n) + separator;
      if (Math.fround(n + step) === n) break;
    }
    return this.print(out + terminator);
  }

  private async yes(): Promise<int> {
    const line = (this.args.length === 0 ? "y" : this.args.join(" ")) + "\n";
    const chunk = bytesOf(line.repeat(Math.max(Math.trunc(8192 / line.length), 1)));
    const out = this.io.stdout;
    if (out.file !== null) {
      while ((await out.write(chunk)) === 0);
      return 1;
    }
    for (;;) {
      for (let i = 0; i < 4; i++) if (out.writeToMemory(chunk) !== 0) return await this.fail("ENOSPC");
      await nextTurn();
    }
  }
}
