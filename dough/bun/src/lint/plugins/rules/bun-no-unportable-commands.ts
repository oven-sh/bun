"use on demand";
"use among threads";
import { trimAsciiStart } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isAsciiAlphanumeric, isAsciiLetter, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, holdsFor } from "../../../../rust/core.ts";
import { anyFrom } from "../../../../rust/lists.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { contains, immutableLastIndexOfChar, indexOf, indexOfAny } from "../../../bun-core/string/immutable.ts";
import { OfU32 } from "../../../common/manuals.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { calleeName } from "../../oxlint/ast-util.ts";
import {
  type LaunchOptions,
  LaunchOptionsKind,
  Starter,
  isListed,
  launchOptionsGet,
  launchOptionsOf,
  launches,
  listOption,
  staticPrefix,
} from "../bun.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const SCRIPTS: [string, string, string, string, string] = ["npm", "npx", "pnpm", "pnpx", "yarn"];

const NEW_TABLE_5: Lasting<string[]> = [SCRIPTS[0], SCRIPTS[1], SCRIPTS[2], SCRIPTS[3], SCRIPTS[4]];

/**
 * Disallow starting a process with a hard-coded command that doesn't work the same on every system.
 *
 * `scripts`: commands that package managers install on Windows as `.cmd` files. See "Spawning .bat and .cmd files on
 * Windows" in the Node.js docs. `posixOnly`: POSIX.1-2017 utilities (XCU, chapter 4) that Windows doesn't have.
 */
