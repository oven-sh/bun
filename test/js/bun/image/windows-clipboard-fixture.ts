// For each case on stdin: fills the clipboard, calls Bun.Image.fromClipboard(), then pastes as another app would.
import { dlopen, toArrayBuffer } from "bun:ffi";

const user32 = dlopen("user32.dll", {
  CreateWindowStationW: { args: ["ptr", "u32", "u32", "ptr"], returns: "u64" },
  SetProcessWindowStation: { args: ["u64"], returns: "i32" },
  OpenClipboard: { args: ["ptr"], returns: "i32" },
  CloseClipboard: { returns: "i32" },
  EmptyClipboard: { returns: "i32" },
  SetClipboardData: { args: ["u32", "u64"], returns: "u64" },
  GetClipboardData: { args: ["u32"], returns: "u64" },
}).symbols;
const kernel32 = dlopen("kernel32.dll", {
  GlobalAlloc: { args: ["u32", "u64"], returns: "u64" },
  GlobalLock: { args: ["u64"], returns: "ptr" },
  GlobalUnlock: { args: ["u64"], returns: "i32" },
  GlobalSize: { args: ["u64"], returns: "u64" },
}).symbols;
const gdi32 = dlopen("gdi32.dll", {
  CreateBitmap: { args: ["i32", "i32", "u32", "u32", "ptr"], returns: "u64" },
  GetBitmapBits: { args: ["u64", "i32", "ptr"], returns: "i32" },
}).symbols;

const CF_BITMAP = 2;
const CF_DIB = 8;
const GMEM_MOVEABLE = 2;
const WINSTA_ALL_ACCESS = 0x37f;
const WIDTH = 5;
const HEIGHT = 2;

function check<T>(name: string, result: T): NonNullable<T> {
  if (!result) throw new Error(`${name} failed`);
  return result;
}

function withClipboard<T>(fn: () => T): T {
  check("OpenClipboard", user32.OpenClipboard(null));
  try {
    return fn();
  } finally {
    user32.CloseClipboard();
  }
}

function withGlobal<T>(handle: bigint, fn: (bytes: Buffer) => T): T {
  const address = check("GlobalLock", kernel32.GlobalLock(handle));
  try {
    return fn(Buffer.from(toArrayBuffer(address, 0, Number(kernel32.GlobalSize(handle)))));
  } finally {
    kernel32.GlobalUnlock(handle);
  }
}

function toHandle(format: number, bytes: Buffer) {
  if (format === CF_BITMAP) return check("CreateBitmap", gdi32.CreateBitmap(WIDTH, HEIGHT, 1, 32, bytes));
  const handle = check("GlobalAlloc", kernel32.GlobalAlloc(GMEM_MOVEABLE, bytes.length));
  withGlobal(handle, memory => memory.set(bytes));
  return handle;
}

function paste() {
  const dib = check("GetClipboardData(CF_DIB)", user32.GetClipboardData(CF_DIB));
  const bitmap = Buffer.alloc(WIDTH * HEIGHT * 4);
  check("GetBitmapBits", gdi32.GetBitmapBits(user32.GetClipboardData(CF_BITMAP), bitmap.length, bitmap));
  return { dibAfterHeader: withGlobal(dib, bytes => bytes.toString("hex", 40)), bitmap: bitmap.toString("hex") };
}

// Each window station has its own clipboard, so the user's is left alone. Only administrators may name one.
const station =
  user32.CreateWindowStationW(Buffer.from(`bun-test-${process.pid}\0`, "utf16le"), 0, WINSTA_ALL_ACCESS, null) ||
  user32.CreateWindowStationW(null, 0, WINSTA_ALL_ACCESS, null);
check("SetProcessWindowStation", user32.SetProcessWindowStation(check("CreateWindowStationW", station)));

const results: Record<string, unknown> = {};
for (const [name, { put, alreadyRead, thenPaste }] of Object.entries<any>(await Bun.stdin.json())) {
  withClipboard(() => {
    check("EmptyClipboard", user32.EmptyClipboard());
    for (const [format, bytes] of put) {
      check(`SetClipboardData for "${name}"`, user32.SetClipboardData(format, toHandle(format, Buffer.from(bytes))));
    }
  });
  if (alreadyRead) withClipboard(() => check("GetClipboardData", user32.GetClipboardData(alreadyRead)));
  const read = await Bun.Image.fromClipboard()
    ?.png()
    .toBase64()
    .then(
      png => ({ png }),
      error => ({ error: error.code }),
    );
  results[name] = { ...read, pasted: thenPaste && withClipboard(paste) };
}
console.log(JSON.stringify(results));
