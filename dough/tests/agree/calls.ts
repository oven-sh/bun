import { Descriptor, Launch, Path, pipe, socketPair, sys } from "dough";

class Holder {
  private fd: Descriptor | null = null;

  keep(fd: Own<Descriptor>): void {
    const old = this.fd;
    this.fd = fd;
    old?.[Symbol.dispose]();
  }

  open(): void {
    if (this.fd !== null) return;
    const made = sys.newEvent(5, 0o4000);
    if (typeof made !== "number") this.fd = made;
  }

  count(): int {
    "use total";
    const fd = this.fd;
    const bytes = new Uint8Array(8);
    return fd === null ? -1 : sys.read(fd, bytes) === 8 ? bytes[0] : -2;
  }

  close(): void {
    const fd = this.fd;
    this.fd = null;
    if (fd !== null) fd[Symbol.dispose]();
  }
}

class Both implements Resource {
  constructor(
    readonly a: Descriptor,
    readonly b: Descriptor | null,
  ) {}

  [Symbol.dispose](this: Own<Both>): void {
    this.a[Symbol.dispose]();
    if (this.b !== null) this.b[Symbol.dispose]();
  }
}

function text(bytes: Uint8Array, count: int): string {
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes.subarray(0, count));
}

function adopted(number: i32): int {
  const fd = Descriptor.adopt(number);
  return typeof fd === "number" ? fd : fd.release();
}

function sockets(): void {
  const made = socketPair(1);
  if (typeof made === "number") return;
  const [x, y] = made;
  using both = new Both(x, y);
  const bytes = new Uint8Array(16);
  const encoder = new TextEncoder();
  console.log(sys.writeBoth(both.a, encoder.encode("ab"), encoder.encode("cde")), text(bytes, sys.receive(both.b!, bytes, 0)));
  console.log(sys.writeThree(both.a, encoder.encode(""), encoder.encode("cde"), encoder.encode("f")), text(bytes, sys.receive(both.b!, bytes, 0)));
  console.log(sys.receive(both.a, bytes, 0xffffffff), sys.setOption(both.a, 1, 9, 1), sys.getOption(both.a, 1, 9, bytes), bytes[0], sys.getNoDelay(both.a, 6, 1, bytes));
  console.log(sys.flagsOf(-1, 3), sys.describeSystemOf(-1, new BigInt64Array(15)));
  const poll = sys.newPoll(0o2000000);
  if (typeof poll === "number") return;
  using events = poll;
  const rows = new Uint32Array([4, 7, 9, 0, 0]);
  console.log(sys.changePoll(events, 1, both.a, rows), sys.changePoll(events, 1, both.b!, rows), sys.poll(events, rows.fill(0), 0), rows.join());
  console.log(Descriptor.isOwned(both.a.number), adopted(both.a.number), adopted(99999), adopted(0));
}

function child(path: string): string {
  const made = pipe(0);
  if (typeof made === "number") return "";
  const [from, to] = made;
  using output = from;
  let pid = 0;
  {
    using launch = new Launch();
    launch.share(-1);
    launch.give(to);
    pid = launch.start(path, ["sh", "-c", "echo $A $PWD; exit 3"], ["A=é"], "/usr", { isDetached: false, user: -1, group: -1 });
  }
  if (pid < 0) return "error " + pid;
  const opened = sys.openProcess(pid);
  if (typeof opened === "number") return "";
  using process = opened;
  const info = new Int32Array(32);
  sys.waitFor(3, process, info, 4, new BigInt64Array(18));
  const bytes = new Uint8Array(64);
  return text(bytes, sys.read(output, bytes)).trim() + " " + info[6] + " " + sys.read(output, bytes);
}

function missing(): int {
  const fd = sys.open(-100, Path.of("/nowhere")!, 0, 0);
  if (typeof fd === "number") return fd;
  return fd.release();
}

const holder = new Holder();
console.log(holder.count());
holder.open();
holder.open();
console.log(holder.count(), holder.count());
const other = sys.newEvent(7, 0);
if (typeof other !== "number") holder.keep(other);
console.log(holder.count());
holder.close();
holder.close();
sockets();
console.log(child("/bin/sh"), child("/nowhere"), missing(), Path.of("a\0") === null);
