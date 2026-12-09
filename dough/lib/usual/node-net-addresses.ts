import { $textAsked } from "./asked.ts";
import { $CodedError, $CodedRangeError, $CodedTypeError, $described, $isOutOfRange } from "./coded.ts";
import { isIPv4, isIPv6 } from "./node-net.ts";
import { URL } from "./url.ts";

/** Eight groups of 16 bits. An address of the shorter kind is also one of the longer. */
type Groups = number[];

function ofFour(text: string): Groups {
  const [a, b, c, d] = text.split(".").map(it => Number(it));
  return [a * 256 + b, c * 256 + d];
}

function ofHalf(half: string): Groups {
  return half === "" ? [] : half.split(":").flatMap(it => (it.includes(".") ? ofFour(it) : [parseInt(it, 16)]));
}

function groupsOf(text: string, family: string): Groups | null {
  if (family === "ipv4") return isIPv4(text) ? [0, 0, 0, 0, 0, 0xffff, ...ofFour(text)] : null;
  if (!isIPv6(text)) return null;
  const halves = text.split("%")[0].split("::"), left = ofHalf(halves[0]), right = ofHalf(halves.at(1) ?? "");
  while (left.length + right.length < 8) left.push(0);
  return [...left, ...right];
}

function textOf(all: Groups, family: string): string {
  const four = [all[6] >> 8, all[6] & 255, all[7] >> 8, all[7] & 255].join("."), isShort = all.slice(0, 5).every(it => it === 0);
  if (family === "ipv4") return four;
  if (isShort && all[5] === 0xffff) return "::ffff:" + four;
  if (isShort && all[5] === 0 && all[6] > 0) return "::" + four;
  let from = -1, most = 1;
  for (let i = 0, run = 0; i < 8; i++) {
    run = all[i] === 0 ? run + 1 : 0;
    if (run > most) (most = run), (from = i + 1 - run);
  }
  const spelled = (part: Groups): string => part.map(it => it.toString(16)).join(":");
  return from < 0 ? spelled(all) : spelled(all.slice(0, from)) + "::" + spelled(all.slice(from + most));
}

function compared(a: Groups, b: Groups): number {
  for (let i = 0; i < 8; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

function familyOf(family: string, name: string): string {
  const lower = asciiLower(family);
  if (lower === "ipv4" || lower === "ipv6") return lower;
  throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The " + (name.includes(".") ? "property" : "argument") + ' "' + name + "\" is invalid. Expected 'ipv4' or 'ipv6', received " + $described(family));
}

function mustBeWhole(name: string, n: number, most: number): void {
  if (!Number.isInteger(n)) $isOutOfRange(name, "an integer", n);
  if (n < 0 || n > most) $isOutOfRange(name, ">= 0 && <= " + $str(most), n);
}

function option(options, name) {
  return options !== undefined && name in options ? options[name] : undefined;
}

export class SocketAddress {
  readonly $groups: Groups;
  readonly #address: string;
  readonly #family: string;
  readonly #port: number;
  readonly #flowlabel: number;

  constructor(options?) {
    const family = familyOf(option(options, "family") ?? "ipv4", "options.family"), address: string = option(options, "address") ?? (family === "ipv4" ? "127.0.0.1" : "::");
    const port: number = option(options, "port") ?? 0, flowlabel: number = option(options, "flowlabel") ?? 0;
    if (!(Number.isInteger(port) && port >= 0 && port < 65536)) throw new $CodedRangeError("ERR_SOCKET_BAD_PORT", 'The "options.port" argument must be a valid IP port number. Got ' + $described(port) + ".");
    mustBeWhole("options.flowlabel", flowlabel, 4294967295);
    const groups = groupsOf(address, family);
    if (groups === null) throw new $CodedError("ERR_INVALID_ADDRESS", "Invalid socket address");
    this.$groups = groups;
    this.#address = address.split("%")[0];
    this.#family = family;
    this.#port = port;
    this.#flowlabel = family === "ipv4" ? 0 : flowlabel;
  }

  private $hasMore(): void {}

  static isSocketAddress(x: unknown): boolean {
    return x instanceof SocketAddress;
  }

  static parse($input: string): SocketAddress | undefined {
    if (!URL.canParse("http://" + $input)) return undefined;
    const { hostname, port } = new URL("http://" + $input);
    if (hostname.startsWith("[")) return new SocketAddress({ address: hostname.slice(1, -1), family: "ipv6", port: Number(port) });
    return isIPv4(hostname) ? new SocketAddress({ address: hostname, port: Number(port) }) : undefined;
  }

  get address(): string {
    return this.#address;
  }

  get family(): string {
    return this.#family;
  }

  get port(): number {
    return this.#port;
  }

  get flowlabel(): number {
    return this.#flowlabel;
  }

  toJSON(): $Placed<{ address: string; family: string; port: number; flowlabel: number }> {
    return { address: this.#address, family: this.#family, port: this.#port, flowlabel: this.#flowlabel };
  }

  $shown(): string {
    return textOf(this.$groups, this.#family);
  }

  $kindOfIp(): string {
    return this.#family === "ipv4" ? "IPv4 " : "IPv6 ";
  }
}

type Given = string | SocketAddress;

function addressOf(x: Given, family: string): SocketAddress {
  return typeof x === "string" ? new SocketAddress({ address: x, family: familyOf(family, "family") }) : x;
}

class Rule {
  constructor(
    readonly from: Groups,
    readonly to: Groups,
    readonly text: string,
  ) {}
}

/** With the bits after the first `kept` all clear or all set */
function filled(all: Groups, kept: number, isSet: boolean): Groups {
  return all.map((it, i) => {
    const free = 0xffff >> Math.min(Math.max(kept - i * 16, 0), 16);
    return isSet ? it | free : it & ~free;
  });
}

export class BlockList {
  readonly #rules: Rule[] = [];

  private $hasMore(): void {}

  static isBlockList(x: unknown): boolean {
    return x instanceof BlockList;
  }

  addAddress(address: Given, family: string = "ipv4"): void {
    const it = addressOf(address, family);
    this.#rules.unshift(new Rule(it.$groups.slice(), it.$groups.slice(), "Address: " + it.$kindOfIp() + it.$shown()));
  }

  addRange(start: Given, end: Given, family: string = "ipv4"): void {
    const first = addressOf(start, family), last = addressOf(end, family);
    if (compared(first.$groups, last.$groups) > 0) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", 'The "start" argument must come before end. Received ' + $described(start));
    this.#rules.unshift(new Rule(first.$groups.slice(), last.$groups.slice(), "Range: " + first.$kindOfIp() + first.$shown() + "-" + last.$shown()));
  }

  addSubnet(network: Given, prefix: number, family: string = "ipv4"): void {
    const it = addressOf(network, family), bits = it.family === "ipv4" ? 32 : 128, kept = 128 - bits + prefix;
    mustBeWhole("prefix", prefix, bits);
    this.#rules.unshift(new Rule(filled(it.$groups, kept, false), filled(it.$groups, kept, true), "Subnet: " + it.$kindOfIp() + it.$shown() + "/" + $str(prefix)));
  }

  check(address: Given, family: string = "ipv4"): boolean {
    const lower = asciiLower(family);
    if (typeof address === "string" && ((lower !== "ipv4" && lower !== "ipv6") || groupsOf(address, lower) === null)) return false;
    const at = addressOf(address, family);
    return this.#rules.some(rule => compared(rule.from, at.$groups) <= 0 && compared(at.$groups, rule.to) <= 0);
  }

  get rules(): $Shared<string[]> {
    return this.#rules.map(rule => rule.text);
  }
}
