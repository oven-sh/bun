/**
 * @see https://nodejs.org/api/net.html#class-netsocketaddress
 */
import { bunRun, expectRssDeltaBelow, rss } from "harness";
import { SocketAddress, SocketAddressInitOptions } from "node:net";
import { totalmem } from "node:os";

let v4: SocketAddress;
let v6: SocketAddress;

beforeEach(() => {
  v4 = new SocketAddress({ family: "ipv4" });
  v6 = new SocketAddress({ family: "ipv6" });
});

describe("SocketAddress constructor", () => {
  it("is named SocketAddress", () => {
    expect(SocketAddress.name).toBe("SocketAddress");
  });

  it("is newable", () => {
    // @ts-expect-error -- types are wrong. default is kEmptyObject.
    expect(new SocketAddress()).toBeInstanceOf(SocketAddress);
  });

  // FIXME: setting `call: false` in codegen has no effect, but should make the
  // constructor non-callable.
  it.skip("is not callable", () => {
    // @ts-expect-error -- types are wrong.
    expect(() => SocketAddress()).toThrow(TypeError);
  });

  describe.each([
    // @ts-expect-error -- types are wrong.
    new SocketAddress(),
    new SocketAddress(undefined as any),
    new SocketAddress({}),
    new SocketAddress({ family: undefined }),
    new SocketAddress({ family: "ipv4" }),
  ])("new SocketAddress()", address => {
    it("creates an ipv4 address", () => {
      expect(address.family).toBe("ipv4");
    });

    it("address is 127.0.0.1", () => {
      expect(address.address).toBe("127.0.0.1");
    });

    it("port is 0", () => {
      expect(address.port).toBe(0);
    });

    it("flowlabel is 0", () => {
      expect(address.flowlabel).toBe(0);
    });
  }); // </new SocketAddress()>

  describe("new SocketAddress({ family: 'ipv6' })", () => {
    it("creates a new ipv6 any address", () => {
      expect(v6).toMatchObject({
        address: "::",
        port: 0,
        family: "ipv6",
        flowlabel: 0,
      });
    });
  }); // </new SocketAddress({ family: 'ipv6' })>

  it.each([
    [
      { family: "ipv4", address: "1.2.3.4", port: 1234, flowlabel: 9 },
      { address: "1.2.3.4", port: 1234, family: "ipv4", flowlabel: 0 },
    ],
    // family gets lowercased
    [{ family: "IPv4" }, { address: "127.0.0.1", family: "ipv4", port: 0 }],
    [{ family: "IPV6" }, { address: "::", family: "ipv6", port: 0 }],
  ] as [SocketAddressInitOptions, Partial<SocketAddress>][])(
    "new SocketAddress(%o) matches %o",
    (options, expected) => {
      const address = new SocketAddress(options);
      expect(address).toMatchObject(expected);
    },
  );

  // ===========================================================================
  // ============================ INVALID ARGUMENTS ============================
  // ===========================================================================

  it.each([Symbol.for("ipv4"), function ipv4() {}, { family: "ipv4" }, "ipv1", "ip"])(
    "given an invalid family, throws ERR_INVALID_ARG_VALUE",
    (family: any) => {
      expect(() => new SocketAddress({ family })).toThrowWithCode(Error, "ERR_INVALID_ARG_VALUE");
    },
  );

  it.each([
    { address: "nope" },
    { address: "::1", family: "ipv4" },
    { address: "127.0.0.1", family: "ipv6" },
  ] as SocketAddressInitOptions[])("given %j, throws ERR_INVALID_ADDRESS", options => {
    expect(() => new SocketAddress(options)).toThrowWithCode(Error, "ERR_INVALID_ADDRESS");
  });

  // ===========================================================================
  // ============================= LEAK DETECTION ==============================
  // ===========================================================================

  it("does not leak memory", () => {
    const growthFactor = 3.0; // allowed growth factor for memory usage
    const warmup = 1_000; // # of warmup iterations
    const iters = 100_000; // # of iterations
    const debug = false;

    // we want to hit both cached and uncached code paths
    const options = [
      undefined,
      { family: "ipv6" },
      { family: "ipv4", address: "1.2.3.4", port: 3000 },
      { family: "ipv6", address: "::3", port: 9 },
    ] as SocketAddressInitOptions[];

    // warmup
    var sa;
    for (let i = 0; i < warmup; i++) {
      sa = new SocketAddress(options[i % options.length]);
    }
    sa = undefined;
    Bun.gc(true);

    const before = rss();
    if (debug) console.log("before", before);

    // actual test
    for (let i = 0; i < iters; i++) {
      sa = new SocketAddress(options[i % 2]);
    }
    sa = undefined;
    Bun.gc(true);

    const after = rss();
    if (debug) console.log("after", after);

    expect(after).toBeLessThanOrEqual(before * growthFactor);
  });

  it("does not leak the address string on validation-error paths", async () => {
    // Each case reads options.address into a native string and then throws
    // from a later validator. The string is 512 KiB, so a leaked ref pins
    // about 50 MiB per case over 100 iterations.
    const code = /* js */ `
      const net = require("node:net");
      const big = Buffer.alloc(512 * 1024, "a").toString();
      const cases = {
        // Options::from_js: a later option validator throws after the address was read
        bad_family:      i => new net.SocketAddress({ address: big + i, family: "bad!" }),
        bad_port:        i => new net.SocketAddress({ address: big + i, port: NaN }),
        bad_flow_type:   i => new net.SocketAddress({ address: big + i, family: "ipv6", flowlabel: "x" }),
        bad_flow_range:  i => new net.SocketAddress({ address: big + i, family: "ipv6", flowlabel: -1 }),
        // init_js: pton rejects an invalid IP after the options were accepted
        pton_reject:     i => new net.SocketAddress({ address: big + i, family: "ipv4" }),
        // init_from_addr_family: AF::from_js throws after the address was read
        blocklist_bad_family: i => new net.BlockList().addAddress(big + i, "bad!"),
      };
      for (const fn of Object.values(cases))
        for (let i = 0; i < 20; i++) try { fn(i); } catch {}
      Bun.gc(true);
      const out = {};
      for (const [name, fn] of Object.entries(cases)) {
        const before = process.memoryUsage.rss();
        for (let i = 0; i < 100; i++) try { fn(i); } catch {}
        Bun.gc(true);
        out[name] = (process.memoryUsage.rss() - before) / 1024 / 1024;
      }
      console.log(JSON.stringify(out));
      console.log(JSON.stringify({ deltaMiB: Math.max(...Object.values(out)) }));
    `;

    // Unfixed: about 50 MiB on every path. Fixed: allocator slack only.
    await expectRssDeltaBelow(["--smol", "-e", code], { release: 20, debug: 30 });
  });
}); // </SocketAddress constructor>

