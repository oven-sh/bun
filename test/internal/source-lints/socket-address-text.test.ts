import { file } from "bun";
import { describe, expect, test } from "bun:test";
import { realpathSync } from "fs";
import path from "path";
import { globAllSources } from "../../../scripts/glob-sources.ts";

// Two rules turn the address of a socket into text for JS, and nothing in the types tells them apart.
// - What `node:*` reads from a socket goes through `SocketAddress::node_dto` / `assign_node_dto`, or through
//   `bun_sys::net::ZonedIpText` itself: Node's `AddressToJS`, with the zone of a link-local address (`fe80::1%eth0`).
// - What `Bun.*` prints goes through `IpText`, `format_ip`, `create_dto` and the like: no zone.
// `fetch/FetchTrace.rs`, `websocket/diagnostics.rs` and `websocket/for_ws.rs` print for `node:diagnostics_channel` and
// the `ws` module with no zone: the accessors of a socket that they read give them no scope id.
//
// This is a ratchet: `socket-address-text.inventory.json` counts the exits of each kind per file. A printer that is
// new, gone or moved to the other rule fails the test until its count is changed there, so the rule is chosen and not
// copied from the nearest call. Regenerate with
// `bun test/internal/source-lints/socket-address-text.test.ts --update` (run as a script).

const root = path.resolve(import.meta.dir, "..", "..", "..");
const INVENTORY = import.meta.dir + "/socket-address-text.inventory.json";
const SCOPED = ["src/runtime/", "src/sql_jsc/", "src/http_jsc/", "src/jsc/"];

const PATTERNS: [name: string, re: RegExp][] = [
  ["no zone: IpText::new", /\bIpText::new\(/],
  ["no zone: format_ip", /\bformat_ip\(/],
  ["no zone: Display of .ip()", /\.ip\(\)\s*\.to_string\(\)|"\{\}[^"]*",\s*[\w.]*\.ip\(\)/],
  ["no zone: ip_address_to_js", /\bip_address_to_js\(/],
  ["no zone: create_dto / into_dto / create_sock_addr", /\bcreate_dto\(|\.into_dto\(|\bcreate_sock_addr\(/],
  ["Node's rule: node_dto / assign_node_dto / ZonedIpText", /\bnode_dto\(|\bassign_node_dto\(|\bZonedIpText::\w+\(/],
];

const tracked: Set<string> | null = (() => {
  const r = Bun.spawnSync({
    cmd: ["git", "-C", root, "ls-tree", "-r", "--name-only", "-z", "HEAD"],
    stdout: "pipe",
    stderr: "ignore",
  });
  if (!r.success) return null;
  return new Set(r.stdout.toString().split("\0").filter(Boolean));
})();

type Inventory = Record<string, Record<string, number>>;
const found: Inventory = {};
const sites: string[] = [];
let scanned = 0;

for (const abs of globAllSources().rust.filter(p => p.endsWith(".rs"))) {
  const source = path.relative(root, abs).replaceAll(path.sep, "/");
  if (path.relative(root, realpathSync(abs)).replaceAll(path.sep, "/") !== source) continue;
  if (!SCOPED.some(p => source.startsWith(p))) continue;
  if (tracked !== null && !tracked.has(source)) continue;
  scanned++;
  const lines = (await file(abs).text()).split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // A comment, or the definition of one of the functions.
    if (/^\s*(\/\/|(pub(\([a-z]+\))?\s+)?fn\s)/.test(line)) continue;
    for (const [name, re] of PATTERNS) {
      if (re.test(line)) {
        (((found[source] ??= {})[name] ??= 0), found[source][name]++);
        sites.push(`${source}:${i + 1}: ${name}: ${line.trim()}`);
      }
    }
  }
}

if (process.argv.includes("--update")) {
  const sorted: Inventory = {};
  for (const f of Object.keys(found).sort()) {
    sorted[f] = {};
    for (const n of Object.keys(found[f]).sort()) sorted[f][n] = found[f][n];
  }
  await Bun.write(INVENTORY, JSON.stringify(sorted, null, 2) + "\n");
  console.log(`Wrote ${Object.keys(sorted).length} files to ${path.basename(INVENTORY)}`);
  process.exit(0);
}

const inventory: Inventory = await file(INVENTORY)
  .json()
  .catch(() => ({}));

describe("the text of a socket address (ratchet)", () => {
  test("scans a non-empty set of tracked Rust sources", () => {
    expect(scanned).toBeGreaterThan(0);
  });

  test("every printer of an address is in the inventory, under its rule", () => {
    const changed: string[] = [];
    const names = (f: string) => new Set([...Object.keys(found[f] ?? {}), ...Object.keys(inventory[f] ?? {})]);
    for (const f of new Set([...Object.keys(found), ...Object.keys(inventory)])) {
      for (const name of names(f)) {
        const [count, listed] = [found[f]?.[name] ?? 0, inventory[f]?.[name] ?? 0];
        if (count === listed) continue;
        changed.push(`${f}: "${name}" ${listed} → ${count}`);
        for (const s of sites) if (s.startsWith(f + ":") && s.includes(name)) changed.push("    " + s);
      }
    }
    expect(
      changed,
      "an address that node:* reads from a socket is printed by SocketAddress::node_dto (a link-local address has its zone), " +
        "and one that Bun.* prints by IpText (no zone): choose, then change the count in socket-address-text.inventory.json",
    ).toEqual([]);
  });
});
