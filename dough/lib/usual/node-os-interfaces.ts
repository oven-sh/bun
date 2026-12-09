import { Buffer } from "./bytes.ts";
import { listedByKernel } from "./routing.ts";
import { URL } from "./url.ts";

export type NetworkInterfaceInfo = $Shared<{ address: string; cidr: string; netmask: string; family: string; mac: string; internal: boolean; scopeid?: number }>;
type Table = $Shared<$Record<$Shared<NetworkInterfaceInfo[]>>>;

const LINKS = 18, ADDRESSES = 22, UP_AND_RUNNING = 0x41, LOOPBACK = 8;

function attribute(body: Buffer, from: int, kind: int): Buffer | undefined {
  for (let at: number = from; at + 4 <= body.length; at += (body.readUInt16LE(at) + 3) & ~3) if (body.readUInt16LE(at + 2) === kind) return body.subarray(at + 4, at + body.readUInt16LE(at));
  return undefined;
}

function textOf(bytes: Buffer): string {
  return bytes.length === 4 ? bytes.join(".") : new URL("http://[" + [0, 2, 4, 6, 8, 10, 12, 14].map(at => bytes.readUInt16BE(at).toString(16)).join(":") + "]").hostname.slice(1, -1);
}

function nameIn(bytes: Buffer | undefined): string {
  return bytes?.toString().$$replaceAll("\0", "") ?? "";
}

export function networkInterfaces(): Table {
  const all: Table = new $Record<$Shared<NetworkInterfaceInfo[]>>(), links = listedByKernel(LINKS);
  for (const body of listedByKernel(ADDRESSES)) {
    const index = body.readUInt32LE(4), link = links.find(it => it.readUInt32LE(4) === index)!, bytes = attribute(body, 8, 2) ?? attribute(body, 8, 1), flags = link.readUInt32LE(8), bits = body.readUInt8(1);
    if ((flags & UP_AND_RUNNING) !== UP_AND_RUNNING || bytes === undefined || (bytes.length !== 4 && bytes.length !== 16)) continue;
    const hardware = attribute(link, 16, 1), mac = [0, 1, 2, 3, 4, 5].map(i => ((hardware?.length ?? 0) >= 6 ? hardware!.toString("hex", i, i + 1) : "00")).join(":"), mask = Buffer.alloc(bytes.length);
    for (let i = 0; i < mask.length; i++) mask.writeUInt8((0xff00 >> Math.min(Math.max(bits - 8 * i, 0), 8)) & 255, i);
    const address = textOf(bytes), cidr = address + "/" + bits, netmask = textOf(mask), internal = (flags & LOOPBACK) !== 0, name = nameIn(attribute(body, 8, 3)) || nameIn(attribute(link, 16, 3));
    const list: $Shared<NetworkInterfaceInfo[]> = all.$own(name) ?? [], scopeid = (bytes.readUInt16BE(0) & 0xffc0) === 0xfe80 ? index : 0;
    const it: NetworkInterfaceInfo = bytes.length === 4 ? { address, cidr, netmask, family: "IPv4", mac, internal } : { address, cidr, netmask, family: "IPv6", mac, internal, scopeid };
    list.push(it);
    all.$set(name, list);
  }
  return all;
}
