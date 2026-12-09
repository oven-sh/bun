import { isatty } from "../node-tty.ts";
import { $CodedTypeError, $mustBe } from "./coded.ts";
import { $inspected } from "./inspecting.ts";

const CODES =
  " reset 0 0 bold 1 22 dim 2 22 faint 2 22 italic 3 23 underline 4 24 blink 5 25 inverse 7 27 swapcolors 7 27 swapColors 7 27 hidden 8 28 conceal 8 28 strikethrough 9 29" +
  " strikeThrough 9 29 crossedout 9 29 crossedOut 9 29 doubleunderline 21 24 doubleUnderline 21 24 framed 51 54 overlined 53 55 gray 90 39 grey 90 39 blackBright 90 39" +
  " bgGray 100 49 bgGrey 100 49 bgBlackBright 100 49 ";
const COLORS = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];

function isNoFormat(format): never {
  const behind = COLORS.map(it => "bg" + $single(it.charCodeAt(0) - 32) + it.slice(1)), bright = (all: string[]): string[] => all.slice(1).map(it => it + "Bright");
  const all = [..."reset bold dim italic underline blink inverse hidden strikethrough doubleunderline".split(" "), ...COLORS, ...behind, "framed", "overlined", "gray", ...bright(COLORS), "bgGray", ...bright(behind)];
  all.push(..."grey blackBright bgGrey bgBlackBright faint crossedout strikeThrough crossedOut conceal swapColors swapcolors doubleUnderline".split(" "));
  throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The argument 'format' must be one of: '" + all.join("', '") + "'. Received " + $inspected(format));
}

function showsColors(stream): boolean {
  if ($isDynamic(stream) && !(typeof stream?.write === "function" || typeof stream?.read === "function")) $mustBe("stream", "an instance of ReadableStream, WritableStream, or Stream", stream);
  return ($variable("FORCE_COLOR") !== undefined || stream.isTTY === true) && hasColors(stream.isTTY === true ? stream.fd : 1);
}

/** What turns it on, and what off */
function codesOf(format: string): [string, string] {
  const at = CODES.indexOf(" " + format + " ");
  if (at >= 0) return [CODES.slice(at + format.length + 2).split(" ")[0], CODES.slice(at + format.length + 2).split(" ")[1]];
  const isBehind = format.startsWith("bg"), isBright = format.endsWith("Bright"), name = format.slice(isBehind ? 2 : 0, isBright ? -6 : format.length);
  const nth = COLORS.findIndex(it => (isBehind ? $single(it.charCodeAt(0) - 32) + it.slice(1) : it) === name);
  if (nth < 0) isNoFormat(format);
  return [$str((isBright ? 90 : 30) + (isBehind ? 10 : 0) + nth), isBehind ? "49" : "39"];
}

const TERMINALS = " eterm cons25 console cygwin dtterm gnome hurd jfbterm konsole kterm mlterm mosh putty st terminator ";
const SERVERS = ["APPVEYOR", "BUILDKITE", "CIRCLECI", "DRONE", "GITEA_ACTIONS", "GITHUB_ACTIONS", "GITLAB_CI", "TRAVIS"];

function hasColors(fd: i32): boolean {
  const forced = $variable("FORCE_COLOR"), term = $variable("TERM") ?? "", lower = asciiLower(term) ?? "";
  if (forced !== undefined) return ["", "1", "true", "2", "3"].includes(forced);
  if (!isatty(fd) || $variable("NODE_DISABLE_COLORS") || $variable("NO_COLOR") || term === "dumb") return false;
  if ($variable("TMUX") || ($variable("TF_BUILD") !== undefined && $variable("AGENT_NAME") !== undefined)) return true;
  if ($variable("CI") !== undefined) return SERVERS.some(name => $variable(name) !== undefined) || $variable("CI_NAME") === "codeship";
  check($variable("TEAMCITY_VERSION") === undefined && !(lower.startsWith("con") && lower.includes("x")));
  if ($variable("COLORTERM") || ["iTerm.app", "HyperTerm", "MacTerm", "Apple_Terminal"].includes($variable("TERM_PROGRAM") ?? "")) return true;
  return TERMINALS.includes(" " + lower + " ") || ["ansi", "color", "linux", "direct"].some(it => lower.includes(it)) || ["rxvt", "screen", "xterm", "vt100", "vt220"].some(it => lower.startsWith(it));
}

export function styleText<F, T>(format: F, text: T, options?): string {
  if (typeof text !== "string") $mustBe("text", "of type string", text);
  const isChecked = !(options !== undefined && "validateStream" in options && options.validateStream === false);
  const isPlain = isChecked && !(options !== undefined && "stream" in options && options.stream !== undefined ? showsColors(options.stream) : hasColors(1));
  const all = (typeof format === "string" ? [format] : [...format]).filter(it => it !== "none").map(it => (typeof it === "string" ? codesOf(it) : isNoFormat(it)));
  if (isPlain) return text;
  let before = "", after = "", inside: string = text;
  for (const [on, off] of all) {
    const end = "\x1b[" + off + "m", parts = inside.split(end), again = (off === "22" ? end : "") + "\x1b[" + on + "m";
    inside = parts.reduce((done, part, i) => done + (i + 1 === parts.length && part === "" ? end : again) + part);
    before += "\x1b[" + on + "m";
    after = end + after;
  }
  return before + inside + after;
}

const PART = "[-a-zA-Z\\d\\/#&.:=?%@~_]";
const SEQUENCE = "[\\x1b\\x9b][[\\]()#;?]*(?:(?:(?:;" + PART + "+)*|[a-zA-Z\\d]+(?:;" + PART + "*)*)?(?:\\x07|\\x1b\\\\|\\x9c)|(?:\\d{1,4}(?:;\\d{0,4})*)?[\\dA-PR-TZcf-nq-uy=><~])";

export function stripVTControlCharacters<T>(text: T): string {
  if (typeof text !== "string") $mustBe("str", "of type string", text);
  return new $GlobalRegExp(SEQUENCE, "g").$replace(text, "");
}
