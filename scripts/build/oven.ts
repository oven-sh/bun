/**
 * What a build looks like on a terminal with colors: an oven, redrawn in place under whatever is printed. What the
 * commands say on the way goes to a log; failures, checks and the first few warnings of each sort are printed too.
 */

import { writeFileSync } from "node:fs";
import { stripVTControlCharacters } from "node:util";
import { type Command, Progress, type ProgressOptions, type Work } from "./progress.ts";
import { type Lane, ruleLane } from "./timings.ts";
import { formatElapsed } from "./tty.ts";

export interface OvenOptions extends ProgressOptions {
  terminal: { columns(): number; rows(): number };
  /** What is being built, and for what. */
  title: string;
  subtitle: string;
  jobs: number;
  logPath: string;
  env: NodeJS.ProcessEnv;
  now?: () => number;
}

// ─── Colors ───

/** 0xRRGGBB, or the terminal's own. */
type Color = number;
const NONE: Color = -1;
const MUTED = 0x8b8b96;
const TRACK = 0x3f3f49;
const PINK = 0xf472b6;
const GOLD = 0xfbbf24;
const GREEN = 0x4ade80;
const RED = 0xf87171;
const WHITE = 0xffffff;
const GLOW = [PINK, 0xfb7185, 0xfb923c, GOLD];
const ASH = [0x7f1d1d, 0xb91c1c, 0x57534e];
const FLAME = [0x7f1d1d, 0xdc2626, 0xf97316, GOLD, 0xfef3c7];

const clamp = (x: number, low = 0, high = 1) => Math.min(high, Math.max(low, x));

function mix(from: Color, to: Color, t: number): Color {
  const channel = (shift: number) => {
    const a = (from >> shift) & 255;
    return Math.round(a + (((to >> shift) & 255) - a) * clamp(t)) << shift;
  };
  return channel(16) | channel(8) | channel(0);
}

function along(stops: Color[], t: number): Color {
  const at = clamp(t) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(at));
  return mix(stops[i]!, stops[i + 1]!, at - i);
}

/** The nearest of xterm's 6×6×6 cube and its 24 grays. */
function xterm256(color: Color): number {
  const rgb = [color >> 16, (color >> 8) & 255, color & 255];
  const distance = (value: (i: number) => number) => rgb.reduce((sum, c, i) => sum + (c - value(i)) ** 2, 0);
  const steps = rgb.map(c => (c < 48 ? 0 : c < 115 ? 1 : Math.floor((c - 35) / 40)));
  const gray = clamp(Math.round(((rgb[0]! + rgb[1]! + rgb[2]!) / 3 - 8) / 10), 0, 23);
  return distance(() => 8 + gray * 10) < distance(i => (steps[i] === 0 ? 0 : 55 + steps[i]! * 40))
    ? 232 + gray
    : 16 + steps[0]! * 36 + steps[1]! * 6 + steps[2]!;
}

/** Assumed, but for the terminals known to lack it: ssh does not pass COLORTERM on. */
const hasTrueColor = (env: NodeJS.ProcessEnv): boolean =>
  /truecolor|24bit/.test(env.COLORTERM ?? "") ||
  (env.TERM_PROGRAM !== "Apple_Terminal" && !/^(linux|screen)/.test(env.TERM ?? ""));

/** Others take OSC 9 for a notification. */
const hasProgressIndicator = (env: NodeJS.ProcessEnv): boolean =>
  env.WT_SESSION !== undefined || /ghostty/.test(`${env.TERM} ${env.TERM_PROGRAM}`);

// ─── A grid of cells ───

class Screen {
  readonly width: number;
  readonly height: number;
  private readonly cells: { char: string; fg: Color; bg: Color; bold: boolean }[];

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.cells = Array.from({ length: width * height }, () => ({ char: " ", fg: NONE, bg: NONE, bold: false }));
  }

  put(x: number, y: number, char: string, fg = NONE, bg = NONE, bold = false): void {
    if (x >= 0 && x < this.width && y >= 0 && y < this.height) this.cells[y * this.width + x] = { char, fg, bg, bold };
  }

  /** Returns the column after it. */
  text(x: number, y: number, text: string, fg = NONE, bold = false): number {
    for (const char of text) this.put(x++, y, char, fg, NONE, bold);
    return x;
  }

  /** Ends before `end`. Returns the column it starts at. */
  right(end: number, y: number, text: string, fg = NONE, bold = false): number {
    this.text(end - text.length, y, text, fg, bold);
    return end - text.length;
  }

  /** The upper and the lower half of a cell. */
  pixels(x: number, y: number, top: Color, bottom: Color): void {
    if (top === bottom) this.put(x, y, " ", NONE, top);
    else if (top === NONE) this.put(x, y, "▄", bottom);
    else this.put(x, y, "▀", top, bottom);
  }

  lines(trueColor: boolean): string[] {
    const code = (color: Color) =>
      color === NONE
        ? "9"
        : trueColor
          ? `8;2;${color >> 16};${(color >> 8) & 255};${color & 255}`
          : `8;5;${xterm256(color)}`;
    return Array.from({ length: this.height }, (_, y) => {
      const row = this.cells.slice(y * this.width, (y + 1) * this.width);
      row.length = row.findLastIndex(cell => cell.char !== " " || cell.bg !== NONE) + 1;
      let [line, fg, bg, bold] = ["", "9", "9", false];
      for (const cell of row) {
        const changes: string[] = [];
        if (cell.char !== " " && cell.bold !== bold) changes.push((bold = cell.bold) ? "1" : "22");
        if (cell.char !== " " && code(cell.fg) !== fg) changes.push(`3${(fg = code(cell.fg))}`);
        if (code(cell.bg) !== bg) changes.push(`4${(bg = code(cell.bg))}`);
        line += (changes.length > 0 ? `\x1b[${changes.join(";")}m` : "") + cell.char;
      }
      return `${line}\x1b[0m`;
    });
  }
}