describe("SocketAddress.isSocketAddress", () => {
  it("is a function that takes 1 argument", () => {
    expect(SocketAddress).toHaveProperty("isSocketAddress");
    expect((SocketAddress as any).isSocketAddress).toBeInstanceOf(Function);
    expect((SocketAddress as any).isSocketAddress).toHaveLength(1);
  });

  it("has the correct property descriptor", () => {
    const desc = Object.getOwnPropertyDescriptor(SocketAddress, "isSocketAddress");
    expect(desc).toEqual({
      value: expect.any(Function),
      writable: true,
      enumerable: false,
      configurable: true,
    });
  });

  it("returns true for a SocketAddress instance", () => {
    expect((SocketAddress as any).isSocketAddress(v4)).toBeTrue();
    expect((SocketAddress as any).isSocketAddress(v6)).toBeTrue();
  });

  it("returns false for POJOs that look like a SocketAddress", () => {
    const notASocketAddress = {
      address: "127.0.0.1",
      port: 0,
      family: "ipv4",
      flowlabel: 0,
    };
    expect((SocketAddress as any).isSocketAddress(notASocketAddress)).toBeFalse();
  });

  it("returns false for faked SocketAddresses", () => {
    const fake = Object.create(SocketAddress.prototype);
    for (const key of Object.keys(v4)) {
      fake[key] = v4[key];
    }
    expect(fake instanceof SocketAddress).toBeTrue();
    expect((SocketAddress as any).isSocketAddress(fake)).toBeFalse();
  });

  it("returns false for subclasses", () => {
    class NotASocketAddress extends SocketAddress {}
    // @ts-expect-error -- types are wrong.
    expect((SocketAddress as any).isSocketAddress(new NotASocketAddress())).toBeFalse();
  });
}); // </SocketAddress.isSocketAddress>

