// From states/Expansion.rs
import { ch, latin1 } from "dough";
import { GlobWalker } from "../../glob/components.ts";
import { walk } from "../../glob/walker.ts";
import { bytesOf, Vec8 } from "../../rust/bytes.ts";
import { Err } from "../../rust/core.ts";
import { messageOf } from "../../sys/messages.ts";
import { AtomKind, SimpleAtomKind } from "../ast.ts";
import type { Atom, CmdSubst, SimpleAtom } from "../ast.ts";
import { calculateExpandedAmount, expand as expandBraces, ParserError, tokenize } from "../braces.ts";
import type { Env } from "./env.ts";
import type { Interpreter } from "./interpreter.ts";
import { nextTurn } from "./io.ts";
import { E } from "./paths.ts";

const MAX_BRACE_EXPANSIONS = 65536;
const isBlank = (c: string): boolean => c === " " || c === "\n" || c === "\r" || c === "\t";

function trimmedAtEnd(text: string): string {
  let end = text.length;
  while (end > 0 && isBlank(text[end - 1])) end--;
  return text.slice(0, end);
}

export class Expansion {
  /** The first is only ended by what comes after it, so that nothing is empty before the first that is not. */
  readonly words: string[] = [""];
  hasQuotedEmpty = false;
  exitCode = 0;
  /** What to print, if it has failed */
  error: string | null = null;
  private current = "";
  /** Where `current` has characters that mean something. */
  private special: u32[] = [];

  constructor(
    private readonly shell: Interpreter,
    private readonly env: Env,
    private readonly isAssigned: boolean,
  ) {}

  private add(word: string): void {
    if (this.words.length === 1 && this.words[0] === "") this.words[0] = word;
    else this.words.push(word);
  }

  private endWord(): void {
    this.add(this.current);
    this.current = "";
    this.special.length = 0;
  }

  private addSpecial(text: string): void {
    for (let i = 0; i < text.length; i++) this.special.push(this.current.length + i);
    this.current += text;
  }

  private simple(atom: SimpleAtom): void {
    switch (atom.kind) {
      case SimpleAtomKind.Text:
        return void (this.current += latin1(atom.value));
      case SimpleAtomKind.QuotedEmpty:
        return void (this.hasQuotedEmpty = true);
      case SimpleAtomKind.Var:
        return void (this.current += this.env.get(latin1(atom.value)));
      case SimpleAtomKind.VarArgv:
        return void (this.current += this.shell.host.argument(atom.value));
      case SimpleAtomKind.Asterisk:
        return this.addSpecial("*");
      case SimpleAtomKind.DoubleAsterisk:
        return this.addSpecial("**");
      case SimpleAtomKind.BraceBegin:
        return this.addSpecial("{");
      case SimpleAtomKind.BraceEnd:
        return this.addSpecial("}");
      case SimpleAtomKind.Comma:
        return this.addSpecial(",");
      case SimpleAtomKind.Tilde:
        return void (this.current += this.env.get("HOME"));
    }
  }

  private split(output: string): void {
    const parts = output.replaceAll("\n", " ");
    let start = 0;
    while (start < parts.length && isBlank(parts[start])) start++;
    const words = trimmedAtEnd(parts.slice(start)).split(" ");
    for (let i = 0; i < words.length; i++) {
      if (words[i] === "") continue;
      this.current += words[i];
      if (i + 1 < words.length) this.endWord();
    }
  }

  private async substitute(what: CmdSubst, isAlone: boolean): Promise<void> {
    const [code, all] = await this.shell.capture(what.script, this.env);
    const output = all.replaceAll("\0", "");
    if (code !== 0 && isAlone) this.exitCode = code;
    if (!what.quoted && !this.isAssigned) return this.split(output);
    this.current += trimmedAtEnd(output);
    if (output.length < all.length && what.quoted) this.hasQuotedEmpty = true;
  }

  private putHomeFirst(): void {
    const before =
      this.current.startsWith("/") || (this.current === "" && this.hasQuotedEmpty) ? this.env.get("HOME") : this.current === "" ? "" : "~";
    this.current = before + this.current;
    for (let i = 0; i < this.special.length; i++) this.special[i] += before.length;
  }