/** Only what is sure to be one column wide. */
const narrow = (text: string) => stripVTControlCharacters(text).replace(/[^\x20-\x7e→]/g, "");

function fit(text: string, width: number): string {
  if (text.length <= width) return text;
  return width < 1 ? "" : `${text.slice(0, width - 1)}…`;
}

function fitMiddle(text: string, width: number): string {
  const tail = width >> 1;
  return text.length <= width ? text : fit(text, width - tail) + text.slice(text.length - tail);
}

function clock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

// ─── The bun ───

const BUN = [
  ".........KK.........",
  ".......KKWWKK.......",
  ".....KKWWSSWWKK.....",
  "...KKWWWSWWSWWWKK...",
  "..KWWWWSWWWWSWWWWK..",
  ".KWWWWWWWWWWWWWWWWK.",
  ".KWWWWWWWWWWWWWWWWK.",
  "KWWWWWWWWWWWWWWWWWWK",
  "KWWWWWWWWWWWWWWWWWSK",
  "KWPPWWWWWWWWWWWWPPSK",
  "KWWWWWWWWWWWWWWWWSSK",
  ".KSWWWWWWWWWWWWWSSK.",
  "..KKSSSWWWWWSSSSKK..",
  "....KKKKKKKKKKKK....",
];

type Mood = "baking" | "ready" | "burnt" | "pulled";

const FACES: Record<Mood | "blinking", { eye: string[]; mouth: string[] }> = {
  baking: { eye: ["HE.", "EE.", "EE."], mouth: ["MMMM", ".TT."] },
  blinking: { eye: ["...", "...", "EE."], mouth: ["MMMM", ".TT."] },
  ready: { eye: ["...", ".E.", "E.E"], mouth: ["MMMM", "MTTM", ".MM."] },
  burnt: { eye: ["H.H", ".H.", "H.H"], mouth: [".MM.", "M..M"] },
  pulled: { eye: ["...", "...", "EEE"], mouth: ["....", ".EE."] },
};

/** In pixels: steam, the bun, and the fire under it. */
const HEARTH = 22;
const FIRE_HEIGHT = 12;
const SPARKLES: [x: number, y: number, char: string, color: Color][] = [
  [2, 1, "✦", GOLD],
  [5, 0, "·", PINK],
  [16, 0, "✧", PINK],
  [19, 2, "✦", GOLD],
  [0, 3, "·", GOLD],
  [21, 4, "·", PINK],
  [1, 9, "✧", GOLD],
  [20, 9, "✦", PINK],
  [10, 10, "·", GOLD],
];

// ─── What is known of the build ───

const LANES: Record<Lane, { label: string; color: Color; doing: string }> = {
  "Rust": { label: "rust", color: 0xfb923c, doing: "rising" },
  "C and C++": { label: "c++", color: 0x60a5fa, doing: "baking" },
  "codegen": { label: "gen", color: 0xa78bfa, doing: "kneading" },
  "dependencies": { label: "deps", color: 0x2dd4bf, doing: "gathering ingredients" },
  "link and checks": { label: "link", color: PINK, doing: "glazing" },
  "other": { label: "other", color: 0x94a3b8, doing: "baking" },
};
const LANE_NAMES = Object.keys(LANES) as Lane[];

interface Tally {
  done: number;
  total: number;
  /** Of the commands that have not started: what they last took together, and how many have never run. */
  queuedMs: number;
  queuedBlind: number;
  /** Of the commands that ended and had run before: then, and now. */
  lastedMs: number;
  tookMs: number;
}

interface Running {
  command: Command;
  lane: Lane;
  start: number;
  burner: number;
  announced: boolean;
  /** What it streamed, for if it fails. */
  said: string;
  lastLine: string;
}

