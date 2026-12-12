// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/navigator.js
const kEnumerableProperty = { __proto__: null, enumerable: true } as PropertyDescriptor;

interface NativeNavigator {
  hardwareConcurrency: number;
  language: string;
  locks: object;
}

const kInitialize = Symbol("kInitialize");

function getNavigatorPlatform(arch: string, platform: string) {
  switch (platform) {
    case "darwin":
      return "MacIntel";
    case "win32":
      return "Win32";
    case "aix":
      return "AIX";
    case "linux":
      return `Linux ${arch === "ia32" ? "i686" : arch === "x64" ? "x86_64" : arch}`;
    case "freebsd":
      return `FreeBSD ${arch === "ia32" ? "i386" : arch === "x64" ? "amd64" : arch}`;
    case "openbsd":
      return `OpenBSD ${arch === "ia32" ? "i386" : arch === "x64" ? "amd64" : arch}`;
    case "sunos":
      return `SunOS ${arch === "ia32" ? "i86pc" : arch}`;
  }
  return `${platform[0].toUpperCase()}${platform.slice(1)} ${arch}`;
}

class Navigator {
  #native: NativeNavigator;
  #languages: readonly string[] | undefined;
  #platform = getNavigatorPlatform(process.arch, process.platform);
  #userAgent: string | undefined;

  constructor() {
    if (arguments[0] !== kInitialize) throw $ERR_ILLEGAL_CONSTRUCTOR();
    this.#native = arguments[1];
  }

  get hardwareConcurrency() {
    return this.#native.hardwareConcurrency;
  }

  get locks() {
    return this.#native.locks;
  }

  get language() {
    return this.#native.language;
  }

  get languages() {
    return (this.#languages ??= Object.freeze([this.#native.language]));
  }

  get userAgent() {
    return (this.#userAgent ??= `Node.js/${process.versions.node.split(".")[0]}`);
  }

  get platform() {
    return this.#platform;
  }
}

Object.defineProperties(Navigator.prototype, {
  hardwareConcurrency: kEnumerableProperty,
  language: kEnumerableProperty,
  languages: kEnumerableProperty,
  userAgent: kEnumerableProperty,
  platform: kEnumerableProperty,
  locks: kEnumerableProperty,
});

export default {
  getNavigatorPlatform,
  Navigator,
  createNavigator: (native: NativeNavigator) => new (Navigator as any)(kInitialize, native),
};
