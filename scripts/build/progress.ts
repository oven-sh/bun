/**
 * What a build prints. On a terminal, one `[done/total]` line that is written over, and above it whatever the
 * commands say; anywhere else, a line for each command as it ends.
 */

import { stripVTControlCharacters } from "node:util";
import { nameColor } from "./tty.ts";

export interface ProgressOptions {
  write(text: string): void;
  /** `write` goes to a terminal, which this process's stdin, stdout and stderr can be lent to a command as. */
  terminal: { columns(): number } | undefined;
  /** `write` ends up somewhere that shows colors. */
  color: boolean;
  /** Write nothing unless a command fails, and then only what commands had to say. */
  quiet: boolean;
  /** Name a command by its command line instead of its description. */
  verbose: boolean;
  /** Follow a failure with its command line, for where nobody can ask `-t commands` afterwards. */
  failedCommandLines: boolean;
}

export interface Command {
  description: string;
  commandLine: string;
}

const CLEAR_LINE = "\r\x1b[K";

export class Progress {
  /** How many commands this build runs, as far as is known. */
  total = 0;
  done = 0;

  private readonly options: ProgressOptions;
  /** The command that last started or ended, unless it has been given a line to keep. */
  private latest: Command | undefined;
  private statusShown = false;
  /** What there is to write once the command that has the terminal gives it back. */
  private held: string | undefined;
  /** What `quiet` has kept back. */
  private unsaid: string | undefined;

  constructor(options: ProgressOptions) {
    this.options = options;
    if (options.quiet) this.unsaid = "";
  }

  get isTerminal(): boolean {
    return this.options.terminal !== undefined;
  }

  streamPrefix(name: string, label: string | undefined): string {
    return `${nameColor(name, `[${name}]`)} ${label === undefined ? "" : `${label} `}`;
  }

  /** Whole lines, above the status. */
  print(text: string): void {
    if (!this.options.color) text = stripVTControlCharacters(text);
    if (this.unsaid !== undefined) this.unsaid += text;
    else if (this.held !== undefined) this.held += text;
    else {
      this.options.write((this.statusShown ? CLEAR_LINE : "") + text);
      this.statusShown = false;
      this.showStatus();
    }
  }

  /** A command of the `console` pool is named now, and has the terminal if there is one. */
  started(command: Command, isConsole: boolean): void {
    if (isConsole) this.print(this.line(command) + "\n");
    if (isConsole && this.isTerminal) {
      this.hideStatus();
      this.held = "";
    }
    this.latest = command;
    this.showStatus();
  }

  finished(command: Command, isConsole: boolean, output: string, failure?: string): void {
    this.done++;
    let text = "";
    if (isConsole) {
      text = this.held ?? "";
      this.held = undefined;
    }
    const said = failure !== undefined || output !== "";
    const named = said || (this.isTerminal ? this.options.verbose : !this.options.quiet);
    if (named && !isConsole) text += this.line(command) + "\n";
    this.latest = named || isConsole ? undefined : command;
    if (failure !== undefined) {
      text = `${this.unsaid ?? ""}${text}\x1b[31mFAILED:\x1b[0m ${failure}\n`;
      this.unsaid = undefined;
      if (this.options.failedCommandLines) text += `${command.commandLine}\n`;
    }
    text += output;
    if (text !== "") this.print(text);
    else this.showStatus();
  }

  wouldRun(command: Command): void {
    this.done++;
    this.print(this.line(command) + "\n");
  }

  /** A command that was stopped. Whoever reads the log of a build that timed out is looking for this one. */
  abandoned(command: Command, isConsole: boolean, output: string): void {
    if (!this.isTerminal) this.print(`stopped: ${command.description}\n${output}`);
    if (isConsole) this.giveTerminalBack();
  }

  /** Write what `quiet` has kept back. */
  speakUp(): void {
    const text = this.unsaid;
    this.unsaid = undefined;
    if (text) this.print(text);
  }

  stopped(why: string): void {
    this.unsaid = undefined;
    this.print(`build stopped: ${why}.\n`);
  }

  /** Nothing more is coming from the commands, even those that were not waited for. */
  end(): void {
    this.latest = undefined;
    this.giveTerminalBack();
    this.hideStatus();
  }

  private giveTerminalBack(): void {
    const text = this.held;
    this.held = undefined;
    if (text !== undefined) this.print(text);
  }

  private hideStatus(): void {
    if (this.statusShown) this.options.write(CLEAR_LINE);
    this.statusShown = false;
  }

  private line(command: Command): string {
    return `[${this.done}/${this.total}] ${this.options.verbose ? command.commandLine : command.description}`;
  }

  private showStatus(): void {
    const { terminal } = this.options;
    if (terminal === undefined || this.held !== undefined || this.latest === undefined) return;
    const status = `[${this.done}/${this.total}] ${this.latest.description}`;
    // The last column is left empty: some terminals wrap on writing it.
    const width = terminal.columns() - 1;
    const half = Math.max(0, (width - 3) >> 1);
    const fitted = status.length <= width ? status : `${status.slice(0, half)}...${status.slice(status.length - half)}`;
    this.options.write(CLEAR_LINE + fitted);
    this.statusShown = true;
  }
}