const FRAME_MS = 80;
const BUCKET_MS = 250;
/** Commands younger than this only light a burner: a list of them would be a blur. */
const LISTED_AFTER_MS = 400;
const TICKER_MS = 4000;
const WARNINGS_SHOWN = 3;
const SPINNER = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
const EIGHTHS = " ▏▎▍▌▋▊▉";
/** As clang, rustc, the linkers, bun and esbuild spell them, but not inside a quoted line of source. */
const WARNING = /^(?!\s*\d*\s*[|│])(?:.*? )?(?:(?:warning|warn|error)(?:\[\w+\])?:|\[WARNING\]) (.*)$/i;
const ABOUT_WARNINGS = /^(In file included from |(warning: )?\d+ warnings? (generated|emitted))/;

export class Oven extends Progress {
  private readonly oven: OvenOptions;
  private readonly now: () => number;
  private readonly trueColor: boolean;
  private readonly tallies = Object.fromEntries(
    LANE_NAMES.map(lane => [lane, { done: 0, total: 0, queuedMs: 0, queuedBlind: 0, lastedMs: 0, tookMs: 0 }]),
  ) as Record<Lane, Tally>;
  private readonly running = new Map<Command, Running>();
  private readonly burners: (Lane | undefined)[] = [];
  private readonly ended: { command: Command; took: number }[] = [];
  /** Milliseconds of work in each lane, for every `BUCKET_MS` of the build. */
  private readonly timeline: number[][] = [];
  private readonly fire = new Float32Array(HEARTH * FIRE_HEIGHT);
  private readonly warnings = new Map<string, { count: number; shown: number }>();
  private readonly seen = new Set<string>();

  private timer: ReturnType<typeof setInterval> | undefined;
  private lit = 0;
  private accounted = 0;
  private frames = 0;
  private fraction = 0;
  private heat = 0;
  private readyAt: number | undefined;
  private readonly burnt = new Set<Lane>();
  private ticker = { text: "", at: -Infinity };
  private pending = "";
  private logged = false;

  constructor(options: OvenOptions) {
    super(options);
    this.oven = { ...options, title: narrow(options.title) };
    this.now = options.now ?? (() => performance.now());
    this.trueColor = hasTrueColor(options.env);
  }

  override get lendsTerminal(): boolean {
    return false;
  }

  override expect(work: Work, by: 1 | -1): void {
    super.expect(work, by);
    this.tallies[ruleLane[work.rule]].total += by;
    this.queue(work, by);
  }

  override replan(running: number): void {
    super.replan(running);
    for (const tally of Object.values(this.tallies)) {
      Object.assign(tally, { total: tally.done, queuedMs: 0, queuedBlind: 0 });
    }
    for (const { lane } of this.running.values()) this.tallies[lane].total++;
  }

  override print(text: string): void {
    if (this.timer === undefined) this.options.write(text);
    else this.pending += text;
  }

  override streamed(command: Command, line: string): void {
    this.record(line);
    if (ruleLane[command.rule] !== "dependencies") return this.print(line);
    this.ticker = { text: narrow(line), at: this.now() };
    const running = this.running.get(command)!;
    running.said += line;
    running.lastLine = line;
  }

  override overheard(command: Command, line: string): void {
    this.running.get(command)!.lastLine = line;
  }

  override announced(command: Command): void {
    this.running.get(command)!.announced = true;
  }

  override started(command: Command): void {
    if (this.timer === undefined) {
      this.lit = this.accounted = this.now();
      this.timer = setInterval(() => this.draw(), FRAME_MS).unref();
    }
    this.account();
    const lane = ruleLane[command.rule];
    const free = this.burners.indexOf(undefined);
    const burner = free === -1 ? this.burners.length : free;
    this.burners[burner] = lane;
    this.queue(command, -1);
    this.running.set(command, { command, lane, start: this.now(), burner, announced: false, said: "", lastLine: "" });
  }

  override finished(command: Command, _tookTerminal: boolean, output: string, failure?: string): void {
    const { lane, start, said } = this.takeOut(command);
    const took = this.now() - start;
    const tally = this.tallies[lane];
    this.done++;
    tally.done++;
    if (command.lasted !== undefined) {
      tally.lastedMs += command.lasted;
      tally.tookMs += took;
    }
    this.ended.push({ command, took });
    this.recordOutput(command, output);

    if (failure !== undefined) {
      // Above the first error rather than at the end, where it would push the errors off the screen.
      const first = this.burnt.size === 0;
      this.burnt.add(lane);
      if (first) this.print(this.card("burnt"));
      const label = this.paint(" FAILED ", WHITE, 0xb91c1c);
      this.print(`${label} ${command.description}\n${this.paint(failure, MUTED)}\n${said}${output}`);
    } else {
      const news = this.newWarnings(said + output);
      if (news !== "") this.print(`${this.paint("▲", GOLD)} ${this.paint(command.description, MUTED)}\n${news}`);
      else if (output !== "") this.ticker = { text: narrow(output.trimEnd().split("\n").at(-1)!), at: this.now() };
    }
  }

  override abandoned(command: Command, _tookTerminal: boolean, output: string): void {
    this.takeOut(command);
    this.recordOutput(command, output);
  }