  /** `current`, with what `escape` adds in place of the characters that stand for themselves. */
  private escaped(escape: (c: u8, to: Vec8) => void): Vec8 {
    const all = new Vec8(this.current.length);
    for (let i = 0, next = 0; i < this.current.length; i++) {
      const c = this.current.charCodeAt(i) & 0xff;
      if (next < this.special.length && this.special[next] === i) {
        next++;
        all.push(c);
      } else escape(c, all);
    }
    return all;
  }

  private braces(): string | null {
    const escaped = this.escaped((c, to) => {
      if (c === ch("{") || c === ch("}") || c === ch(",") || c === ch("\\")) to.push(ch("\\"));
      to.push(c);
    });
    const lexed = tokenize(escaped.finish());
    const count = calculateExpandedAmount(lexed.tokens);
    if (count > MAX_BRACE_EXPANSIONS) return "too many brace expansions (" + count + " > " + MAX_BRACE_EXPANSIONS + ")";
    if (count === 0) return (this.add(this.current), null);
    const out: Vec8[] = [];
    for (let i = 0; i < count; i++) out.push(new Vec8());
    const failed = expandBraces(lexed.tokens, out, lexed.containsNested);
    if (failed !== undefined) {
      return failed.error === ParserError.TooManyBraces ? "too many braces in brace expansion" : "unexpected token while expanding braces";
    }
    for (const word of out) this.add(latin1(word.view()));
    return null;
  }

  private glob(keepsPattern: boolean): string | null {
    const pattern = this.escaped((c, to) => {
      const text = String.fromCharCode(c);
      const last = String.fromCharCode(to.length > 0 ? to.view()[to.length - 1] : ch("/"));
      if ("*?[]{},".includes(text) || (text === "(" && "?*+@!".includes(last))) to.addText("[" + text + "]");
      else if (text === "!" && last === "/") to.addText("{!}");
      else if (text === "\\") to.addText("[\\\\]");
      else to.push(c);
    });
    const walker = GlobWalker.initWithCwd(pattern.finish(), bytesOf(this.env.cwd), false, false, false, false, false, null);
    const walked = walk(walker);
    const failure = walked instanceof Err && walked.error.errno !== E.NOENT && walked.error.errno !== E.NOTDIR ? walked.error : null;
    if (failure === null && walker.matchedPaths.size > 0) for (const path of walker.matchedPaths) this.add(path);
    else if (keepsPattern) this.endWord();
    else if (failure === null) return "no matches found: " + this.current;
    else return messageOf(failure.errno) + ": " + latin1(new TextEncoder().encode(failure.path));
    return null;
  }

  /** Whether there was no more to it than a word or a variable */
  atOnce(atom: Atom): boolean {
    if (atom.kind !== AtomKind.Simple || (atom.value.kind !== SimpleAtomKind.Text && atom.value.kind !== SimpleAtomKind.Var)) return false;
    this.simple(atom.value);
    this.endWord();
    return true;
  }

  /** `keepsPattern`: if it matches nothing */
  async run(atom: Atom, keepsPattern: boolean): Promise<void> {
    try {
      await this.expand(atom, keepsPattern);
    } catch (e) {
      this.shell.fail(e);
    }
  }

  private async expand(atom: Atom, keepsPattern: boolean): Promise<void> {
    const atoms: Gc<SimpleAtom[]> = atom.kind === AtomKind.Simple ? [atom.value] : atom.value.atoms;
    const startsAtHome = atom.kind === AtomKind.Compound && atoms.length > 0 && atoms[0].kind === SimpleAtomKind.Tilde;
    for (let i = startsAtHome ? 1 : 0; i < atoms.length; i++) {
      const each = atoms[i];
      if (each.kind !== SimpleAtomKind.CmdSubst) this.simple(each);
      else await this.substitute(each.value, atom.kind === AtomKind.Simple);
      if (this.shell.hasFailed) return;
    }
    if (startsAtHome) this.putHomeFirst();
    const hasBraces = atom.kind === AtomKind.Compound && atom.value.braceExpansionHint;
    const hasGlob =
      atom.kind === AtomKind.Compound
        ? atom.value.globHint
        : atom.value.kind === SimpleAtomKind.Asterisk || atom.value.kind === SimpleAtomKind.DoubleAsterisk;
    let error = hasBraces ? this.braces() : null;
    if (error === null && hasGlob) {
      await nextTurn();
      error = this.glob(keepsPattern);
    }
    if (!hasBraces && !hasGlob) this.endWord();
    if (error !== null) this.error = "bun: " + error + "\n";
  }
}