describe("SocketAddress.parse", () => {
  it("is a function that takes 1 argument", () => {
    expect(SocketAddress).toHaveProperty("parse");
    expect(SocketAddress.parse).toBeInstanceOf(Function);
    expect(SocketAddress.parse).toHaveLength(1);
  });

  it("has the correct property descriptor", () => {
    const desc = Object.getOwnPropertyDescriptor(SocketAddress, "parse");
    expect(desc).toEqual({
      value: expect.any(Function),
      writable: true,
      enumerable: false,
      configurable: true,
    });
  });

  it.each([
    ["1.2.3.4", { address: "1.2.3.4", port: 0, family: "ipv4" }],
    ["192.168.257:1", { address: "192.168.1.1", port: 1, family: "ipv4" }],
    ["256", { address: "0.0.1.0", port: 0, family: "ipv4" }],
    ["999999999:12", { address: "59.154.201.255", port: 12, family: "ipv4" }],
    ["0xffffffff", { address: "255.255.255.255", port: 0, family: "ipv4" }],
    ["0x.0x.0", { address: "0.0.0.0", port: 0, family: "ipv4" }],
    ["[1:0::]", { address: "1::", port: 0, family: "ipv6" }],
    ["[1::8]:123", { address: "1::8", port: 123, family: "ipv6" }],
  ])("(%s) == %o", (input, expected) => {
    const sa = SocketAddress.parse(input);
    expect(sa).toBeDefined();
    expect((sa as any).toJSON()).toMatchObject(expected);
  });

  it.each([
    ["1.2.3.4:81/", { address: "1.2.3.4", port: 81, family: "ipv4" }],
    ["[::1]:81/", { address: "::1", port: 81, family: "ipv6" }],
  ])("(%s as a 16-bit string) == %o", (input, expected) => {
    const sa = SocketAddress.parse(Buffer.from(input, "utf16le").toString("utf16le"));
    expect((sa as any)?.toJSON()).toMatchObject(expected);
  });

  it.each([
    "",
    "invalid",
    "x",
    "a:80",
    ".",
    "1.2.3.4.5.6",
    "0.0.0.9999",
    "1.2.3.4:-1",
    "1.2.3.4:null",
    "1.2.3.4:65536",
    "[1:0:::::::]", // line break
  ])("parse('%s') == undefined", invalidInput => {
    expect(SocketAddress.parse(invalidInput)).toBeUndefined();
  });

  // `repeat` allocates the 2 GiB once. Buffer.alloc().toString() allocates it twice.
  it.skipIf(totalmem() < 10 * 1024 ** 3)("returns undefined for a string of the maximum length", async () => {
    const script = `console.log(require("node:net").SocketAddress.parse("a".repeat(2 ** 31 - 1)))`;
    expect(await bunRun(["-e", script])).toSpawn("undefined");
  });
}); // </SocketAddress.parse>

describe("SocketAddress.prototype.address", () => {
  it("has the correct property descriptor", () => {
    const desc = Object.getOwnPropertyDescriptor(SocketAddress.prototype, "address");
    expect(desc).toEqual({
      get: expect.any(Function),
      set: undefined,
      enumerable: false,
      configurable: true,
    });
  });

  it("is read-only", () => {
    // @ts-expect-error -- types are wrong.
    const addr = new SocketAddress();
    // @ts-expect-error -- ofc it's read-only
    expect(() => (addr.address = "1.2.3.4")).toThrow();
  });
}); // </SocketAddress.prototype.address>

describe("SocketAddress.prototype.port", () => {
  it("has the correct property descriptor", () => {
    const desc = Object.getOwnPropertyDescriptor(SocketAddress.prototype, "port");
    expect(desc).toEqual({
      get: expect.any(Function),
      set: undefined,
      enumerable: false,
      configurable: true,
    });
  });
}); // </SocketAddress.prototype.port>

describe("SocketAddress.prototype.family", () => {
  it("has the correct property descriptor", () => {
    const desc = Object.getOwnPropertyDescriptor(SocketAddress.prototype, "family");
    expect(desc).toEqual({
      get: expect.any(Function),
      set: undefined,
      enumerable: false,
      configurable: true,
    });
  });
}); // </SocketAddress.prototype.family>

describe("SocketAddress.prototype.flowlabel", () => {
  it("has the correct property descriptor", () => {
    const desc = Object.getOwnPropertyDescriptor(SocketAddress.prototype, "flowlabel");
    expect(desc).toEqual({
      get: expect.any(Function),
      set: undefined,
      enumerable: false,
      configurable: true,
    });
  });
}); // </SocketAddress.prototype.flowlabel>