  override end(complete: boolean): void {
    if (this.timer === undefined) return;
    clearInterval(this.timer);
    this.timer = undefined;
    this.account();
    let text = this.pending;
    this.pending = "";
    if (this.burnt.size === 0) {
      text += this.card(complete ? "ready" : "pulled");
      for (const [sort, { count }] of [...this.warnings].sort(([, a], [, b]) => b.count - a.count).slice(0, 8)) {
        text += `${this.paint(`▲ ${String(count).padStart(5)} ×`, GOLD)} ${sort}\n`;
      }
    }
    if (this.logged) text += this.paint(`what the commands printed: ${this.oven.logPath}`, MUTED) + "\n";
    this.options.write(`\r\x1b[J${text}${this.indicator(0)}`);
  }

  private queue(work: Work, by: 1 | -1): void {
    const tally = this.tallies[ruleLane[work.rule]];
    if (work.lasted === undefined) tally.queuedBlind += by;
    else tally.queuedMs += by * work.lasted;
  }

  private takeOut(command: Command): Running {
    this.account();
    const running = this.running.get(command)!;
    this.running.delete(command);
    this.burners[running.burner] = undefined;
    return running;
  }

  /** Brings `timeline` up to now. Nothing has started or ended since the last time. */
  private account(): void {
    const counts = LANE_NAMES.map(lane => this.burners.filter(burner => burner === lane).length);
    const until = this.now() - this.lit;
    for (let from = this.accounted - this.lit; from < until;) {
      const bucket = Math.floor(from / BUCKET_MS);
      const to = Math.min(until, (bucket + 1) * BUCKET_MS);
      const sums = (this.timeline[bucket] ??= counts.map(() => 0));
      counts.forEach((count, i) => (sums[i]! += count * (to - from)));
      from = to;
    }
    this.accounted = this.lit + until;
  }

  private record(text: string): void {
    try {
      writeFileSync(this.oven.logPath, stripVTControlCharacters(text), { flag: this.logged ? "a" : "w" });
      this.logged = true;
    } catch {
      this.print(text);
    }
  }

  private recordOutput(command: Command, output: string): void {
    if (output !== "") this.record(`── ${command.description}\n${output}`);
  }