export class NoUnportableCommands implements Value {
  constructor(
    readonly scripts: Lasting<Bytes[]>,
    readonly posixOnly: Lasting<Bytes[]>,
    readonly launchers: Lasting<Bytes[]>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "no-unportable-commands", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  /** Reports a problem with a call that starts a process. Returns the command if it reported one. */
  checkLaunch(call: Call, starter: Starter, cx: Pinned<Cx<NoUnportableCommands>>): Expr | null {
    const options = launchOptionsOf(call, starter);
    const command = commandOf(call, starter, options);
    if (command === null) return null;
    const prefix = staticPrefix(command);
    if (prefix === null) return null;
    const [text, isWhole] = prefix;
    const expr = launchOptionsGet(options, "shell");
    const hasShellOption = expr !== null && expr.tag() !== ExprTag.False;
    const usesShell = starter === Starter.Shell || hasShellOption;
    // A shell runs the first word as the program.
    const end = usesShell ? indexOfAny(text, letters(" \t\n")) : null;
    if (end === null && !isWhole) return null;
    const to = end ?? text.length;
    if (to > text.length) return null;
    const path = cut(text, 0, to);
    const lastIndex = immutableLastIndexOfChar(path, ch("/"));
    const from = lastIndex !== null ? lastIndex + 1 : 0;
    if (from > path.length) return null;
    const program = cut(path, from);
    const mayUseShell = usesShell || options.kind === LaunchOptionsKind.Unknown;
    if (isListed(this.posixOnly, program)) {
      cx.report(command, POSIX_ONLY).data("command", program).drop();
    } else if (!mayUseShell && isListed(this.scripts, program)) {
      cx.report(command, NEEDS_SHELL).data("command", program).drop();
    } else {
      if (!usesShell) return null;
      let operator: string | null = null;
      for (const item of SHELL_OPERATORS) {
        if (contains(text, bytesNear(item))) {
          operator = item;
          break;
        }
      }
      if (operator === null) return null;
      cx.report(command, SHELL_SYNTAX).data("operator", operator).drop();
    }
    return command;
  }

  check(cx: Pinned<Cx<NoUnportableCommands>>): void {
    const file = cx.base.file;
    const launched = pinned(launches(file));
    if (this.launchers.length !== 0) {
      for (const item of file.exprsOf(ExprTag.Call)) {
        const it = groupedExpr(file, item).asCall();
        if (it === null) continue;
        const name = calleeName(it);
        if (!(name !== null && isListed(this.launchers, name.bytes()))) continue;
        launched.push([it, Starter.File]);
      }
    }
    const all = launched.all();
    const set = pinned(HashSet.default2<u32, typeof OfU32>(OfU32));
    for (const value of all) {
      const checkLaunch = this.checkLaunch(value[0], value[1], cx);
      if (checkLaunch === null) continue;
      const start = checkLaunch.span().start;
      set.insert(start);
    }
    const exprTags: Lasting<ExprTag[]> = [ExprTag.String, ExprTag.Template];
    for (const part of exprTags) {
      for (const item of file.exprsOf(part)) {
        const e = groupedExpr(file, item);
        const kind = e.kind();
        let hasPs: boolean;
        if (kind.kind === ExprKindTag.String) {
          const value = kind.value;
          hasPs = !e.isJsxText() && hasPsWithOptions(value.bytes());
        } else if (kind.kind === ExprKindTag.Template) {
          const template = kind.value;
          const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, template.quasiCount()]);
          const from = ref.value[0];
          const end = ref.value[1];
          hasPs = anyFrom(from, end, i => hasPsWithOptions(template.raw(i)));
        } else {
          hasPs = false;
        }
        if (hasPs) {
          const value = e.span().start;
          if (!set.has(value)) cx.report(e, PS_OPTIONS).drop();
        }
      }
    }
  }

  static new(options: Lasting<Json[]>): NoUnportableCommands {
    "use inline";
    return new NoUnportableCommands(
      listOption(options, "scripts", NEW_TABLE_5),
      listOption(options, "posixOnly", POSIX_ONLY_UTILITIES),
      listOption(options, "launchers", []),
    );
  }

  finish(cx: Pinned<Cx<NoUnportableCommands>>): void {
    this.check(cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const NEEDS_SHELL: Message = Message.new(
  "needsShell",
  "On Windows, `{{command}}` is the script `{{command}}.cmd`, which cannot run without a shell.",
);

const POSIX_ONLY: Message = Message.new("posixOnly", "`{{command}}` does not exist on Windows.");

const SHELL_SYNTAX: Message = Message.new("shellSyntax", "`{{operator}}` is shell syntax, and the shell differs between systems.");

const PS_OPTIONS: Message = Message.new("psOptions", "`ps` options differ between systems, and `ps` does not exist on Windows.");

const POSIX_ONLY_UTILITIES: Lasting<string[]> = [
  "awk",
  "basename",
  "cat",
  "chmod",
  "chown",
  "cp",
  "cut",
  "df",
  "dirname",
  "du",
  "env",
  "grep",
  "head",
  "id",
  "kill",
  "ln",
  "ls",
  "mkfifo",
  "mv",
  "nohup",
  "ps",
  "pwd",
  "rm",
  "sed",
  "sh",
  "sleep",
  "tail",
  "tee",
  "touch",
  "tr",
  "uname",
  "wc",
  "xargs",
];

const SHELL_OPERATORS: Lasting<string[]> = ["&&", "||", "|", ";", ">", "<", "$(", "`"];

/** Returns the expression that specifies the program to start. */
function commandOf(call: Call, starter: Starter, options: LaunchOptions): Expr | null {
  const first = call.args().first(Expr);
  if (first === null) return null;
  if (starter !== Starter.Bun) return first;
  let list: Expr;
  if (first.tag() === ExprTag.Object) {
    const expr = launchOptionsGet(options, "cmd");
    if (expr === null) return null;
    list = expr;
  } else {
    list = first;
  }
  const kind = list.kind();
  if (kind.kind === ExprKindTag.Array) {
    return kind.value.first(Expr);
  }
  return null;
}

/** True if `text` contains the word `ps` followed by options: `ps -ef`, `ps aux`. */
function hasPsWithOptions(text: Bytes): boolean {
  for (;;) {
    const at = indexOf(text, letters("ps "));
    if (at === null) break;
    let before: u8 | null;
    if (at >= 1) {
      const at2 = at - 1;
      before = at2 < text.length ? text[at2] : null;
    } else {
      before = null;
    }
    const from = at + 3;
    const after = from <= text.length ? cut(text, from) : NOTHING;
    const isWord = before === null || holdsFor(before, it => !isAsciiAlphanumeric(it) && !(it === 95 || it === 45 || it === 46));
    const options = trimAsciiStart(after);
    const hasOptions =
      options.length >= 2 && options[0] === ch("-")
        ? holdsFor(options[1], letter => isAsciiLetter(letter))
        : startsWithText(options, "aux") || startsWithText(options, "ax");
    if (isWord && hasOptions) return true;
    text = after;
  }
  return false;
}
