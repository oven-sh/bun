// fail-syscall-windows-fixture.ts <status> <call,...> <pattern> <spared> <command...>
//
// Like fail-syscall-fixture.c, as a debugger with a breakpoint on each <call> of ntdll.
// <pattern> is a regular expression for the name of the object, or for the control code or the information in hex.
import { dlopen, ptr } from "bun:ffi";

const [status, calls, pattern, spared, ...command] = process.argv.slice(2);
const STATUS = { NO_MEMORY: 0xc0000017n, INSUFFICIENT_RESOURCES: 0xc000009an, COMMITMENT_LIMIT: 0xc000012dn };
const k32 = dlopen("kernel32.dll", {
  CloseHandle: { args: ["u64"] },
  ContinueDebugEvent: { args: ["u32", "u32", "u32"] },
  CreateProcessW: { args: ["ptr", "ptr", "ptr", "ptr", "i32", "u32", "ptr", "ptr", "ptr", "ptr"], returns: "i32" },
  DuplicateHandle: { args: ["u64", "u64", "i64", "ptr", "u32", "i32", "u32"], returns: "i32" },
  ExitProcess: { args: ["u32"] },
  FlushInstructionCache: { args: ["u64", "u64", "u64"] },
  GetFileType: { args: ["u64"], returns: "u32" },
  GetFinalPathNameByHandleW: { args: ["u64", "ptr", "u32", "u32"], returns: "u32" },
  GetModuleHandleA: { args: ["ptr"], returns: "u64" },
  GetProcAddress: { args: ["u64", "ptr"], returns: "u64" },
  GetStdHandle: { args: ["i32"], returns: "u64" },
  GetThreadContext: { args: ["u64", "ptr"], returns: "i32" },
  OpenThread: { args: ["u32", "i32", "u32"], returns: "u64" },
  ReadProcessMemory: { args: ["u64", "u64", "ptr", "u64", "ptr"], returns: "i32" },
  SetHandleInformation: { args: ["u64", "u32", "u32"] },
  SetThreadContext: { args: ["u64", "ptr"], returns: "i32" },
  VirtualAllocEx: { args: ["u64", "u64", "u64", "u32", "u32"], returns: "u64" },
  VirtualProtectEx: { args: ["u64", "u64", "u64", "u32", "ptr"], returns: "i32" },
  WaitForDebugEvent: { args: ["ptr", "u32"], returns: "i32" },
  WriteProcessMemory: { args: ["u64", "u64", "ptr", "u64", "ptr"], returns: "i32" },
}).symbols;
function check<T>(result: T) {
  if (!result) throw new Error("kernel32 refuses");
  return result;
}

const startup = Buffer.alloc(104);
startup.writeUInt32LE(104, 0);
startup.writeUInt32LE(0x100 /* STARTF_USESTDHANDLES */, 60);
for (const fd of [0, 1, 2]) {
  const handle = k32.GetStdHandle(-10 - fd);
  k32.SetHandleInformation(handle, 1 /* HANDLE_FLAG_INHERIT */, 1);
  startup.writeBigUInt64LE(handle, 80 + 8 * fd);
}
const started = Buffer.alloc(24);
const line = Buffer.from(command.map(arg => `"${arg}"`).join(" ") + "\0", "utf16le");
check(k32.CreateProcessW(null, line, null, null, 1, 2 /* DEBUG_ONLY_THIS_PROCESS */, null, null, startup, started));
const child = started.readBigUInt64LE();

function read(address: bigint, length: number) {
  const bytes = Buffer.alloc(length);
  if (length) check(k32.ReadProcessMemory(child, address, bytes, length, null));
  return bytes;
}
const PAGE_EXECUTE_READWRITE = 0x40;
function write(address: bigint, bytes: Buffer) {
  check(k32.VirtualProtectEx(child, address, bytes.length, PAGE_EXECUTE_READWRITE, Buffer.alloc(4)));
  check(k32.WriteProcessMemory(child, address, bytes, bytes.length, null));
  k32.FlushInstructionCache(child, address, bytes.length);
}