describe("SocketAddress.prototype.toJSON", () => {
  it("is a function that takes 0 arguments", () => {
    expect(SocketAddress.prototype).toHaveProperty("toJSON");
    expect((SocketAddress.prototype as any).toJSON).toBeInstanceOf(Function);
    expect((SocketAddress.prototype as any).toJSON).toHaveLength(0);
  });

  it("has the correct property descriptor", () => {
    const desc = Object.getOwnPropertyDescriptor(SocketAddress.prototype, "toJSON");
    expect(desc).toEqual({
      value: expect.any(Function),
      writable: true,
      enumerable: false,
      configurable: true,
    });
  });

  it("returns an object with address, port, family, and flowlabel", () => {
    expect((v4 as any).toJSON()).toEqual({
      address: "127.0.0.1",
      port: 0,
      family: "ipv4",
      flowlabel: 0,
    });
    expect((v6 as any).toJSON()).toEqual({
      address: "::",
      port: 0,
      family: "ipv6",
      flowlabel: 0,
    });
  });

  describe("When called on a default SocketAddress", () => {
    let address: Record<string, any>;

    beforeEach(() => {
      address = (v4 as any).toJSON();
    });

    it("SocketAddress.isSocketAddress() returns false", () => {
      expect((SocketAddress as any).isSocketAddress(address)).toBeFalse();
    });

    it("does not have SocketAddress as its prototype", () => {
      expect(Object.getPrototypeOf(address)).not.toBe(SocketAddress.prototype);
      expect(address instanceof SocketAddress).toBeFalse();
    });
  }); // </When called on a default SocketAddress>
}); // </SocketAddress.prototype.toJSON>

// Node's `validatePort` accepts numeric strings and coerces them via ToNumber,
// while rejecting non-integers and out-of-range values.
describe("SocketAddress port validation", () => {
  it.each([
    ["80", 80],
    ["  80  ", 80],
    ["0x10", 16],
    ["1e2", 100],
    [65535, 65535],
    [0, 0],
  ])("accepts %p as port %p", (port, expected) => {
    const sa = new SocketAddress({ address: "1.2.3.4", port: port as any });
    expect(sa.port).toBe(expected as number);
  });

  it("rejects non-integer, out-of-range, and non-numeric ports with ERR_SOCKET_BAD_PORT", () => {
    const bad = [
      -1,
      3.5,
      65536,
      Infinity,
      NaN,
      "abc",
      "",
      "   ",
      // Whitespace-only strings from the full ECMAScript set coerce to 0 but
      // Node's validatePort trims them away and rejects (matches trim()).
      "\u00a0", // NBSP
      "\u3000", // ideographic space
      "\ufeff", // BOM
      true,
      null,
      {},
      [],
    ];
    for (const port of bad) {
      expect(() => new SocketAddress({ address: "1.2.3.4", port: port as any })).toThrowWithCode(
        Error,
        "ERR_SOCKET_BAD_PORT",
      );
    }
  });
}); // </SocketAddress port validation>

describe("SocketAddress invalid address", () => {
  it.each(["999.1.1.1", "not-an-ip", "1.2.3.4.5"])("throws ERR_INVALID_ADDRESS for %p", address => {
    expect(() => new SocketAddress({ address })).toThrowWithCode(Error, "ERR_INVALID_ADDRESS");
  });
}); // </SocketAddress invalid address>

describe("SocketAddress.prototype", () => {
  it("does not expose the non-Node `addrfamily` accessor", () => {
    expect(Object.getOwnPropertyNames(SocketAddress.prototype)).not.toContain("addrfamily");
    expect("addrfamily" in new SocketAddress()).toBeFalse();
  });

  it("matches Node's own-property names", () => {
    expect(Object.getOwnPropertyNames(SocketAddress.prototype).sort()).toEqual([
      "address",
      "constructor",
      "family",
      "flowlabel",
      "port",
      "toJSON",
    ]);
  });
}); // </SocketAddress.prototype>

describe("structuredClone(SocketAddress)", () => {
  it.each([
    { family: "ipv4", address: "9.8.7.6", port: 5 },
    { family: "ipv6", address: "abcd::1", port: 443, flowlabel: 7 },
  ] as SocketAddressInitOptions[])("round-trips %o", options => {
    const original = new SocketAddress(options);
    const cloned = structuredClone(original);
    expect(SocketAddress.isSocketAddress(cloned)).toBeTrue();
    expect(cloned).not.toBe(original);
    expect(cloned.toJSON()).toEqual(original.toJSON());
  });
}); // </structuredClone(SocketAddress)>