  /** The warnings in `output` that have not been printed, until there have been a few of their sort. */
  private newWarnings(output: string): string {
    const lines = output.trimEnd().split("\n");
    const plain = lines.map(stripVTControlCharacters);
    let news = "";
    let showing = false;
    plain.forEach((line, i) => {
      if (ABOUT_WARNINGS.test(line)) return;
      const message = WARNING.exec(line)?.[1];
      if (message !== undefined) {
        const sort =
          /\[(-W[\w+=-]+)\]$/.exec(message)?.[1] ?? fit(narrow(message.replace(/ ?(`[^`]*`|\(.*)/g, "")), 72);
        const tally = this.warnings.get(sort) ?? { count: 0, shown: 0 };
        this.warnings.set(sort, tally);
        tally.count++;
        // rustc says where on the next line.
        const identity = `${line}\n${plain[i + 1]}`;
        showing = tally.shown < WARNINGS_SHOWN && !this.seen.has(identity);
        if (showing) {
          tally.shown++;
          this.seen.add(identity);
        }
      }
      if (showing) news += `${lines[i]}\n`;
    });
    return news;
  }

  // ─── How far along ───

  /** Milliseconds from now to the end of the longest chain behind `running`. */
  private chainLeft({ command, start }: Running): number {
    return (command.chain ?? Infinity) - Math.min(this.now() - start, command.lasted ?? Infinity);
  }

  /** Milliseconds to go, unless too much of what is left has never run here. */
  private estimate(): number | undefined {
    let [work, chain, blind] = [0, 0, 0];
    // How this build's commands compare with their last run: a cold cache, or a warm one.
    const pace = (tally: Tally) => (tally.tookMs + 2000) / (tally.lastedMs + 2000);
    for (const tally of Object.values(this.tallies)) {
      work += tally.queuedMs * pace(tally);
      blind += tally.queuedBlind;
    }
    for (const running of this.running.values()) {
      const { lasted } = running.command;
      if (lasted === undefined) blind++;
      else work += Math.max(0, lasted * pace(this.tallies[running.lane]) - (this.now() - running.start));
      chain = Math.max(chain, this.chainLeft(running));
    }
    if (blind > (this.total - this.done) / 10 || chain === Infinity) return undefined;
    return Math.max(work / this.oven.jobs, chain);
  }

  private advance(): void {
    this.frames++;
    this.account();
    const now = this.now();
    const left = this.estimate();
    if (left === undefined) this.readyAt = undefined;
    else {
      const off = now + left - (this.readyAt ??= now + left);
      this.readyAt += off * (Math.abs(off) > 20_000 ? 0.4 : 0.1);
    }
    const fraction =
      this.readyAt === undefined
        ? this.done / Math.max(1, this.total)
        : (now - this.lit) / Math.max(1, this.readyAt - this.lit);
    this.fraction += (clamp(fraction, 0, 0.99) - this.fraction) * 0.2;
    this.heat += (clamp(this.running.size / this.oven.jobs) - this.heat) * 0.15;

    // Each pixel takes its heat from one below it and loses some. Where it loses more, the fire parts into tongues.
    const fuel = 0.5 + 0.5 * Math.sqrt(this.heat);
    for (let y = 0; y < FIRE_HEIGHT; y++) {
      for (let x = 0; x < HEARTH; x++) {
        const below = (y + 1) * HEARTH + clamp(x + Math.round(Math.random() * 1.4 - 0.7), 0, HEARTH - 1);
        const draught = 0.5 + 0.5 * Math.sin(x * 1.7 + Math.sin(this.frames / 5 + x) * 1.5);
        this.fire[y * HEARTH + x] =
          y === FIRE_HEIGHT - 1
            ? fuel * (0.8 + Math.random() * 0.2)
            : Math.max(0, this.fire[below]! - (0.04 + 0.26 * draught) * (0.5 + Math.random()));
      }
    }
  }

  // ─── Drawing ───

  private draw(): void {
    this.advance();
    const lines = this.live().lines(this.trueColor);
    const above = this.pending === "" ? "" : `\x1b[J${this.pending}\x1b[0m`;
    this.pending = "";
    // The cursor waits on an empty line above the oven: from there one `ESC[J` erases it however a resize has wrapped
    // it, and what something else writes to the terminal (an echoed ^C) lands outside it. No mode outlasts the frame.
    this.options.write(
      `\x1b[?2026h\x1b[?25l\r${above}\x1b[K\n\x1b[?7l${lines.join("\x1b[K\n")}\x1b[K\x1b[J\x1b[?7h` +
        `\x1b[${lines.length}A\r\x1b[?25h${this.indicator(this.burnt.size > 0 ? 2 : 1)}\x1b[?2026l`,
    );
  }

  /** The terminal's own progress bar, in its tab or on the taskbar: off, on, or failed. */
  private indicator(state: 0 | 1 | 2): string {
    if (!hasProgressIndicator(this.oven.env)) return "";
    return `\x1b]9;4;${state};${Math.floor(this.fraction * 100)}\x07`;
  }

  private paint(text: string, fg: Color, bg = NONE): string {
    const screen = new Screen(text.length, 1);
    [...text].forEach((char, x) => screen.put(x, 0, char, fg, bg, bg !== NONE));
    return screen.lines(this.trueColor)[0]!;
  }

  /** The last column is left empty: some terminals wrap on writing it. */
  private get width(): number {
    return clamp(this.oven.terminal.columns() - 1, 1, 104);
  }

  private live(): Screen {
    const { width } = this;
    const rows = this.oven.terminal.rows();
    if (width < 44 || rows < 10) {
      const screen = new Screen(width, 1);
      this.bar(screen, 0, 0, screen.right(width, 0, ` ${this.done}/${this.total}`, MUTED), this.fraction, GLOW);
      return screen;
    }
    const mood = this.burnt.size > 0 ? "burnt" : "baking";
    const roomy = mood === "baking" && width >= 76 && rows >= 22;
    const listed = roomy ? clamp(rows - 22, 3, 8) : clamp(rows - 9, 1, 6);
    const rule = roomy ? 12 : 3;
    const screen = new Screen(width, rule + listed + 3);
    this.walls(screen, mood, rule);
    this.window(screen, mood, roomy);

    const degrees = 20 + 5 * Math.round(this.heat * 46);
    const gauge = screen.right(width - 3, rule, ` ${degrees}°C `, along(FLAME.slice(1, 4), this.heat), true);
    const x = screen.text(
      3,
      rule,
      ` ${String(this.running.size).padStart(String(this.oven.jobs).length)}/${this.oven.jobs} `,
      MUTED,
    );
    const burners = Math.min(this.oven.jobs, gauge - x - 2);
    for (let i = 0; i < burners; i++) {
      const lane = this.burners[i];
      screen.put(x + i, rule, lane === undefined ? "·" : "●", lane === undefined ? MUTED : LANES[lane].color);
    }
    screen.put(x + burners, rule, " ");

    const now = this.now();
    const running = [...this.running.values()];
    const settled = running.filter(r => now - r.start >= LISTED_AFTER_MS);
    const critical = settled.reduce((a, b) => (this.chainLeft(b) > this.chainLeft(a) ? b : a), settled[0]!);
    const shown = settled.slice(0, listed);
    if (settled.indexOf(critical) >= listed) shown[listed - 1] = critical;
    shown.forEach((r, i) => {
      const y = rule + 1 + i;
      const { color } = LANES[r.lane];
      const elapsed = now - r.start;
      screen.put(2, y, SPINNER[(this.frames + r.burner * 3) % SPINNER.length]!, color);
      if (r === critical) screen.put(4, y, "★", GOLD);
      const meter = this.row(screen, y, r.command, elapsed, r.announced ? "rmeta ✓" : "");
      const { lasted } = r.command;
      if (lasted !== undefined && elapsed < lasted) this.meter(screen, meter, y, elapsed / lasted, color);
      else {
        const at = (meter.width - 1) * (0.5 - 0.5 * Math.cos((this.frames + r.burner * 7) / 9));
        for (let dx = 0; dx < meter.width; dx++) {
          screen.put(meter.x + dx, y, "━", mix(color, TRACK, Math.abs(dx - at) / 4));
        }
      }
    });

    const y = screen.height - 2;
    const more = running.length - shown.length;
    if (more > 0) screen.text(6, y, `+ ${more} more`, MUTED);
    const room = this.warningCount(screen, y) - 20;
    const age = (now - this.ticker.at) / TICKER_MS;
    // When there is no news: what may be why a command is taking its time (cargo waiting for a lock).
    const lastLine = settled.find(r => r.lastLine !== "")?.lastLine ?? "";
    if (age < 1) screen.text(18, y, fit(this.ticker.text, room), mix(MUTED, TRACK, age));
    else screen.text(18, y, fit(narrow(lastLine).trim(), room), MUTED);
    return screen;
  }

  /** What stays in the scrollback. */
  private card(mood: Mood): string {
    const { width } = this;
    if (width < 44) return "";
    const roomy = width >= 76;
    const slowest = mood === "ready" ? this.ended.toSorted((a, b) => b.took - a.took).slice(0, 5) : [];
    const rule = roomy ? 12 : 3;
    const screen = new Screen(width, rule + slowest.length + 3);
    this.walls(screen, mood, rule);
    this.window(screen, mood, roomy);

    if (slowest.length > 0) screen.text(3, rule, " slowest ", MUTED);
    slowest.forEach(({ command, took }, i) => {
      const y = rule + 1 + i;
      const { color } = LANES[ruleLane[command.rule]];
      screen.put(3, y, String(i + 1), color, NONE, true);
      this.meter(screen, this.row(screen, y, command, took, ""), y, took / slowest[0]!.took, color);
    });

    const y = screen.height - 2;
    const work = this.ended.reduce((sum, { took }) => sum + took, 0);
    const parallel = (work / Math.max(1, this.now() - this.lit)).toFixed(1);
    const commands = `${this.done} command${this.done === 1 ? "" : "s"}`;
    const totals = `${commands} · ${work < 3.6e6 ? formatElapsed(work) : `${(work / 3.6e6).toFixed(1)}h`} of work · ${parallel} at a time`;
    screen.text(6, y, fit(totals, this.warningCount(screen, y) - 8), MUTED);
    return `\n${screen.lines(this.trueColor).join("\n")}\n\n`;
  }

  private walls(screen: Screen, mood: Mood, rule: number): void {
    const { width, height } = screen;
    const drift = mood === "baking" ? this.frames / 60 : 0;
    // In steps, so that a wall is a few runs of one color.
    const color = (x: number) => {
      const wave = 0.5 - 0.5 * Math.cos(2 * Math.PI * (Math.floor(x / 6) / Math.ceil(width / 6) - drift));
      if (mood === "pulled") return MUTED;
      return mood === "burnt"
        ? along(ASH, wave)
        : mix(TRACK, along(GLOW, wave), mood === "ready" ? 1 : 0.5 + this.heat / 2);
    };
    for (let y = 0; y < height; y++) {
      const [left, middle, right] = y === 0 ? "╭─╮" : y === height - 1 ? "╰─╯" : y === rule ? "├─┤" : "│ │";
      for (let x = 0; x < width; x++) screen.put(x, y, x === 0 ? left! : x === width - 1 ? right! : middle!, color(x));
    }
    const end = screen.right(width - 3, 0, ` ${clock(this.now() - this.lit)} `, NONE, true);
    const x = screen.text(3, 0, fit(` ${this.oven.title} `, end - 4), NONE, true);
    screen.text(x, 0, fit(`${this.oven.subtitle} `, end - x - 1), MUTED);
  }

  /** Everything above the rule. */
  private window(screen: Screen, mood: Mood, roomy: boolean): void {
    const left = roomy ? HEARTH + 4 : 2;
    const end = screen.width - 3;
    const fraction = mood === "ready" ? 1 : this.fraction;
    const percent = `${Math.floor(fraction * 100)}%`;
    const took = formatElapsed(this.now() - this.lit);
    const count = `${this.done}/${this.total}`;

    const [headline, color, detail, aside] =
      mood === "ready"
        ? ["ding!", GOLD, `${this.oven.title} is ready`, took]
        : mood === "burnt"
          ? ["burnt", RED, `at ${percent}`, `${count} · ${took}`]
          : mood === "pulled"
            ? ["out early", MUTED, `at ${percent}`, `${count} · ${took}`]
            : [...this.doing(), percent, `${count} · ${this.toGo()}`];
    const asideAt = screen.right(end, 1, aside, MUTED);
    const x = screen.text(left, 1, headline, color, true);
    [...fit(detail, asideAt - x - 2)].forEach((char, i) => {
      screen.put(x + 1 + i, 1, char, mood === "ready" ? along(GLOW, 1 - i / detail.length) : NONE, NONE, true);
    });
    this.bar(screen, left, 2, end - left, fraction, mood === "burnt" ? ASH : mood === "pulled" ? [MUTED, MUTED] : GLOW);
    if (!roomy) return;

    const half = (end - left + 3) >> 1;
    LANE_NAMES.filter(lane => this.tallies[lane].total > 0).forEach((lane, i) => {
      const { done, total } = this.tallies[lane];
      const { label, color } = LANES[lane];
      const [at, y] = [left + (i % 2) * half, 4 + (i >> 1)];
      if (this.burnt.has(lane)) screen.put(at, y, "✗", RED);
      else screen.put(at, y, done === total ? "✓" : "●", done === total ? GREEN : color);
      screen.text(at + 2, y, label);
      this.meter(screen, { x: at + 8, width: half - 21 }, y, done / total, color);
      screen.right(at + half - 3, y, `${done}/${total}`, MUTED);
    });
    this.load(screen, left, 8, end - left, mood);
    this.hearth(screen, 2, 1, mood, fraction);
  }

  private doing(): [string, Color] {
    const lately = LANE_NAMES.map((_, i) => this.timeline.slice(-8).reduce((sum, bucket) => sum + bucket[i]!, 0));
    const lane = LANE_NAMES[lately.indexOf(Math.max(...lately))]!;
    const rules = [...this.running.keys()].map(command => command.rule);
    const tasting = lane === "link and checks" && !rules.some(rule => /link|strip|^ar$|dsym/.test(rule));
    return [tasting ? "taste-testing" : LANES[lane].doing, LANES[lane].color];
  }

  private toGo(): string {
    if (this.readyAt === undefined) {
      return [...this.running.keys()].some(command => command.chain === undefined) ? "planning" : "first bake";
    }
    const left = this.readyAt - this.now();
    return left < 1500 ? "any moment" : `~${clock(left)} left`;
  }

  private bar(screen: Screen, x: number, y: number, width: number, fraction: number, stops: Color[]): void {
    const eighths = Math.round(fraction * width * 8);
    const shine = this.timer === undefined || stops !== GLOW ? -99 : ((this.frames * 1.2) % (width + 40)) - 10;
    for (let dx = 0; dx < width; dx++) {
      const color = mix(along(stops, dx / width), WHITE, 0.55 - Math.abs(dx - shine) / 9);
      const filled = clamp(eighths - dx * 8, 0, 8);
      if (filled === 8) screen.put(x + dx, y, " ", NONE, color);
      else screen.put(x + dx, y, EIGHTHS[filled]!, color, TRACK);
    }
  }

  private meter(screen: Screen, { x, width }: Span, y: number, fraction: number, color: Color): void {
    const halves = Math.round(clamp(fraction) * width * 2);
    for (let dx = 0; dx < width; dx++) {
      const filled = halves - dx * 2;
      screen.put(x + dx, y, filled === 1 ? "╸" : "━", filled >= 1 ? color : TRACK);
    }
  }

  /** A command's name and time. Returns the room for a meter between them. */
  private row(screen: Screen, y: number, command: Command, ms: number, note: string): Span {
    const meter = { x: screen.width - 13 - (screen.width >> 2), width: screen.width >> 2 };
    screen.right(screen.width - 3, y, formatElapsed(ms));
    const end = screen.right(meter.x - 1, y, note, GREEN) - 1;
    const [verb = "", ...rest] = narrow(command.description).split(" ");
    const x = Math.max(12, screen.text(6, y, verb, LANES[ruleLane[command.rule]].color) + 1);
    const subject = rest
      .join(" ")
      .replace(/^obj[\\/]|\.o(bj)?$|UnifiedSource-/g, "")
      .replace(process.cwd(), ".");
    const cut = Math.max(subject.lastIndexOf("/"), subject.lastIndexOf("\\")) + 1;
    const name = fitMiddle(subject.slice(cut), end - x);
    const room = end - x - name.length;
    const directory = cut <= room ? subject.slice(0, cut) : room < 2 ? "" : `…${subject.slice(cut - room + 1, cut)}`;
    screen.text(screen.text(x, y, directory, MUTED), y, name);
    return meter;
  }

  /** Returns the column it starts at. */
  private warningCount(screen: Screen, y: number): number {
    const count = [...this.warnings.values()].reduce((sum, { count }) => sum + count, 0);
    return screen.right(screen.width - 3, y, count === 0 ? "" : `▲ ${count}`, GOLD);
  }

  /** How many commands of each lane were running, from the start of the build on. */
  private load(screen: Screen, x: number, y: number, width: number, mood: Mood): void {
    const height = 7;
    const buckets = this.timeline.length;
    // While it grows it is squeezed in steps, or every column would change in every frame.
    const perColumn = mood === "baking" ? 2 ** Math.ceil(Math.log2(Math.max(1, buckets / width))) : buckets / width;
    for (let dx = 0; dx < width; dx++) {
      const first = Math.floor(dx * perColumn);
      const slice = this.timeline.slice(first, Math.max(first + 1, Math.floor((dx + 1) * perColumn)));
      const span = Math.min(slice.length * BUCKET_MS, this.accounted - this.lit - first * BUCKET_MS);
      const busy = LANE_NAMES.map((_, i) => slice.reduce((sum, bucket) => sum + bucket[i]!, 0) / Math.max(1, span));
      // Not to scale, so that one crate or one link can be seen next to dozens of compiles.
      const tall = Math.round(height * clamp(busy.reduce((a, b) => a + b) / this.oven.jobs) ** 0.6);
      const shares = busy.map(commands => (commands >= 0.3 ? 1 : 0) as number);
      for (let given = shares.reduce((a, b) => a + b); given < tall; given++) {
        const owed = busy.map((commands, i) => commands / (shares[i]! + 0.5));
        shares[owed.indexOf(Math.max(...owed))]!++;
      }
      const stack = LANE_NAMES.flatMap((lane, i) => Array<Color>(shares[i]!).fill(LANES[lane].color));
      const shade = this.trueColor ? 0.45 / height : 0;
      const pixel = (up: number) =>
        stack[up] === undefined ? NONE : mix(stack[up], TRACK, shade * (stack.length - 1 - up));
      for (let up = 0; up < height; up += 2) screen.pixels(x + dx, y + (height - 1 - up) / 2, pixel(up), pixel(up - 1));
      if (stack.length === 0) screen.put(x + dx, y + (height - 1) / 2, "─", TRACK);
    }
  }

  private hearth(screen: Screen, x: number, y: number, mood: Mood, fraction: number): void {
    const pixels: Color[] = Array(HEARTH * HEARTH).fill(NONE);
    const set = (px: number, py: number, color: Color) => void (pixels[py * HEARTH + px] = color);

    if (mood === "baking" || mood === "burnt") {
      this.fire.forEach((heat, i) => {
        if (heat > 0.12) pixels[(HEARTH - FIRE_HEIGHT) * HEARTH + i] = along(FLAME, heat);
      });
    }
    if (mood !== "pulled") {
      const [thick, thin] = mood === "burnt" ? [0x78716c, 0x3f3a36] : [0xc4c4cc, TRACK];
      [6, 11, 15].forEach((from, wisp) => {
        for (let py = 0; py < 6; py++) {
          const phase = py + this.frames / 3 + wisp * 3.5;
          if (Math.sin(phase / 1.6) < (mood === "burnt" ? -0.7 : 0.8 - 0.7 * fraction)) continue;
          set(from + Math.round(Math.sin(phase / 1.1)), py, mix(thin, thick, py / 5));
        }
      });
    }

    // Of 256 colors, the nearest to what lies between dough and crust is pink.
    const baked = mood === "burnt" ? undefined : this.trueColor ? fraction : Math.round(fraction);
    const palette: Record<string, Color> = {
      K: baked === undefined ? 0x1c1917 : 0x2b1d14,
      W: baked === undefined ? 0x44372e : mix(0xf8f4ee, 0xfbe3bd, baked),
      S: baked === undefined ? 0x2e2520 : mix(0xdcd5ca, 0xdd9f58, baked),
      P: baked === undefined ? 0x6b3b3b : 0xfebbd0,
      E: 0x111111,
      H: WHITE,
      M: 0xb71422,
      T: 0xff6164,
    };
    const top = mood === "baking" && (this.frames >> 3) % 2 === 1 ? 3 : 4;
    const glow = mood === "baking" ? 0.2 + 0.4 * this.heat : 0;
    const lit = (c: string, py: number) => mix(palette[c]!, 0xfb923c, "WS".includes(c) ? (glow * (py - 12)) / 5 : 0);
    const stamp = (art: string[], px: number, py: number) =>
      art.forEach((row, dy) => [...row].forEach((c, dx) => c !== "." && set(px + dx, py + dy, lit(c, py + dy))));
    const face = FACES[mood === "baking" && this.frames % 45 > 42 ? "blinking" : mood];
    stamp(BUN, 1, top);
    stamp(face.eye, 6, top + 6);
    stamp(face.eye, mood === "baking" ? 14 : 13, top + 6);
    stamp(face.mouth, 9, top + 9);

    for (let py = 0; py < HEARTH; py += 2) {
      for (let px = 0; px < HEARTH; px++) {
        screen.pixels(x + px, y + py / 2, pixels[py * HEARTH + px]!, pixels[(py + 1) * HEARTH + px]!);
      }
    }
    if (mood === "ready") for (const [dx, dy, char, color] of SPARKLES) screen.put(x + dx, y + dy, char, color);
  }
}

interface Span {
  x: number;
  width: number;
}