const unaligned = Buffer.alloc(1232 + 16);
const context = unaligned.subarray(-ptr(unaligned) & 15);
/** Instructions, and offsets in `CONTEXT`. */
const cpu = {
  x64: { trap: "cc", ret: "c3", flags: [0x100003, 0x30], result: 0x78, pc: 0xf8, args: [0x80, 0x88, 0xb8, 0xc0] },
  arm64: {
    trap: "00003ed4",
    ret: "c0035fd6",
    flags: [0x400003, 0],
    result: 8,
    pc: 0x108,
    args: [8, 16, 24, 32, 40, 48],
  },
}[process.arch]!;
function argument(index: number) {
  if (index < cpu.args.length) return context.readBigUInt64LE(cpu.args[index]);
  return read(context.readBigUInt64LE(0x98 /* Rsp */) + 8n * BigInt(1 + index), 8).readBigUInt64LE();
}

function nameInAttributes(index: number) {
  const address = read(argument(index) + 16n, 8).readBigUInt64LE();
  if (!address) return "";
  const name = read(address, 16);
  return read(name.readBigUInt64LE(8), name.readUInt16LE()).toString("utf16le");
}
function nameOfHandle(index = 0) {
  const out = Buffer.alloc(8192);
  if (!k32.DuplicateHandle(child, argument(index), -1, out, 0, 0, 2 /* DUPLICATE_SAME_ACCESS */)) return "";
  const handle = out.readBigUInt64LE();
  const length = k32.GetFileType(handle) === 1 ? k32.GetFinalPathNameByHandleW(handle, out, 4096, 0) : 0;
  k32.CloseHandle(handle);
  return out.toString("utf16le", 0, 2 * length);
}
const names = {
  NtAssignProcessToJobObject: () => "",
  NtCreateFile: () => nameInAttributes(2),
  NtCreateIoCompletion: () => "",
  NtCreateUserProcess: () => "",
  NtDeviceIoControlFile: () => (argument(5) & 0xffffffffn).toString(16),
  NtDuplicateObject: () => nameOfHandle(1),
  NtOpenFile: () => nameInAttributes(2),
  NtQueryAttributesFile: () => nameInAttributes(0),
  NtQueryObject: nameOfHandle,
  NtReadFile: nameOfHandle,
  NtSetInformationFile: () => nameOfHandle() || read(argument(2), Number(argument(3) & 0xffffffffn)).toString("hex"),
  NtWriteFile: nameOfHandle,
};

let ret = 0n;
const breakpoints = new Map<bigint, { call: string; copy: bigint }>();
/** ntdll is at the same address in all processes, and the code for a system call runs at any address. */
function setBreakpoints() {
  ret = check(k32.VirtualAllocEx(child, 0, 4096, 0x3000 /* MEM_RESERVE | MEM_COMMIT */, PAGE_EXECUTE_READWRITE));
  write(ret, Buffer.from(cpu.ret, "hex"));
  for (const call of calls.split(",")) {
    const address = check(k32.GetProcAddress(k32.GetModuleHandleA(Buffer.from("ntdll\0")), Buffer.from(call + "\0")));
    const copy = ret + 32n * BigInt(1 + breakpoints.size);
    write(copy, read(address, 32));
    write(address, Buffer.from(cpu.trap, "hex"));
    breakpoints.set(address, { call, copy });
  }
}

const event = Buffer.alloc(176);
for (let seen = 0; ;) {
  check(k32.WaitForDebugEvent(event, 0xffffffff));
  const [kind, processId, threadId, code] = [0, 4, 8, 16].map(offset => event.readUInt32LE(offset));
  const isException = kind === 1;
  const hit = isException && breakpoints.get(event.readBigUInt64LE(32));
  // The loader has one of its own, for when it is done.
  if (isException && !ret && code === 0x80000003) setBreakpoints();
  if (hit) {
    const thread = check(k32.OpenThread(0x18 /* THREAD_GET_CONTEXT | THREAD_SET_CONTEXT */, 0, threadId));
    context.writeUInt32LE(...cpu.flags);
    check(k32.GetThreadContext(thread, context));
    const fails = new RegExp(pattern).test(names[hit.call]()) && seen++ < Math.abs(+spared) === +spared < 0;
    if (fails) context.writeBigUInt64LE(STATUS[status], cpu.result);
    context.writeBigUInt64LE(fails ? ret : hit.copy, cpu.pc);
    check(k32.SetThreadContext(thread, context));
    k32.CloseHandle(thread);
  }
  const DBG_CONTINUE = 0x10002;
  const DBG_EXCEPTION_NOT_HANDLED = 0x80010001;
  k32.ContinueDebugEvent(processId, threadId, isException && !hit ? DBG_EXCEPTION_NOT_HANDLED : DBG_CONTINUE);
  if (kind === 5 /* EXIT_PROCESS_DEBUG_EVENT */) k32.ExitProcess(code);
}
