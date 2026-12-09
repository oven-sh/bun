"use dough";
"use on demand";
// RFC 6724, section 6: which address to try first
import { load32, sys } from "dough";
import { Address, Family, Watched } from "../net/address.ts";
import { Configured, configuredNow } from "../net/interfaces.ts";
import { linesOf } from "./settings.ts";

/** As IPv6 writes it */
function wide(address: Address): Uint8Array {
  if (address.family === Family.V6) return address.bytes.slice(8, 24);
  const all = new Uint8Array(16);
  all[10] = all[11] = 255;
  all.set(address.bytes.subarray(4, 8), 12);
  return all;
}

function bitsInCommon(a: Uint8Array, b: Uint8Array): int {
  for (let i = 0; i < 16; i++) if (a[i] !== b[i]) return 8 * i + Math.clz32(a[i] ^ b[i]) - 24;
  return 128;
}

class Row {
  constructor(
    readonly prefix: Uint8Array,
    readonly bits: int,
    readonly value: int,
  ) {}
}

class Table {
  private readonly rows: Row[] = [];

  constructor(
    private readonly otherwise: int,
    given: Gc<string[]>[],
    usual: string,
  ) {
    for (const words of given) this.add(words[1], words[2]);
    if (this.rows.length === 0) for (const row of usual.split("|")) this.add(row.split(" ")[0], row.split(" ")[1]);
  }

  private add(range: string, value: string): void {
    const parts = (range + "/").split("/"), address = Address.parse(parts[0], 0), bits = Number(parts[1]), n = Number(value);
    if (address !== null && parts[1] !== "" && bits >= 0 && bits <= 128 && n >= 0) this.rows.push(new Row(wide(address), bits | 0, n | 0));
  }

  /** The longest prefix counts. */
  of(ip: Uint8Array): int {
    let best: Row | null = null;
    for (const row of this.rows) if ((best === null || row.bits > best.bits) && bitsInCommon(row.prefix, ip) >= row.bits) best = row;
    return best?.value ?? this.otherwise;
  }
}

const GLOBAL = 14;
const SCOPES = "::ffff:169.254.0.0/112 2|::ffff:127.0.0.0/104 2";

class Policy {
  constructor(
    readonly labels: Table,
    readonly precedences: Table,
    private readonly scopes: Table,
  ) {}

  scopeOf(ip: Uint8Array, isFour: boolean): int {
    if (isFour) return this.scopes.of(ip);
    if (ip[0] === 255) return ip[1] & 15;
    if (ip[0] === 254 && ip[1] >= 128) return ip[1] < 192 ? 2 : 5;
    return ip.every((byte, i) => byte === (i === 15 ? 1 : 0)) ? 2 : GLOBAL;
  }
}

function policyOfStandard(): Policy {
  return new Policy(
    new Table(1, [], "::1/128 0|::/128 1|::ffff:0:0/96 4|2002::/16 2|2001::/32 5|fc00::/7 13|::/96 3|fec0::/10 11|3ffe::/16 12"),
    new Table(40, [], "::1/128 50|::/128 40|::ffff:0:0/96 35|2002::/16 30|2001::/32 5|fc00::/7 3|::/96 1|fec0::/10 1|3ffe::/16 1"),
    new Table(GLOBAL, [], SCOPES),
  );
}

/** gai.conf(5) */
function policyOfSystem(): Policy {
  const lines = linesOf("/etc/gai.conf").filter(words => words.length > 2);
  return new Policy(
    new Table(1, lines.filter(words => words[0] === "label"), "::1/128 0|2002::/16 2|::/96 3|::ffff:0:0/96 4|fec0::/10 5|fc00::/7 6|2001::/32 7"),
    new Table(40, lines.filter(words => words[0] === "precedence"), "::1/128 50|2002::/16 30|::/96 20|::ffff:0:0/96 10"),
    new Table(GLOBAL, lines.filter(words => words[0] === "scopev4"), SCOPES),
  );
}

/** Null if there is no way there */
function sourceFor(address: Address): Address | null {
  const opened = sys.socket(address.family === Family.V6 ? 10 : 2, 0o4002);
  if (typeof opened === "number") return null;
  using probe = opened;
  return sys.connect(probe, address.bytes) === 0 ? Address.local(probe) : null;
}

class Candidate {
  readonly isFour: boolean;
  /** What speaks for it, the weightiest first */
  readonly merits: int[];
  /** How close it is to where it is reached from */
  readonly nearness: int;

  constructor(
    readonly at: int,
    address: Address,
    policy: Policy,
    networks: Configured | null,
    isOwn: boolean,
  ) {
    const source = sourceFor(address), to = wide(address), from = source === null ? null : wide(source), isFour = address.family === Family.V4;
    const scope = policy.scopeOf(to, isFour), label = policy.labels.of(to), common = from === null ? 0 : bitsInCommon(to, from);
    const hasScope = from !== null && scope === policy.scopeOf(from, isFour);
    const hasLabel = from !== null ? label === policy.labels.of(from) : isOwn && label === 1;
    const network = from === null ? undefined : networks?.prefixes.get(load32(from, 12));
    this.isFour = isFour;
    this.merits = [from !== null ? 1 : 0, hasScope ? 1 : 0, hasLabel ? 1 : 0, policy.precedences.of(to), 0 - scope];
    this.nearness = !isFour || (network !== undefined && common >= 96 + network) ? common : 0;
  }

  comparedTo(other: Candidate): int {
    for (let i = 0; i < this.merits.length; i++) if (this.merits[i] !== other.merits[i]) return other.merits[i] - this.merits[i];
    return this.isFour === other.isFour ? other.nearness - this.nearness : 0;
  }
}

let standard: Policy | null = null;
let ofSystem: Policy | null = null;
let preferences: Watched | null = null;
const last = { key: "", order: [] as int[], until: 0 as number };

/** Where in `all` the best is, and so on. `isOwn` is for Bun's resolver, otherwise it is as the C library has it. */
export function orderOf(all: Address[], isOwn: boolean): int[] {
  if (all.length < 2) return all.map((address, i) => i);
  const key = all.map(address => address.ip).join(isOwn ? " " : ","), now = performance.now();
  if (key === last.key && now < last.until) return last.order.slice();
  if (!isOwn && (preferences ??= new Watched("/etc/gai.conf")).hasChanged()) ofSystem = null;
  const policy = isOwn ? (standard ??= policyOfStandard()) : (ofSystem ??= policyOfSystem());
  const configured = !isOwn && all.filter(address => address.family === Family.V4).length > 1 ? configuredNow() : null;
  const candidates = all.map((address, i) => new Candidate(i, address, policy, configured?.hasSix === true ? configured : null, isOwn));
  candidates.sort((a, b) => a.comparedTo(b));
  [last.key, last.order, last.until] = [key, candidates.map(each => each.at), now + 1000];
  return last.order.slice();
}
