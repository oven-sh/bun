import { $CodedTypeError, $isOutOfRange, $mustBe } from "./coded.ts";

type Env = $Record<string | undefined>;
type Done = (e: null) => void;

const RICH = " mosh rxvt-unicode-24bit terminator xterm-kitty ", PLAIN = " eterm cons25 console cygwin dtterm gnome hurd jfbterm konsole kterm mlterm putty st ";
const BUILDERS = ["APPVEYOR", "BUILDKITE", "CIRCLECI", "DRONE", "GITEA_ACTIONS", "GITHUB_ACTIONS", "GITLAB_CI", "TRAVIS"];

function send(stream, text: string, done): boolean {
  if (done !== undefined && $kindOf(done) !== $Kind.Function) $mustBe("callback", "of type function", done);
  if (stream != null && text !== "") return done === undefined ? stream.write(text) : stream.write(text, (e?: unknown): void => void $calledWith(done, e, (i: int) => undefined, 1));
  if (typeof done === "function") process.nextTick(done, null);
  return true;
}

export function clearLine(stream, direction: number, done?): boolean {
  return send(stream, direction < 0 ? "\x1b[1K" : direction > 0 ? "\x1b[0K" : "\x1b[2K", done);
}

export function clearScreenDown(stream, done?): boolean {
  return send(stream, "\x1b[0J", done);
}

export function cursorTo(stream, x: number, y?, done?): boolean {
  if (x !== x || y !== y) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The argument '" + (x !== x ? "x" : "y") + "' is invalid. Received NaN");
  if (typeof y === "function") return send(stream, `\x1b[${x + 1}G`, y);
  return send(stream, typeof y === "number" ? `\x1b[${y + 1};${x + 1}H` : `\x1b[${x + 1}G`, done);
}

export function moveCursor(stream, dx: number, dy: number, done?): boolean {
  return send(stream, (dx < 0 ? `\x1b[${-dx}D` : dx > 0 ? `\x1b[${dx}C` : "") + (dy < 0 ? `\x1b[${-dy}A` : dy > 0 ? `\x1b[${dy}B` : ""), done);
}

function isDigits(text: string | undefined): boolean {
  return !!text && [...text].every(c => c >= "0" && c <= "9");
}

function hasColorsSince(version: string): boolean {
  const parts = version.split("."), major = parts[0], minor = parts.at(1);
  return parts.length > 1 && isDigits(major) && (major.length > 1 || (major === "9" && parts.length > 2 && isDigits(minor) && Number(minor) > 0));
}

function isConsole(term: string): boolean {
  let at = 3;
  while (isDigits(term.at(at))) at++;
  return term.startsWith("con") && term.at(at) === "x" && isDigits(term.at(at + 1));
}

function getColorDepth(env: Env = process.env): number {
  const forced = env.FORCE_COLOR, term = env.TERM, program = env.TERM_PROGRAM, said = env.COLORTERM;
  if (forced !== undefined) return forced === "" || forced === "1" || forced === "true" ? 4 : forced === "2" ? 8 : forced === "3" ? 24 : 1;
  if (env.NODE_DISABLE_COLORS || env.NO_COLOR || term === "dumb") return 1;
  if (env.TMUX) return 24;
  if ("TF_BUILD" in env && "AGENT_NAME" in env) return 4;
  const builder = BUILDERS.find(name => name in env);
  if ("CI" in env) return builder === undefined ? (env.CI_NAME === "codeship" ? 8 : 1) : ["CIRCLECI", "GITEA_ACTIONS", "GITHUB_ACTIONS"].includes(builder) ? 24 : 8;
  if ("TEAMCITY_VERSION" in env) return hasColorsSince(String(env.TEAMCITY_VERSION)) ? 4 : 1;
  if (program === "iTerm.app") return ["", "0.", "1.", "2."].includes((env.TERM_PROGRAM_VERSION ?? "").slice(0, 2)) ? 8 : 24;
  if (program === "Apple_Terminal") return 8;
  if (program === "HyperTerm" || program === "MacTerm" || program === "ghostty" || program === "WezTerm") return 24;
  if (said === "truecolor" || said === "24bit" || term?.includes("truecolor")) return 24;
  if (term?.startsWith("xterm-256")) return 8;
  const low = String(term).toLowerCase();
  if (RICH.includes(` ${low} `)) return 24;
  return said || PLAIN.includes(` ${low} `) || isConsole(low) || ["ansi", "color", "linux", "direct"].some(it => low.includes(it)) || ["rxvt", "screen", "xterm", "vt100", "vt220"].some(it => low.startsWith(it)) ? 4 : 1;
}

function hasColors(count: number | Env = 16, env: Env = process.env): boolean {
  if (typeof count !== "number") return getColorDepth(count) >= 4;
  if (!Number.isInteger(count)) $isOutOfRange("count", "an integer", count);
  if (count < 2 || count > Number.MAX_SAFE_INTEGER) $isOutOfRange("count", ">= 2 && <= 9007199254740991", count);
  return count <= 2 ** getColorDepth(env);
}

function streamOf(fd: i32) {
  check(fd === 1 || fd === 2);
  return fd === 1 ? process.stdout : process.stderr;
}

function ifTerminal<F>(fd: i32, f: Own<F>): F | undefined {
  return $sizeOfTerminal(fd) >= 0 ? f : undefined;
}

export function $clearLineOf(fd: i32) {
  return ifTerminal(fd, (direction: number, done?: Own<Done>): boolean => clearLine(streamOf(fd), direction, done));
}

export function $clearScreenDownOf(fd: i32) {
  return ifTerminal(fd, (done?: Own<Done>): boolean => clearScreenDown(streamOf(fd), done));
}

export function $cursorToOf(fd: i32) {
  return ifTerminal(fd, (x: number, y?: Own<number | Done>, done?: Own<Done>): boolean => (typeof y === "function" ? cursorTo(streamOf(fd), x, undefined, y) : cursorTo(streamOf(fd), x, y, done)));
}

export function $moveCursorOf(fd: i32) {
  return ifTerminal(fd, (dx: number, dy: number, done?: Own<Done>): boolean => moveCursor(streamOf(fd), dx, dy, done));
}

export function $getWindowSizeOf(fd: i32) {
  return ifTerminal(fd, (): [number, number] => [$sizeOfTerminal(fd) & 65535, $sizeOfTerminal(fd) >>> 16]);
}

export function $getColorDepthOf(fd: i32) {
  return ifTerminal(fd, (env?: Env): number => getColorDepth(env));
}

export function $hasColorsOf(fd: i32) {
  return ifTerminal(fd, (count?: number | Env, env?: Env): boolean => hasColors(count, env));
}
