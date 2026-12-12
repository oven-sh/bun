import {
  arrayBufferViewHasBuffer,
  putBoringSSLErrorForTesting,
  takeBoringSSLErrorQueueForTesting,
} from "bun:internal-for-testing";
import { serialize } from "bun:jsc";
import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe, expectRssDeltaBelow, isASAN, isDebug, isLinux, isWindows, tempDir } from "harness";

import assert from "node:assert";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { totalmem } from "node:os";
import { join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import tls from "node:tls";
import util from "node:util";
import vm from "node:vm";

it("crypto.randomBytes should return a Buffer", () => {
  expect(crypto.randomBytes(1) instanceof Buffer).toBe(true);
  expect(Buffer.isBuffer(crypto.randomBytes(1))).toBe(true);
});

it("crypto.randomInt should return a number", () => {
  const result = crypto.randomInt(0, 10);
  expect(typeof result).toBe("number");
  expect(result).toBeGreaterThanOrEqual(0);
  expect(result).toBeLessThanOrEqual(10);
});

it("crypto.randomInt with no arguments", () => {
  expect(() => crypto.randomInt()).toThrow(TypeError);
});

it("crypto.randomInt with one argument", () => {
  const result = crypto.randomInt(100);
  expect(typeof result).toBe("number");
  expect(result).toBeGreaterThanOrEqual(0);
  expect(result).toBeLessThanOrEqual(100);
});

it("crypto.randomInt with a callback", async () => {
  const result = await util.promisify(crypto.randomInt)(0, 10);
  expect(typeof result).toBe("number");
  expect(result).toBeGreaterThanOrEqual(0);
  expect(result).toBeLessThanOrEqual(10);
});

// https://github.com/oven-sh/bun/issues/1839
describe("createHash", () => {
  const nodeValues = {
    "RSA-MD5": {
      "value": "b10a8db164e0754105b7a99be72e3fe5",
      "input": "Hello World",
    },
    "RSA-RIPEMD160": {
      "value": "a830d7beb04eb7549ce990fb7dc962e499a27230",
      "input": "Hello World",
    },
    "RSA-SHA1": {
      "value": "0a4d55a8d778e5022fab701977c5d840bbc486d0",
      "input": "Hello World",
    },
    "RSA-SHA1-2": {
      "value": "0a4d55a8d778e5022fab701977c5d840bbc486d0",
      "input": "Hello World",
    },
    "RSA-SHA224": {
      "value": "c4890faffdb0105d991a461e668e276685401b02eab1ef4372795047",
      "input": "Hello World",
    },
    "RSA-SHA256": {
      "value": "a591a6d40bf420404a011733cfb7b190d62c65bf0bcda32b57b277d9ad9f146e",
      "input": "Hello World",
    },
    "RSA-SHA3-224": {
      "value": "8e800079a0b311788bf29353f400eff969b650a3597c91efd9aa5b38",
      "input": "Hello World",
    },
    "RSA-SHA3-256": {
      "value": "e167f68d6563d75bb25f3aa49c29ef612d41352dc00606de7cbd630bb2665f51",
      "input": "Hello World",
    },
    "RSA-SHA3-384": {
      "value": "a78ec2851e991638ce505d4a44efa606dd4056d3ab274ec6fdbac00cde16478263ef7213bad5a7db7044f58d637afdeb",
      "input": "Hello World",
    },
    "RSA-SHA3-512": {
      "value":
        "3d58a719c6866b0214f96b0a67b37e51a91e233ce0be126a08f35fdf4c043c6126f40139bfbc338d44eb2a03de9f7bb8eff0ac260b3629811e389a5fbee8a894",
      "input": "Hello World",
    },
    "RSA-SHA384": {
      "value": "99514329186b2f6ae4a1329e7ee6c610a729636335174ac6b740f9028396fcc803d0e93863a7c3d90f86beee782f4f3f",
      "input": "Hello World",
    },
    "RSA-SHA512": {
      "value":
        "2c74fd17edafd80e8447b0d46741ee243b7eb74dd2149a0ab1b9246fb30382f27e853d8585719e0e67cbda0daa8f51671064615d645ae27acb15bfb1447f459b",
      "input": "Hello World",
    },
    "RSA-SHA512/224": {
      "value": "feca41095c80a571ae782f96bcef9ab81bdf0182509a6844f32c4c17",
      "input": "Hello World",
    },
    "RSA-SHA512/256": {
      "value": "ff20018851481c25bfc2e5d0c1e1fa57dac2a237a1a96192f99a10da47aa5442",
      "input": "Hello World",
    },
    "RSA-SM3": {
      "value": "77015816143ee627f4fa410b6dad2bdb9fcbdf1e061a452a686b8711a484c5d7",
      "input": "Hello World",
    },
    "blake2b512": {
      "value":
        "4386a08a265111c9896f56456e2cb61a64239115c4784cf438e36cc851221972da3fb0115f73cd02486254001f878ab1fd126aac69844ef1c1ca152379d0a9bd",
      "input": "Hello World",
    },
    "blake2s256": {
      "value": "7706af019148849e516f95ba630307a2018bb7bf03803eca5ed7ed2c3c013513",
      "input": "Hello World",
    },
    "id-rsassa-pkcs1-v1_5-with-sha3-224": {
      "value": "8e800079a0b311788bf29353f400eff969b650a3597c91efd9aa5b38",
      "input": "Hello World",
    },
    "id-rsassa-pkcs1-v1_5-with-sha3-256": {
      "value": "e167f68d6563d75bb25f3aa49c29ef612d41352dc00606de7cbd630bb2665f51",
      "input": "Hello World",
    },
    "id-rsassa-pkcs1-v1_5-with-sha3-384": {
      "value": "a78ec2851e991638ce505d4a44efa606dd4056d3ab274ec6fdbac00cde16478263ef7213bad5a7db7044f58d637afdeb",
      "input": "Hello World",
    },
    "id-rsassa-pkcs1-v1_5-with-sha3-512": {
      "value":
        "3d58a719c6866b0214f96b0a67b37e51a91e233ce0be126a08f35fdf4c043c6126f40139bfbc338d44eb2a03de9f7bb8eff0ac260b3629811e389a5fbee8a894",
      "input": "Hello World",
    },
    "md5": {
      "value": "b10a8db164e0754105b7a99be72e3fe5",
      "input": "Hello World",
    },
    "md5-sha1": {
      "value": "b10a8db164e0754105b7a99be72e3fe50a4d55a8d778e5022fab701977c5d840bbc486d0",
      "input": "Hello World",
    },
    "md5WithRSAEncryption": {
      "value": "b10a8db164e0754105b7a99be72e3fe5",
      "input": "Hello World",
    },
    "ripemd": {
      "value": "a830d7beb04eb7549ce990fb7dc962e499a27230",
      "input": "Hello World",
    },
    "ripemd160": {
      "value": "a830d7beb04eb7549ce990fb7dc962e499a27230",
      "input": "Hello World",
    },
    "ripemd160WithRSA": {
      "value": "a830d7beb04eb7549ce990fb7dc962e499a27230",
      "input": "Hello World",
    },
    "rmd160": {
      "value": "a830d7beb04eb7549ce990fb7dc962e499a27230",
      "input": "Hello World",
    },
    "sha1": {
      "value": "0a4d55a8d778e5022fab701977c5d840bbc486d0",
      "input": "Hello World",
    },
    "sha1WithRSAEncryption": {
      "value": "0a4d55a8d778e5022fab701977c5d840bbc486d0",
      "input": "Hello World",
    },
    "sha224": {
      "value": "c4890faffdb0105d991a461e668e276685401b02eab1ef4372795047",
      "input": "Hello World",
    },
    "sha224WithRSAEncryption": {
      "value": "c4890faffdb0105d991a461e668e276685401b02eab1ef4372795047",
      "input": "Hello World",
    },
    "sha256": {
      "value": "a591a6d40bf420404a011733cfb7b190d62c65bf0bcda32b57b277d9ad9f146e",
      "input": "Hello World",
    },
    "sha256WithRSAEncryption": {
      "value": "a591a6d40bf420404a011733cfb7b190d62c65bf0bcda32b57b277d9ad9f146e",
      "input": "Hello World",
    },
    "sha3-224": {
      "value": "8e800079a0b311788bf29353f400eff969b650a3597c91efd9aa5b38",
      "input": "Hello World",
    },
    "sha3-256": {
      "value": "e167f68d6563d75bb25f3aa49c29ef612d41352dc00606de7cbd630bb2665f51",
      "input": "Hello World",
    },
    "sha3-384": {
      "value": "a78ec2851e991638ce505d4a44efa606dd4056d3ab274ec6fdbac00cde16478263ef7213bad5a7db7044f58d637afdeb",
      "input": "Hello World",
    },
    "sha3-512": {
      "value":
        "3d58a719c6866b0214f96b0a67b37e51a91e233ce0be126a08f35fdf4c043c6126f40139bfbc338d44eb2a03de9f7bb8eff0ac260b3629811e389a5fbee8a894",
      "input": "Hello World",
    },
    "sha384": {
      "value": "99514329186b2f6ae4a1329e7ee6c610a729636335174ac6b740f9028396fcc803d0e93863a7c3d90f86beee782f4f3f",
      "input": "Hello World",
    },
    "sha384WithRSAEncryption": {
      "value": "99514329186b2f6ae4a1329e7ee6c610a729636335174ac6b740f9028396fcc803d0e93863a7c3d90f86beee782f4f3f",
      "input": "Hello World",
    },
    "sha512": {
      "value":
        "2c74fd17edafd80e8447b0d46741ee243b7eb74dd2149a0ab1b9246fb30382f27e853d8585719e0e67cbda0daa8f51671064615d645ae27acb15bfb1447f459b",
      "input": "Hello World",
    },
    "sha512-224": {
      "value": "feca41095c80a571ae782f96bcef9ab81bdf0182509a6844f32c4c17",
      "input": "Hello World",
    },
    "sha512-224WithRSAEncryption": {
      "value": "feca41095c80a571ae782f96bcef9ab81bdf0182509a6844f32c4c17",
      "input": "Hello World",
    },
    "sha512-256": {
      "value": "ff20018851481c25bfc2e5d0c1e1fa57dac2a237a1a96192f99a10da47aa5442",
      "input": "Hello World",
    },
    "sha512-256WithRSAEncryption": {
      "value": "ff20018851481c25bfc2e5d0c1e1fa57dac2a237a1a96192f99a10da47aa5442",
      "input": "Hello World",
    },
    "sha512WithRSAEncryption": {
      "value":
        "2c74fd17edafd80e8447b0d46741ee243b7eb74dd2149a0ab1b9246fb30382f27e853d8585719e0e67cbda0daa8f51671064615d645ae27acb15bfb1447f459b",
      "input": "Hello World",
    },
    "shake128": {
      "value": "1227c5f882f9c57bf2e3e48d2c87eb20",
      "input": "Hello World",
    },
    "shake256": {
      "value": "840d1ce81a4327840b54cb1d419907fd1f62359bad33656e058653d2e4172a43",
      "input": "Hello World",
    },
    "sm3": {
      "value": "77015816143ee627f4fa410b6dad2bdb9fcbdf1e061a452a686b8711a484c5d7",
      "input": "Hello World",
    },
    "sm3WithRSAEncryption": {
      "value": "77015816143ee627f4fa410b6dad2bdb9fcbdf1e061a452a686b8711a484c5d7",
      "input": "Hello World",
    },
    "ssl3-md5": {
      "value": "b10a8db164e0754105b7a99be72e3fe5",
      "input": "Hello World",
    },
    "ssl3-sha1": {
      "value": "0a4d55a8d778e5022fab701977c5d840bbc486d0",
      "input": "Hello World",
    },
  };

  const unsupported = ["rsa-sm3", "sm3", "sm3withrsaencryption"];

  for (const name_ in nodeValues) {
    const name = name_.toLowerCase();
    const is_unsupported = unsupported.includes(name);
    const v = nodeValues[name] || nodeValues[name_];

    it(`${name} - "Hello World"`, () => {
      if (is_unsupported) {
        expect(() => {
          const hash = crypto.createHash(name);
          hash.update("Hello World");
          expect(hash.digest("hex")).toBe(v.value);
        }).toThrow(Error(`Digest method not supported`));
      } else {
        const hash = crypto.createHash(name);
        hash.update("Hello World");

        // testing copy to be sure boringssl workarounds for blake2b256/512,
        // ripemd160, sha3-<n>, and shake128/256 are working.
        const copy = hash.copy();
        expect(hash.digest("hex")).toBe(v.value);
        expect(copy.digest("hex")).toBe(v.value);

        expect(() => {
          hash.copy();
        }).toThrow(Error(`Digest already called`));
        expect(() => {
          copy.copy();
        }).toThrow(Error(`Digest already called`));
      }
    });

    it(`${name} - "Hello World" -> binary`, () => {
      if (is_unsupported) {
        expect(() => {
          const hash = crypto.createHash(name);
          hash.update("Hello World");
          expect(hash.digest()).toEqual(Buffer.from(v.value, "hex"));
        }).toThrow(Error(`Digest method not supported`));
      } else {
        const hash = crypto.createHash(name);
        hash.update("Hello World");
        expect(hash.digest()).toEqual(Buffer.from(v.value, "hex"));
      }
    });
  }

  // https://github.com/oven-sh/bun/issues/18019
  describe.each([
    ["shake128", "7f9c2ba4e88f827d616045507605853e"],
    ["shake-128", "7f9c2ba4e88f827d616045507605853e"],
    ["SHAKE128", "7f9c2ba4e88f827d616045507605853e"],
    ["SHAKE-128", "7f9c2ba4e88f827d616045507605853e"],
    ["Shake-128", "7f9c2ba4e88f827d616045507605853e"],
    ["shake256", "46b9dd2b0ba88d13233b3feb743eeb243fcd52ea62b81b82b50c27646ed5762f"],
    ["shake-256", "46b9dd2b0ba88d13233b3feb743eeb243fcd52ea62b81b82b50c27646ed5762f"],
    ["SHAKE256", "46b9dd2b0ba88d13233b3feb743eeb243fcd52ea62b81b82b50c27646ed5762f"],
    ["SHAKE-256", "46b9dd2b0ba88d13233b3feb743eeb243fcd52ea62b81b82b50c27646ed5762f"],
    ["Shake-256", "46b9dd2b0ba88d13233b3feb743eeb243fcd52ea62b81b82b50c27646ed5762f"],
    ["blake2s256", "69217a3079908094e11121d042354a7c1f55b6482ca1a51e1b250dfd1ed0eef9"],
    ["BLAKE2s256", "69217a3079908094e11121d042354a7c1f55b6482ca1a51e1b250dfd1ed0eef9"],
  ])("accepts alias %s", (alias, expected) => {
    it("via createHash", () => {
      expect(crypto.createHash(alias).update("").digest("hex")).toBe(expected);
    });
    it("via crypto.hash", () => {
      expect(crypto.hash(alias, "", "hex")).toBe(expected);
    });
    it("via Bun.CryptoHasher", () => {
      expect(new Bun.CryptoHasher(alias).update("").digest("hex")).toBe(expected);
    });
  });

  it("Bun.CryptoHasher HMAC accepts mixed-case algorithm", () => {
    const expected = new Bun.CryptoHasher("sha256", "key").update("data").digest("hex");
    expect(new Bun.CryptoHasher("SHA-256", "key").update("data").digest("hex")).toBe(expected);
    expect(new Bun.CryptoHasher("SHA256", "key").update("data").digest("hex")).toBe(expected);
  });

  it("update & digest", () => {
    const hash = crypto.createHash("sha256");
    hash.update("some data to hash");
    expect(hash.digest("hex")).toBe("6a2da20943931e9834fc12cfe5bb47bbd9ae43489a30726962b576f4e3993e50");
  });

  it("returns Buffer", () => {
    const hash = crypto.createHash("sha256");
    hash.update("some data to hash");
    expect(Buffer.isBuffer(hash.digest())).toBeTrue();
  });

  const otherEncodings = {
    ucs2: [
      11626, 2466, 37699, 38942, 64564, 53010, 48101, 47943, 44761, 18499, 12442, 26994, 46434, 62582, 39395, 20542,
    ],
    latin1: [
      106, 45, 162, 9, 67, 147, 30, 152, 52, 252, 18, 207, 229, 187, 71, 187, 217, 174, 67, 72, 154, 48, 114, 105, 98,
      181, 118, 244, 227, 153, 62, 80,
    ],
    binary: [
      106, 45, 162, 9, 67, 147, 30, 152, 52, 252, 18, 207, 229, 187, 71, 187, 217, 174, 67, 72, 154, 48, 114, 105, 98,
      181, 118, 244, 227, 153, 62, 80,
    ],
    base64: [
      97, 105, 50, 105, 67, 85, 79, 84, 72, 112, 103, 48, 47, 66, 76, 80, 53, 98, 116, 72, 117, 57, 109, 117, 81, 48,
      105, 97, 77, 72, 74, 112, 89, 114, 86, 50, 57, 79, 79, 90, 80, 108, 65, 61,
    ],
    base64url: [
      97, 105, 50, 105, 67, 85, 79, 84, 72, 112, 103, 48, 95, 66, 76, 80, 53, 98, 116, 72, 117, 57, 109, 117, 81, 48,
      105, 97, 77, 72, 74, 112, 89, 114, 86, 50, 57, 79, 79, 90, 80, 108, 65,
    ],
    hex: [
      54, 97, 50, 100, 97, 50, 48, 57, 52, 51, 57, 51, 49, 101, 57, 56, 51, 52, 102, 99, 49, 50, 99, 102, 101, 53, 98,
      98, 52, 55, 98, 98, 100, 57, 97, 101, 52, 51, 52, 56, 57, 97, 51, 48, 55, 50, 54, 57, 54, 50, 98, 53, 55, 54, 102,
      52, 101, 51, 57, 57, 51, 101, 53, 48,
    ],
    ascii: [
      106, 45, 34, 9, 67, 19, 30, 24, 52, 124, 18, 79, 101, 59, 71, 59, 89, 46, 67, 72, 26, 48, 114, 105, 98, 53, 118,
      116, 99, 25, 62, 80,
    ],
    utf8: [
      106, 45, 65533, 9, 67, 65533, 30, 65533, 52, 65533, 18, 65533, 65533, 71, 65533, 1646, 67, 72, 65533, 48, 114,
      105, 98, 65533, 118, 65533, 65533, 62, 80,
    ],
  };

  for (let encoding in otherEncodings) {
    it("digest " + encoding, () => {
      const hash = crypto.createHash("sha256");
      hash.update("some data to hash");
      expect(
        hash
          .digest(encoding)
          .split("")
          .map(a => a.charCodeAt(0)),
      ).toEqual(otherEncodings[encoding]);
    });
  }

  it("stream (sync)", () => {
    const hash = crypto.createHash("sha256");
    hash.write("some data to hash");
    hash.end();
    expect(hash.read().toString("hex")).toBe("6a2da20943931e9834fc12cfe5bb47bbd9ae43489a30726962b576f4e3993e50");
  });

  it("stream (async)", done => {
    const hash = crypto.createHash("sha256");
    hash.on("readable", () => {
      const data = hash.read();
      if (data) {
        expect(data.toString("hex")).toBe("6a2da20943931e9834fc12cfe5bb47bbd9ae43489a30726962b576f4e3993e50");
        done();
      }
    });
    hash.write("some data to hash");
    hash.end();
  });

  it("stream multiple chunks", done => {
    const hash = crypto.createHash("sha256");
    hash.write("some data to hash");
    hash.on("readable", () => {
      const data = hash.read();
      if (data) {
        expect(data.toString("hex")).toBe("43cc4cdc6bd7799b13da2d7c94bba96f3768bf7c4eba7038e0c393e4474fc9e5");
        done();
      }
    });
    hash.write("some data to hash");
    hash.write("some data to hash");
    hash.end();
  });

  it("stream with pipe", done => {
    const hash = crypto.createHash("sha256");
    const s = new PassThrough();

    hash.on("readable", () => {
      const data = hash.read();
      if (data) {
        expect(data.toString("hex")).toBe("0e1076315962f2e639ba2eea46223a813dafea530425613948c4b21635abd8fc");
        done();
      }
    });
    s.write("Hello world");
    s.pipe(hash);
    s.write("Bun!");
    s.end();
  });

  it("repeated calls doesnt segfault", () => {
    function fn() {
      crypto.createHash("sha1").update(Math.random().toString(), "ascii").digest("base64");
    }

    for (let i = 0; i < 10; i++) fn();
  });

  it("multiple calls to digest throws exception", () => {
    const hash = crypto.createHash("sha256");
    hash.update("hello world");
    expect(hash.digest("hex")).toBe("b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9");
    expect(() => hash.digest("hex")).toThrow();
  });

  it("copy is the same", () => {
    const hash = crypto.createHash("sha256");
    hash.update("hello");
    const copy = hash.copy();

    expect(copy.digest("hex")).toBe(hash.digest("hex"));
  });

  it("copy is not linked", () => {
    const hash = crypto.createHash("sha256");
    hash.update("hello");
    const copy = hash.copy();

    hash.update("world");
    expect(copy.digest("hex")).not.toBe(hash.digest("hex"));
  });

  it("copy updates the same", () => {
    const hash = crypto.createHash("sha256");
    hash.update("hello");
    const copy = hash.copy();

    hash.update("world");
    copy.update("world");
    expect(copy.digest("hex")).toBe(hash.digest("hex"));
  });

  // end() takes the digest in _flush. After that update() and copy() must
  // throw (SHA-3 used to spin forever in BoringSSL's keccak absorb loop, other
  // digests kept hashing from a zeroed state) while a zero-length update()
  // and one explicit digest() still work, as in Node. Runs in a child because
  // the unfixed behaviour is a hang. sha3-*/sha256 are BoringSSL EVP digests,
  // blake2b512/shake128 take the ExternZigHash path.
  it("update() and copy() after the stream has ended throw instead of reusing finalized state", async () => {
    const algorithms = ["sha3-256", "sha3-512", "sha256", "blake2b512", "shake128"];
    const script = `
      const crypto = require("node:crypto");
      const code = fn => { try { fn(); return "returned"; } catch (e) { return e.code; } };
      const out = {};
      for (const algo of ${JSON.stringify(algorithms)}) {
        const expected = crypto.createHash(algo).update("abc").digest("hex");
        const h = crypto.createHash(algo);
        h.update("abc");
        h.end();
        out[algo] = {
          streamed: h.read().toString("hex") === expected,
          update: code(() => h.update("late")),
          updateEmpty: code(() => h.update("").update(Buffer.alloc(0))),
          copy: code(() => h.copy()),
          digest: h.digest("hex") === expected,
          digestAgain: code(() => h.digest("hex")),
          updateEmptyAfterDigest: code(() => h.update("")),
        };
      }
      console.log(JSON.stringify(out));
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "--no-deprecation", "-e", script], env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout && JSON.parse(stdout), stderr, exitCode }).toEqual({
      stdout: Object.fromEntries(
        algorithms.map(algo => [
          algo,
          {
            streamed: true,
            update: "ERR_CRYPTO_HASH_UPDATE_FAILED",
            updateEmpty: "returned",
            copy: "ERR_CRYPTO_HASH_FINALIZED",
            digest: true,
            digestAgain: "ERR_CRYPTO_HASH_FINALIZED",
            updateEmptyAfterDigest: "ERR_CRYPTO_HASH_FINALIZED",
          },
        ]),
      ),
      stderr: "",
      exitCode: 0,
    });
  });

  // The reverse order: the readable's 'end' handler calls digest() and pipe()
  // then ends the hash. Node's _flush pushes the cached digest without the
  // finalized check; this used to emit ERR_CRYPTO_HASH_FINALIZED instead.
  it("end() after digest() pushes the cached digest and keeps the hash finalized", async () => {
    for (const algo of ["sha3-256", "sha256", "blake2b512"]) {
      const expected = crypto.createHash(algo).update("abc").digest();
      const hash = crypto.createHash(algo);
      hash.update("abc");
      expect(hash.digest()).toEqual(expected);

      const chunks = [];
      const { promise, resolve, reject } = Promise.withResolvers();
      hash.on("data", chunk => chunks.push(chunk));
      hash.on("end", resolve);
      hash.on("error", reject);
      hash.end();
      await promise;

      expect(Buffer.concat(chunks)).toEqual(expected);
      const finalized = expect.objectContaining({ code: "ERR_CRYPTO_HASH_FINALIZED" });
      expect(() => hash.update("d")).toThrow(finalized);
      expect(() => hash.update("")).toThrow(finalized);
      expect(() => hash.copy()).toThrow(finalized);
      expect(() => hash.digest()).toThrow(finalized);
    }
  });

  it("treats a view over a detached ArrayBuffer as empty input", () => {
    const detachedView = () => {
      const ab = new ArrayBuffer(8);
      const v = new Uint8Array(ab);
      ab.transfer();
      return v;
    };

    const emptyHash = crypto.createHash("sha256").digest("hex");
    expect(crypto.createHash("sha256").update(detachedView()).digest("hex")).toBe(emptyHash);

    const emptyDataHmac = crypto.createHmac("sha256", "k").digest("hex");
    expect(crypto.createHmac("sha256", "k").update(detachedView()).digest("hex")).toBe(emptyDataHmac);

    const emptyKeyHmac = crypto.createHmac("sha256", Buffer.alloc(0)).update("m").digest("hex");
    expect(crypto.createHmac("sha256", detachedView()).update("m").digest("hex")).toBe(emptyKeyHmac);

    const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });

    const sig = crypto.createSign("sha256").update(detachedView()).sign(privateKey);
    expect(crypto.createVerify("sha256").verify(publicKey, sig)).toBe(true);

    const emptySig = crypto.createSign("sha256").sign(privateKey);
    expect(crypto.createVerify("sha256").update(detachedView()).verify(publicKey, emptySig)).toBe(true);
  });

  it("uses the Transform options object", () => {
    const hasher = crypto.createHash("sha256", { defaultEncoding: "binary" });
    hasher.on("readable", () => {
      const data = hasher.read();
      if (data) {
        expect(data.toString("hex")).toBe("4d4d75d742863ab9656f3d5f76dff8589c3922e95a24ea6812157ffe4aaa3b6b");
      }
    });
    const stream = Readable.from("ï");
    stream.pipe(hasher);
  });
});

describe("Hash", () => {
  it("should have correct method names", () => {
    const hash = crypto.createHash("sha256");
    expect(hash.update.name).toBe("update");
    expect(hash.digest.name).toBe("digest");
    expect(hash.copy.name).toBe("copy");
    expect(hash._transform.name).toBe("_transform");
    expect(hash._flush.name).toBe("_flush");
  });
});

describe("Hmac", () => {
  it("should have correct method names", () => {
    const hmac = crypto.createHmac("sha256", "key");
    expect(hmac.update.name).toBe("update");
    expect(hmac.digest.name).toBe("digest");
    expect(hmac._transform.name).toBe("_transform");
    expect(hmac._flush.name).toBe("_flush");
  });
});

describe("Sign", () => {
  it("should have correct method names", () => {
    const sign = crypto.createSign("sha256");
    expect(sign.update.name).toBe("update");
    expect(sign.sign.name).toBe("sign");
    expect(sign._write.name).toBe("_write");
  });
});

describe("Verify", () => {
  it("should have correct method names", () => {
    const verify = crypto.createVerify("sha256");
    expect(verify.update.name).toBe("update");
    expect(verify.verify.name).toBe("verify");
    expect(verify._write.name).toBe("_write");
  });
});

describe("Cipheriv", () => {
  it("should have correct method names", () => {
    const cipher = crypto.createCipheriv("aes-256-cbc", Buffer.alloc(32), Buffer.alloc(16));
    expect(cipher.update.name).toBe("update");
    expect(cipher.final.name).toBe("final");
    expect(cipher.setAutoPadding.name).toBe("setAutoPadding");
    expect(cipher.getAuthTag.name).toBe("getAuthTag");
    expect(cipher.setAAD.name).toBe("setAAD");
    expect(cipher._transform.name).toBe("_transform");
    expect(cipher._flush.name).toBe("_flush");
  });
});

describe("Decipheriv", () => {
  it("should have correct method names", () => {
    const decipher = crypto.createDecipheriv("aes-256-cbc", Buffer.alloc(32), Buffer.alloc(16));
    expect(decipher.update.name).toBe("update");
    expect(decipher.final.name).toBe("final");
    expect(decipher.setAutoPadding.name).toBe("setAutoPadding");
    expect(decipher.setAuthTag.name).toBe("setAuthTag");
    expect(decipher.setAAD.name).toBe("setAAD");
    expect(decipher._transform.name).toBe("_transform");
    expect(decipher._flush.name).toBe("_flush");
  });
});

it.each([
  ["Cipheriv", ["aes-128-ctr", Buffer.alloc(16), Buffer.alloc(16)], object => object.update("a")],
  ["Decipheriv", ["aes-128-ctr", Buffer.alloc(16), Buffer.alloc(16)], object => object.update("a")],
  ["Hmac", ["sha256", "key"], object => object.update("a").digest()],
  ["Certificate", [], object => typeof object.verifySpkac],
])("%s.call(this) initializes an instance of a function that inherits from it", (name, args, use) => {
  const Base = crypto[name];
  function Derived() {
    Base.call(this, ...args);
  }
  util.inherits(Derived, Base);
  expect(use(new Derived())).toEqual(use(new Base(...args)));
  expect(Base.call({}, ...args)).toBeInstanceOf(Base);
});

describe("DiffieHellman", () => {
  it("should have correct method names", () => {
    const dh = crypto.createDiffieHellman(512);
    expect(dh.generateKeys.name).toBe("generateKeys");
    expect(dh.computeSecret.name).toBe("computeSecret");
    expect(dh.getPrime.name).toBe("getPrime");
    expect(dh.getGenerator.name).toBe("getGenerator");
    expect(dh.getPublicKey.name).toBe("getPublicKey");
    expect(dh.getPrivateKey.name).toBe("getPrivateKey");
    expect(dh.setPublicKey.name).toBe("setPublicKey");
    expect(dh.setPrivateKey.name).toBe("setPrivateKey");
  });

  // BN_get_word reports a BIGNUM too wide for a single BN_ULONG by returning
  // the all-ones word. The generator-below-2 check must not misread that (or a
  // truncation of a 33-to-64-bit value on LLP64, where unsigned long is 32
  // bits) as a small value: any generator that wide is necessarily >= 2.
  it.each([
    ["33 bits (wider than a 32-bit unsigned long)", "0100000000"],
    ["72 bits (wider than any BN_ULONG)", "020000000000000001"],
  ])("accepts a buffer generator of %s", (_label, hex) => {
    const p = crypto.getDiffieHellman("modp5").getPrime();
    const g = Buffer.from(hex, "hex");

    const alice = crypto.createDiffieHellman(p, g);
    const bob = crypto.createDiffieHellman(p, g);
    alice.generateKeys();
    bob.generateKeys();

    expect(alice.getGenerator()).toEqual(g);
    expect(alice.computeSecret(bob.getPublicKey())).toEqual(bob.computeSecret(alice.getPublicKey()));
  });

  it("rejects a buffer generator below 2 and accepts exactly 2", () => {
    const p = crypto.getDiffieHellman("modp5").getPrime();
    expect(() => crypto.createDiffieHellman(p, Buffer.from([0x00]))).toThrow(/bad.generator/i);
    expect(() => crypto.createDiffieHellman(p, Buffer.from([0x01]))).toThrow(/bad.generator/i);
    expect(() => crypto.createDiffieHellman(p, Buffer.from([0x02]))).not.toThrow();
  });

  it("throws (not returns) validation errors from the constructor", () => {
    // toThrow() accepts a *returned* Error instance as a throw, so it cannot
    // distinguish the two here; capture the control-flow outcome explicitly.
    function outcome(fn) {
      try {
        return { threw: false, value: fn() };
      } catch (e) {
        return { threw: true, value: e };
      }
    }

    // DHPointer::New rejects a 2-bit modulus; that must surface as a thrown error.
    expect(outcome(() => crypto.createDiffieHellman(2))).toEqual({
      threw: true,
      value: expect.objectContaining({ code: "ERR_INVALID_ARG_VALUE", message: "Invalid DH parameters" }),
    });
    // Numeric sizeOrKey with a non-numeric generator reaches the int32-only guard.
    expect(outcome(() => crypto.createDiffieHellman(1024, "abc"))).toEqual({
      threw: true,
      value: expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE", message: "Second argument must be an int32" }),
    });
    // `new DiffieHellman(...)` must behave identically to the factory.
    expect(outcome(() => new crypto.DiffieHellman(2))).toEqual({
      threw: true,
      value: expect.objectContaining({ code: "ERR_INVALID_ARG_VALUE" }),
    });
  });

  it.each([
    [
      "the main realm",
      () =>
        class MyDH extends crypto.DiffieHellman {
          publicKeyHex() {
            return this.getPublicKey("hex");
          }
        },
    ],
    [
      "a node:vm context",
      () =>
        vm.runInContext(
          `(class MyDH extends DiffieHellman { publicKeyHex() { return this.getPublicKey("hex"); } })`,
          vm.createContext({ DiffieHellman: crypto.DiffieHellman }),
        ),
    ],
  ])("a subclass declared in %s has the subclass prototype and working keys", (_realm, declare) => {
    const MyDH = declare();
    const bob = crypto.getDiffieHellman("modp5");

    const alice = new MyDH(bob.getPrime(), bob.getGenerator());
    expect(Object.getPrototypeOf(alice)).toBe(MyDH.prototype);
    expect(alice).toBeInstanceOf(crypto.DiffieHellman);

    expect(alice.verifyError).toBe(crypto.createDiffieHellman(bob.getPrime(), bob.getGenerator()).verifyError);
    alice.generateKeys();
    bob.generateKeys();
    expect(alice.publicKeyHex()).toBe(alice.getPublicKey("hex"));
    expect(alice.computeSecret(bob.getPublicKey())).toEqual(bob.computeSecret(alice.getPublicKey()));
  });

  it("getDiffieHellman does not check the built-in groups", () => {
    expect(
      ["modp5", "modp14", "modp15", "modp16", "modp17", "modp18"].map(
        name => crypto.getDiffieHellman(name).verifyError,
      ),
    ).toEqual([0, 0, 0, 0, 0, 0]);
  });
});

// An integer-valued Number is not always an int32 JSValue. An element of an array that
// also holds a non-int32 number, or anything read out of a Float64Array, is stored as a
// double. Node validates these arguments by value, so every case below works there.
describe("integer arguments whose JSValue is a double", () => {
  const asDouble = n => new Float64Array([n])[0];
  const [, twentyFromJson] = JSON.parse("[1e10, 20]");

  function errorCode(fn) {
    try {
      fn();
      return "no error";
    } catch (e) {
      return e.code;
    }
  }

  it("sign() and verify() accept padding and saltLength by value", () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 1024 });
    const data = Buffer.from("msg");
    const pss = crypto.constants.RSA_PKCS1_PSS_PADDING;
    const signature = crypto.sign("sha256", data, { key: privateKey, padding: pss, saltLength: 20 });
    const verifyWith = (options, sig = signature) =>
      crypto.verify("sha256", data, { key: publicKey, padding: pss, ...options }, sig);

    expect({
      doubleSaltLength: verifyWith({ saltLength: asDouble(20) }),
      saltLengthFromJsonArray: verifyWith({ saltLength: twentyFromJson }),
      doublePadding: verifyWith({ padding: asDouble(pss), saltLength: 20 }),
      createVerifyDoubleSaltLength: crypto
        .createVerify("sha256")
        .update(data)
        .verify({ key: publicKey, padding: pss, saltLength: asDouble(20) }, signature),
      signDoubleSaltLength: verifyWith(
        { saltLength: 20 },
        crypto.sign("sha256", data, { key: privateKey, padding: pss, saltLength: asDouble(20) }),
      ),
      createSignDoubleSaltLength: verifyWith(
        { saltLength: 20 },
        crypto
          .createSign("sha256")
          .update(data)
          .sign({ key: privateKey, padding: pss, saltLength: asDouble(20) }),
      ),
      // Node's check is `value === value >> 0`, which accepts -0 as 0.
      negativeZeroSaltLength: verifyWith(
        { saltLength: -0 },
        crypto.sign("sha256", data, { key: privateKey, padding: pss, saltLength: 0 }),
      ),
      fractionalSaltLength: errorCode(() => verifyWith({ saltLength: 20.5 })),
      saltLengthPastInt32: errorCode(() => verifyWith({ saltLength: 2 ** 31 })),
      stringSaltLength: errorCode(() => verifyWith({ saltLength: "20" })),
    }).toEqual({
      doubleSaltLength: true,
      saltLengthFromJsonArray: true,
      doublePadding: true,
      createVerifyDoubleSaltLength: true,
      signDoubleSaltLength: true,
      createSignDoubleSaltLength: true,
      negativeZeroSaltLength: true,
      fractionalSaltLength: "ERR_INVALID_ARG_VALUE",
      saltLengthPastInt32: "ERR_INVALID_ARG_VALUE",
      stringSaltLength: "ERR_INVALID_ARG_VALUE",
    });
  });

  it("generateKeySync('aes') accepts the length by value", () => {
    expect({
      double128: crypto.generateKeySync("aes", { length: asDouble(128) }).symmetricKeySize,
      double256: crypto.generateKeySync("aes", { length: asDouble(256) }).symmetricKeySize,
    }).toEqual({ double128: 16, double256: 32 });
    for (const length of [128.5, 64, "128"]) {
      expect(() => crypto.generateKeySync("aes", { length })).toThrow(
        "The property 'options.length' must be one of: 128, 192, 256",
      );
    }
  });

  it("createDiffieHellman(prime, generator) reads a double generator", () => {
    const prime = crypto.getDiffieHellman("modp5").getPrime();
    const generatorOf = generator => crypto.createDiffieHellman(prime, generator).getGenerator().toString("hex");
    // Before the fix the double was read as 0 and rejected as a bad generator.
    expect({ double2: generatorOf(asDouble(2)), double5: generatorOf(asDouble(5)) }).toEqual({
      double2: "02",
      double5: "05",
    });
  });

  it("getCipherInfo(nid) reads a double nid", () => {
    const info = crypto.getCipherInfo("aes-128-cbc");
    expect(crypto.getCipherInfo(asDouble(info.nid))).toEqual(info);
  });
});

it("getCipherInfo() takes keyLength and ivLength as unsigned 32-bit integers", () => {
  for (const option of ["keyLength", "ivLength"]) {
    for (const length of [-1, 2 ** 32]) {
      expect(() => crypto.getCipherInfo("aes-128-gcm", { [option]: length })).toThrow(
        expect.objectContaining({
          code: "ERR_OUT_OF_RANGE",
          message: `The value of "options.${option}" is out of range. It must be >= 0 && <= 4294967295. Received ${length}`,
        }),
      );
    }
  }
  expect(crypto.getCipherInfo("aes-128-gcm", { ivLength: 2 ** 32 - 1 }).ivLength).toBe(2 ** 32 - 1);
  expect(crypto.getCipherInfo("aes-128-gcm", { keyLength: 2 ** 32 - 1 })).toBeUndefined();
});

describe("ECDH", () => {
  it("should have correct method names", () => {
    const ecdh = crypto.createECDH("prime256v1");
    expect(ecdh.generateKeys.name).toBe("generateKeys");
    expect(ecdh.computeSecret.name).toBe("computeSecret");
    expect(ecdh.getPublicKey.name).toBe("getPublicKey");
    expect(ecdh.getPrivateKey.name).toBe("getPrivateKey");
    expect(ecdh.setPublicKey.name).toBe("deprecated"); // wrapped by util.deprecate (DEP0031), same as Node
    expect(ecdh.setPrivateKey.name).toBe("setPrivateKey");
  });
});

describe("crypto module", () => {
  it("should have correct factory function names", () => {
    expect(crypto.createHash.name).toBe("createHash");
    expect(crypto.createHmac.name).toBe("createHmac");
    expect(crypto.createSign.name).toBe("createSign");
    expect(crypto.createVerify.name).toBe("createVerify");
    expect(crypto.createCipheriv.name).toBe("createCipheriv");
    expect(crypto.createDecipheriv.name).toBe("createDecipheriv");
    expect(crypto.createDiffieHellman.name).toBe("createDiffieHellman");
    expect(crypto.createECDH.name).toBe("createECDH");
    expect(crypto.hash.name).toBe("hash");
    expect(crypto.pbkdf2.name).toBe("pbkdf2");
  });

  it("should have correct constructor names", () => {
    expect(crypto.Hash.name).toBe("deprecated"); // wrapped by util.deprecate (DEP0179), same as Node
    expect(crypto.Hmac.name).toBe("deprecated"); // wrapped by util.deprecate (DEP0181), same as Node
    expect(crypto.Sign.name).toBe("Sign");
    expect(crypto.Verify.name).toBe("Verify");
  });
});

it("crypto.createHmac", () => {
  const result = crypto.createHmac("sha256", "key").update("message").digest("base64");

  expect(result).toBe("bp7ym3X//Ft6uuUn1Y/a2y/kLnIZARl2kXNDBl9Y7Uo=");
});

it("web crypto", async () => {
  let bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  await crypto.subtle.digest("SHA-256", bytes);
});

// https://github.com/oven-sh/bun/issues/2110
it("hash regression #2110", () => {
  var s = "6fbf7e2948e0c2f29eaacac1733546a4af5ca482";
  expect(crypto.createHash("sha1").update(s, "binary").digest("hex")).toBe("e7c8b3c6f114c523d07ee355c534ee9bef3c044b");
});

// https://github.com/oven-sh/bun/issues/3680
it("createDecipheriv should validate iv and password", () => {
  const key = Buffer.alloc(16);

  expect(() => crypto.createDecipheriv("aes-128-ecb", key, undefined).setAutoPadding(false)).toThrow();
  expect(() => crypto.createDecipheriv("aes-128-ecb", key).setAutoPadding(false)).toThrow();
  expect(() => crypto.createDecipheriv("aes-128-ecb", key, null).setAutoPadding(false)).not.toThrow();
  expect(() =>
    crypto.createDecipheriv("aes-128-ecb", Buffer.from("Random", "utf8"), null).setAutoPadding(false),
  ).toThrow();
  expect(() => crypto.createDecipheriv("aes-128-ecb", key, Buffer.alloc(0)).setAutoPadding(false)).not.toThrow();

  expect(() => crypto.createDecipheriv("aes-128-cbc", key, undefined).setAutoPadding(false)).toThrow();
  expect(() => crypto.createDecipheriv("aes-128-cbc", key, null).setAutoPadding(false)).toThrow();
  expect(() => crypto.createDecipheriv("aes-128-cbc", key).setAutoPadding(false)).toThrow();
  expect(() => crypto.createDecipheriv("aes-128-cbc", key, Buffer.alloc(16)).setAutoPadding(false)).not.toThrow();
});

it("Cipheriv.update throws expected error for invalid data", () => {
  const key = crypto.randomBytes(32);
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  expect(() => {
    cipher.update(["c", "d"]);
  }).toThrow(
    'The "data" argument must be of type string or an instance of Buffer, TypedArray, or DataView. Received an instance of Array',
  );
});

it("verifyOneShot takes a string for the signature, like Node", () => {
  const data = Buffer.alloc(1);
  const { publicKey } = crypto.generateKeyPairSync("ed25519");
  expect(crypto.verify(null, data, publicKey, "oops")).toBe(false);
  expect(() => {
    crypto.verify(null, data, publicKey, 5);
  }).toThrow(
    'The "signature" argument must be of type string or an instance of ArrayBuffer, Buffer, TypedArray, or DataView. Received type number (5)',
  );
});

it("x25519", () => {
  // Generate Alice's keys
  const alice = crypto.generateKeyPairSync("x25519", {
    publicKeyEncoding: {
      type: "spki",
      format: "der",
    },
    privateKeyEncoding: {
      type: "pkcs8",
      format: "der",
    },
  });

  // Generate Bob's keys
  const bob = crypto.generateKeyPairSync("x25519", {
    publicKeyEncoding: {
      type: "spki",
      format: "der",
    },
    privateKeyEncoding: {
      type: "pkcs8",
      format: "der",
    },
  });

  // Convert keys to KeyObjects before DH computation
  const alicePrivateKey = crypto.createPrivateKey({
    key: alice.privateKey,
    format: "der",
    type: "pkcs8",
  });

  const bobPublicKey = crypto.createPublicKey({
    key: bob.publicKey,
    format: "der",
    type: "spki",
  });

  const bobPrivateKey = crypto.createPrivateKey({
    key: bob.privateKey,
    format: "der",
    type: "pkcs8",
  });

  const alicePublicKey = crypto.createPublicKey({
    key: alice.publicKey,
    format: "der",
    type: "spki",
  });

  // Compute shared secrets using KeyObjects
  const aliceSecret = crypto.diffieHellman({
    privateKey: alicePrivateKey,
    publicKey: bobPublicKey,
  });

  const bobSecret = crypto.diffieHellman({
    privateKey: bobPrivateKey,
    publicKey: alicePublicKey,
  });

  // Verify both parties computed the same secret
  expect(aliceSecret).toEqual(bobSecret);
  expect(aliceSecret.length).toBe(32);

  // Verify valid key generation
  expect(() => {
    crypto.generateKeyPairSync("x25519", {
      publicKeyEncoding: {
        type: "spki",
        format: "der",
      },
      privateKeyEncoding: {
        type: "pkcs8",
        format: "der",
      },
    });
  }).not.toThrow();

  // Test invalid keys - need to create proper KeyObjects even for invalid cases
  expect(() => {
    crypto.diffieHellman({
      privateKey: crypto.createPrivateKey({
        key: Buffer.from("invalid"),
        format: "der",
        type: "pkcs8",
      }),
      publicKey: bobPublicKey,
    });
  }).toThrow();

  expect(() => {
    crypto.diffieHellman({
      privateKey: bobPrivateKey,
      publicKey: crypto.createPublicKey({
        key: Buffer.from("invalid"),
        format: "der",
        type: "spki",
      }),
    });
  }).toThrow();
});

it("encoding should not throw in null, undefined or in valid encodings in createHmac #18700", () => {
  for (let encoding of [undefined, null, "utf8", "utf-8", "ascii", "binary", "hex", "base64", "base64url"]) {
    const hmac = crypto.createHmac("sha256", "a secret", { encoding });

    hmac.update("some data to hash");
    expect(hmac.digest("hex")?.length).toBe(64);
  }
});

it("verifyError should not be on the prototype of DiffieHellman and DiffieHellmanGroup", () => {
  const dh = crypto.createDiffieHellman(512);
  expect("verifyError" in crypto.DiffieHellman.prototype).toBeFalse();
  expect("verifyError" in dh).toBeTrue();
  expect(dh.verifyError).toBe(0);

  const dhg = crypto.createDiffieHellmanGroup("modp5");
  expect("verifyError" in crypto.DiffieHellmanGroup.prototype).toBeFalse();
  expect("verifyError" in dhg).toBeTrue();
  expect(dhg.verifyError).toBe(0);
});
it("verifyError can be defined again", () => {
  const dh = crypto.createDiffieHellmanGroup("modp5");
  expect(Object.defineProperty(dh, "verifyError", { value: dh.verifyError }).verifyError).toBe(0);
  expect(crypto.createDiffieHellmanGroup("modp5").verifyError).toBe(0);
});
it("cipher.setAAD should not throw if encoding or plaintextLength is undefined #18700", () => {
  const key = crypto.randomBytes(32);
  const iv = crypto.randomBytes(16);
  expect(() => {
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD("0123456789abcdef0123456789abcdef", {
      encoding: undefined,
    });
  }).not.toThrow();

  expect(() => {
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD("0123456789abcdef0123456789abcdef", {
      plaintextLength: undefined,
    });
  }).not.toThrow();
});

// Non-AEAD modes must reject setAAD: the AAD pass hands EVP_CipherUpdate a NULL output
// buffer, which only AEAD modes treat as "discard the output". Runs in a subprocess so
// the segfault on an unfixed build doesn't take out the test runner.
it("cipher.setAAD on a non-authenticated cipher throws ERR_CRYPTO_INVALID_STATE", async () => {
  const cases = [
    ["createCipheriv", "aes-128-cbc", 16, 16],
    ["createDecipheriv", "aes-128-cbc", 16, 16],
    ["createCipheriv", "aes-256-ctr", 32, 16],
    ["createDecipheriv", "aes-256-ctr", 32, 16],
    ["createCipheriv", "aes-128-ecb", 16, 0],
    ["createDecipheriv", "aes-128-ecb", 16, 0],
  ];
  const script = `
    const crypto = require("node:crypto");
    const aad = Buffer.alloc(64);
    for (const [fn, algorithm, keyLen, ivLen] of ${JSON.stringify(cases)}) {
      const cipher = crypto[fn](algorithm, Buffer.alloc(keyLen), ivLen ? Buffer.alloc(ivLen) : null);
      try {
        cipher.setAAD(aad);
        console.log(fn + " " + algorithm + ": returned");
      } catch (e) {
        console.log(fn + " " + algorithm + ": " + e.code);
      }
    }
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: cases.map(([fn, algorithm]) => `${fn} ${algorithm}: ERR_CRYPTO_INVALID_STATE\n`).join(""),
    stderr: "",
    exitCode: 0,
  });
});

// The child never writes to the 2 GiB buffer, so its pages are never committed.
it("a 2 GiB buffer argument throws ERR_OUT_OF_RANGE", async () => {
  const script = `
    import crypto from "node:crypto";
    let big;
    try {
      big = new Uint8Array(2 ** 31);
    } catch {
      console.log("SKIP");
      process.exit(0);
    }
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
    const results = {};
    const record = (label, fn) => {
      try {
        fn();
        results[label] = "returned";
      } catch (e) {
        results[label] = e.code + ": " + e.message;
      }
    };
    record("createSecretKey", () => crypto.createSecretKey(big));
    record("createSecretKey ArrayBuffer", () => crypto.createSecretKey(big.buffer));
    record("createHmac", () => crypto.createHmac("sha256", big));
    record("createCipheriv", () => crypto.createCipheriv("aes-128-gcm", big, Buffer.alloc(12)));
    record("hkdfSync ikm", () => crypto.hkdfSync("sha256", big, "salt", "info", 16));
    record("hkdfSync ikm ArrayBuffer", () => crypto.hkdfSync("sha256", big.buffer, "salt", "info", 16));
    record("hkdfSync salt", () => crypto.hkdfSync("sha256", "key", big, "info", 16));
    record("hkdfSync info", () => crypto.hkdfSync("sha256", "key", "salt", big, 16));
    record("sign data", () => crypto.sign("sha256", big, privateKey));
    record("verify signature", () => crypto.verify("sha256", Buffer.from("x"), publicKey, big));
    record("publicEncrypt oaepLabel", () =>
      crypto.publicEncrypt({ key: publicKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepLabel: big }, Buffer.alloc(16)),
    );
    console.log(JSON.stringify(results));
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  if (stdout.trim() !== "SKIP") {
    expect(JSON.parse(stdout)).toEqual({
      "createSecretKey": "ERR_OUT_OF_RANGE: key is too big",
      "createSecretKey ArrayBuffer": "ERR_OUT_OF_RANGE: key is too big",
      "createHmac": "ERR_OUT_OF_RANGE: key is too big",
      "createCipheriv": "ERR_OUT_OF_RANGE: key is too big",
      "hkdfSync ikm": "ERR_OUT_OF_RANGE: key is too big",
      "hkdfSync ikm ArrayBuffer": "ERR_OUT_OF_RANGE: key is too big",
      "hkdfSync salt": "ERR_OUT_OF_RANGE: salt is too big",
      "hkdfSync info":
        'ERR_OUT_OF_RANGE: The value of "info" is out of range. It must be must not contain more than 1024 bytes. Received 2147483648',
      "sign data": "ERR_OUT_OF_RANGE: data is too big",
      "verify signature": "ERR_OUT_OF_RANGE: signature is too big",
      "publicEncrypt oaepLabel": "ERR_OUT_OF_RANGE: oaepLabel is too big",
    });
  }
  expect(exitCode).toBe(0);
});

it.concurrent("generatePrime({ safe: true }) refuses the sizes without a reachable safe prime", async () => {
  // The search did not end for 4 and 5 bits, so this runs in a process the test can give up on.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const { generatePrime, generatePrimeSync } = require("node:crypto");
      const options = { safe: true, bigint: true };
      const sizes = [2, 3, 4, 5, 6];
      const sync = sizes.map(size => {
        try {
          return Number(generatePrimeSync(size, options));
        } catch (e) {
          return e.code;
        }
      });
      Promise.all(
        sizes.map(
          size =>
            new Promise(resolve => generatePrime(size, options, (err, prime) => resolve(err ? err.code : Number(prime)))),
        ),
      ).then(async => console.log(JSON.stringify({ sync, async })));
    `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const refused = "ERR_OSSL_BN_BITS_TOO_SMALL";
  const expected = [refused, 7, refused, refused, 59];
  expect({ stdout: stdout.trim(), stderr, exitCode, signalCode: proc.signalCode }).toEqual({
    stdout: JSON.stringify({ sync: expected, async: expected }),
    stderr: "",
    exitCode: 0,
    signalCode: null,
  });
});

it("generatePrime(Sync) should return an ArrayBuffer", async () => {
  const prime = crypto.generatePrimeSync(512);
  expect(prime).toBeInstanceOf(ArrayBuffer);

  const { promise, resolve } = Promise.withResolvers();

  crypto.generatePrime(512, (err, prime) => {
    expect(err).toBeUndefined();
    expect(prime).toBeInstanceOf(ArrayBuffer);
    resolve();
  });

  await promise;
});

describe("sign/verify context option", () => {
  // The `context` signing option only applies to Ed448, which BoringSSL does not provide, so
  // providing one fails the operation with the same error on the sync and callback paths.
  const data = Buffer.from("hello");

  it("crypto.sign rejects the context option synchronously and asynchronously with the same error", async () => {
    const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const keyOpts = { key: privateKey, context: Buffer.alloc(1) };

    let syncErr;
    expect(() => {
      try {
        crypto.sign("sha256", data, keyOpts);
      } catch (err) {
        syncErr = err;
        throw err;
      }
    }).toThrow("Context parameter is unsupported");
    expect(syncErr.code).toBe("ERR_CRYPTO_OPERATION_FAILED");

    const { promise, resolve, reject } = Promise.withResolvers();
    crypto.sign("sha256", data, keyOpts, (err, sig) => (err ? resolve(err) : reject(new Error("expected an error"))));
    const asyncErr = await promise;
    expect(asyncErr.code).toBe(syncErr.code);
    expect(asyncErr.message).toBe(syncErr.message);
  });

  it("crypto.diffieHellman reports the same error from the sync and callback paths", async () => {
    const alice = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
    const bob = crypto.generateKeyPairSync("ec", { namedCurve: "P-384" });
    const options = { privateKey: alice.privateKey, publicKey: bob.publicKey };

    let syncErr;
    try {
      crypto.diffieHellman(options);
    } catch (err) {
      syncErr = err;
    }
    expect(syncErr).toBeDefined();

    const { promise, resolve, reject } = Promise.withResolvers();
    crypto.diffieHellman(options, (err, secret) => (err ? resolve(err) : reject(new Error("expected an error"))));
    const asyncErr = await promise;
    expect(asyncErr.code).toBe(syncErr.code);
    expect(asyncErr.message).toBe(syncErr.message);

    // The failed derive must not leave OpenSSL errors behind for unrelated operations to pick up.
    expect(() => crypto.generateKeyPairSync("rsa", { modulusLength: 2048 })).not.toThrow();
  });
});

describe("KeyObject raw-public / raw-private / raw-seed formats", () => {
  describe.each([
    ["ed25519", undefined, 32, 32],
    ["x25519", undefined, 32, 32],
    ["ec", "P-256", 65, 32],
    ["ec", "P-384", 97, 48],
  ])("raw key format %s %s", (keyType, namedCurve, pubLen, privLen) => {
    const gen = () => crypto.generateKeyPairSync(keyType, keyType === "ec" ? { namedCurve } : undefined);

    it("round-trips through raw-public and raw-private", () => {
      const { publicKey, privateKey } = gen();
      const rawPub = publicKey.export({ format: "raw-public" });
      const rawPriv = privateKey.export({ format: "raw-private" });
      expect(Buffer.isBuffer(rawPub)).toBe(true);
      expect(Buffer.isBuffer(rawPriv)).toBe(true);
      expect(rawPub.length).toBe(pubLen);
      expect(rawPriv.length).toBe(privLen);

      const importOpts = { asymmetricKeyType: keyType, ...(namedCurve ? { namedCurve } : {}) };
      const pub2 = crypto.createPublicKey({ key: rawPub, format: "raw-public", ...importOpts });
      const priv2 = crypto.createPrivateKey({ key: rawPriv, format: "raw-private", ...importOpts });
      expect(pub2.type).toBe("public");
      expect(pub2.asymmetricKeyType).toBe(keyType);
      expect(priv2.type).toBe("private");
      expect(priv2.asymmetricKeyType).toBe(keyType);
      expect(pub2.export({ format: "raw-public" })).toEqual(rawPub);
      expect(priv2.export({ format: "raw-private" })).toEqual(rawPriv);

      // Like Node, a private key has no raw-public format.
      expect(() => privateKey.export({ format: "raw-public" })).toThrow(
        expect.objectContaining({
          code: "ERR_INVALID_ARG_VALUE",
          message: "The property 'options.format' is invalid. Received 'raw-public'",
        }),
      );
    });

    if (keyType === "ec") {
      it("exports a compressed EC point when requested", () => {
        const { publicKey } = gen();
        const compressed = publicKey.export({ format: "raw-public", type: "compressed" });
        expect(compressed.length).toBe((pubLen - 1) / 2 + 1);
        const reimported = crypto.createPublicKey({
          key: compressed,
          format: "raw-public",
          asymmetricKeyType: "ec",
          namedCurve,
        });
        expect(reimported.export({ format: "raw-public" })).toEqual(publicKey.export({ format: "raw-public" }));

        // generateKeyPair's publicKeyEncoding path honors the same option.
        const { publicKey: keygenCompressed } = crypto.generateKeyPairSync("ec", {
          namedCurve,
          publicKeyEncoding: { format: "raw-public", type: "compressed" },
        });
        expect(Buffer.isBuffer(keygenCompressed)).toBe(true);
        expect(keygenCompressed.length).toBe((pubLen - 1) / 2 + 1);
        expect(() =>
          crypto.generateKeyPairSync("ec", {
            namedCurve,
            publicKeyEncoding: { format: "raw-public", type: "garbage" },
          }),
        ).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_VALUE" }));
      });
    }
  });

  it("raw key formats reject unsupported combinations", () => {
    const { publicKey: rsaPub, privateKey: rsaPriv } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    for (const fmt of ["raw-private", "raw-seed"]) {
      expect(() => rsaPriv.export({ format: fmt })).toThrow(
        expect.objectContaining({ code: "ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS" }),
      );
    }
    expect(() => rsaPriv.export({ format: "raw-public" })).toThrow(
      expect.objectContaining({ code: "ERR_INVALID_ARG_VALUE" }),
    );
    expect(() => rsaPub.export({ format: "raw-public" })).toThrow(
      expect.objectContaining({ code: "ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS" }),
    );

    const { privateKey: edPriv } = crypto.generateKeyPairSync("ed25519");
    expect(() => edPriv.export({ format: "raw-seed" })).toThrow(
      expect.objectContaining({ code: "ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS" }),
    );
    expect(() => edPriv.export({ format: "raw-private", passphrase: "x" })).toThrow(
      expect.objectContaining({ code: "ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS" }),
    );

    // Import validation
    expect(() =>
      crypto.createPrivateKey({ key: Buffer.alloc(32), format: "raw-private", asymmetricKeyType: "rsa" }),
    ).toThrow(expect.objectContaining({ code: "ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS" }));
    expect(() =>
      crypto.createPublicKey({ key: Buffer.alloc(32), format: "raw-public", asymmetricKeyType: "ec" }),
    ).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }));
    expect(() =>
      crypto.createPrivateKey({ key: Buffer.alloc(32), format: "raw-public", asymmetricKeyType: "ed25519" }),
    ).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_VALUE" }));
    expect(() =>
      crypto.createPrivateKey({ key: "not a buffer", format: "raw-private", asymmetricKeyType: "ed25519" }),
    ).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }));
    expect(() =>
      crypto.createPrivateKey({
        key: Buffer.alloc(31),
        format: "raw-private",
        asymmetricKeyType: "ec",
        namedCurve: "P-256",
      }),
    ).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_VALUE" }));
    expect(() =>
      crypto.createPrivateKey({
        key: Buffer.alloc(32),
        format: "raw-private",
        asymmetricKeyType: "ec",
        namedCurve: "no-such-curve",
      }),
    ).toThrow(expect.objectContaining({ code: "ERR_CRYPTO_INVALID_CURVE" }));

    // generateKeyPair's encoding path must also reject encryption for raw output.
    expect(() =>
      crypto.generateKeyPairSync("ed25519", {
        privateKeyEncoding: { format: "raw-private", cipher: "aes-128-cbc", passphrase: "secret" },
      }),
    ).toThrow(
      expect.objectContaining({
        code: "ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS",
        message: "The selected key encoding raw format does not support encryption.",
      }),
    );
    expect(() =>
      crypto.generateKeyPairSync("ed25519", {
        privateKeyEncoding: { format: "raw-private", passphrase: "secret" },
      }),
    ).toThrow(expect.objectContaining({ code: "ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS" }));
  });

  it.each(["Ed25519", "ED25519", "X25519", "EC", "ML-DSA-44", "Ml-Dsa-65", "ML-KEM-768", "banana"])(
    "asymmetricKeyType %j is not how a key type is spelled",
    asymmetricKeyType => {
      const invalid = expect.objectContaining({
        name: "TypeError",
        code: "ERR_INVALID_ARG_VALUE",
        message: `Invalid asymmetricKeyType: ${asymmetricKeyType}`,
      });
      const key = Buffer.alloc(32);
      expect(() => crypto.createPublicKey({ key, format: "raw-public", asymmetricKeyType })).toThrow(invalid);
      expect(() => crypto.createPrivateKey({ key, format: "raw-private", asymmetricKeyType })).toThrow(invalid);
      expect(() => crypto.createPrivateKey({ key, format: "raw-seed", asymmetricKeyType })).toThrow(invalid);
    },
  );

  it.each([
    ["an array", name => [name]],
    ["an object with toString()", name => ({ toString: () => name })],
    ["a String object", name => new String(name)],
    ["a symbol", name => Symbol(name)],
  ])("%s is not a format to import, nor a type of raw-public to export", (_, wrap) => {
    const typeError = (code, message) =>
      expect.objectContaining({ name: "TypeError", code, message: expect.stringContaining(message) });
    const ed = crypto.generateKeyPairSync("ed25519").publicKey;
    expect(() => crypto.createPublicKey({ key: ed.export({ format: "jwk" }), format: wrap("jwk") })).toThrow(
      typeError("ERR_INVALID_ARG_TYPE", 'The "key.key" property must be of type string or an instance of'),
    );
    const raw = { key: ed.export({ format: "raw-public" }), asymmetricKeyType: "ed25519" };
    expect(() => crypto.createPublicKey({ ...raw, format: wrap("raw-public") })).toThrow(
      typeError("ERR_INVALID_ARG_VALUE", "format' is invalid. Received "),
    );
    const ec = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey;
    expect(() => ec.export({ format: "raw-public", type: wrap("compressed") })).toThrow(
      typeError("ERR_INVALID_ARG_VALUE", "'options.type' must be one of: 'compressed', 'uncompressed'. Received "),
    );
  });

  it("publicEncrypt is not confused by a buffer detached from an oaepLabel getter", () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const label = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const opts = {
      key: publicKey,
      oaepLabel: label,
      padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
      get passphrase() {
        structuredClone(label.buffer, { transfer: [label.buffer] });
        return undefined;
      },
    };
    const ct = crypto.publicEncrypt(opts, Buffer.from("hello"));
    const pt = crypto.privateDecrypt(
      {
        key: privateKey,
        oaepLabel: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
        padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
      },
      ct,
    );
    expect(pt.toString()).toBe("hello");
  });
});

// Certificate.{verifySpkac,exportPublicKey,exportChallenge} share getArrayBufferOrView,
// which previously threw "ReferenceError: key is not defined" for public/private
// KeyObjects and silently accepted secret ones. Node rejects every KeyObject here.
describe("Certificate spkac argument validation", () => {
  const argTypeMessage =
    'The "spkac" argument must be of type string or an instance of ArrayBuffer, Buffer, TypedArray, or DataView.';
  const keys = () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
    return [publicKey, privateKey, crypto.createSecretKey(Buffer.from("secret"))];
  };

  for (const fn of ["verifySpkac", "exportPublicKey", "exportChallenge"]) {
    it(`Certificate.${fn} rejects KeyObject input with ERR_INVALID_ARG_TYPE`, () => {
      for (const key of keys()) {
        expect(() => crypto.Certificate[fn](key)).toThrow(
          expect.objectContaining({
            name: "TypeError",
            code: "ERR_INVALID_ARG_TYPE",
            message: expect.stringContaining(argTypeMessage),
          }),
        );
      }
    });
  }

  it("Certificate.verifySpkac rejects non-buffer input with node's message", () => {
    expect(() => crypto.Certificate.verifySpkac(42)).toThrow(
      expect.objectContaining({
        name: "TypeError",
        code: "ERR_INVALID_ARG_TYPE",
        message: `${argTypeMessage} Received type number (42)`,
      }),
    );
  });

  it("Certificate.verifySpkac still returns false for a well-typed but invalid spkac", () => {
    expect(crypto.Certificate.verifySpkac(Buffer.from("not a spkac"))).toBe(false);
    expect(new crypto.Certificate().verifySpkac("not a spkac", "utf8")).toBe(false);
  });

  it("an empty spkac gives an empty string, from verifySpkac too", () => {
    expect([
      crypto.Certificate.verifySpkac(Buffer.alloc(0)),
      crypto.Certificate.verifySpkac(""),
      crypto.Certificate.exportPublicKey(""),
      crypto.Certificate.exportChallenge(""),
    ]).toEqual(["", "", "", ""]);
  });

  it("Certificate.exportPublicKey and exportChallenge return Buffers", () => {
    const spkac = readFileSync(join(import.meta.dir, "..", "test", "fixtures", "keys", "rsa_spkac.spkac"));
    const publicKey = crypto.Certificate.exportPublicKey(spkac);
    expect(publicKey).toBeInstanceOf(Buffer);
    expect(crypto.createPublicKey(publicKey).asymmetricKeyType).toBe("rsa");
    expect(crypto.Certificate.exportChallenge(spkac)).toEqual(Buffer.from("this-is-a-challenge"));
  });

  it.concurrent("Certificate.exportChallenge frees the challenge", async () => {
    // 12.5 MiB of challenges go through the measured part.
    await expectRssDeltaBelow(
      [
        "-e",
        `
        const crypto = require("node:crypto");
        const der = (tag, ...parts) => {
          const body = Buffer.concat(parts);
          const length =
            body.length < 128 ? [body.length] : [0x83, body.length >> 16, (body.length >> 8) & 255, body.length & 255];
          return Buffer.concat([Buffer.from([tag, ...length]), body]);
        };
        const spki = crypto
          .generateKeyPairSync("ec", { namedCurve: "P-256" })
          .publicKey.export({ type: "spki", format: "der" });
        const ecdsaWithSha256 = Buffer.from("06082a8648ce3d040302", "hex");
        const spkac = der(
          0x30,
          der(0x30, spki, der(0x16, Buffer.alloc(256 * 1024, "a"))),
          der(0x30, ecdsaWithSha256),
          der(0x03, Buffer.alloc(9)),
        ).toString("base64");
        const run = count => {
          for (let i = 0; i < count; i++) {
            if (crypto.Certificate.exportChallenge(spkac).length !== 256 * 1024) throw new Error("not parsed");
            if (i % 10 === 9) Bun.gc(true);
          }
        };
        run(10);
        const before = process.memoryUsage.rss();
        run(50);
        console.log(JSON.stringify({ deltaMiB: (process.memoryUsage.rss() - before) / 1024 / 1024 }));
      `,
      ],
      { release: 6, debug: 8 },
    );
  });
});

describe("the BoringSSL error queue", () => {
  const [key, iv] = [Buffer.alloc(16, 1), Buffer.alloc(16, 2)];
  const rsaPublicKey = crypto.generateKeyPairSync("rsa", { modulusLength: 1024 }).publicKey;
  const rsa = { name: "RSA-OAEP", hash: "SHA-256" };
  // BoringSSL refuses a BIGNUM of more than BN_MAX_WORDS (INT_MAX / 256) words, 8 bytes short of 64 MiB.
  const tooLongForBignum = Buffer.alloc(64 * 1024 * 1024 + 64, 0xff);
  const modp5 = () => crypto.createDiffieHellman(crypto.getDiffieHellman("modp5").getPrime());

  it.each([
    [
      "scryptSync with invalid parameters",
      () => crypto.scryptSync("password", "salt", 1, { N: 3 }),
      { code: "ERR_CRYPTO_INVALID_SCRYPT_PARAMS" },
    ],
    [
      "scrypt with invalid parameters",
      () => util.promisify(crypto.scrypt)("password", "salt", 1, { N: 3 }),
      { code: "ERR_CRYPTO_INVALID_SCRYPT_PARAMS" },
    ],
    [
      "tls.createSecureContext with a bad cert",
      () => tls.createSecureContext({ cert: "garbage" }),
      { code: "ERR_OSSL_PEM_NO_START_LINE" },
    ],
    [
      "tls.createSecureContext with a bad crl",
      () => tls.createSecureContext({ crl: "garbage" }),
      { code: "ERR_CRYPTO_OPERATION_FAILED" },
    ],
    [
      "createECDH with a curve BoringSSL lacks",
      () => crypto.createECDH("secp256k1"),
      { code: "ERR_CRYPTO_OPERATION_FAILED" },
    ],
    [
      "ecdh.getPublicKey in a format BoringSSL lacks",
      () => {
        const ecdh = crypto.createECDH("prime256v1");
        ecdh.generateKeys();
        ecdh.getPublicKey(null, "hybrid");
      },
      { code: "ERR_CRYPTO_OPERATION_FAILED" },
    ],
    [
      "ecdh.setPrivateKey with an oversized key",
      () => crypto.createECDH("prime256v1").setPrivateKey(tooLongForBignum),
      { code: "ERR_CRYPTO_OPERATION_FAILED" },
    ],
    [
      "dh.computeSecret with an oversized key",
      () => modp5().computeSecret(tooLongForBignum),
      { code: "ERR_INVALID_ARG_VALUE" },
    ],
    [
      "dh.setPublicKey with an oversized key",
      () => modp5().setPublicKey(tooLongForBignum),
      { code: "ERR_INVALID_ARG_VALUE" },
    ],
    [
      "dh.setPrivateKey with an oversized key",
      () => modp5().setPrivateKey(tooLongForBignum),
      { code: "ERR_INVALID_ARG_VALUE" },
    ],
    [
      "generateKeyPair with an oversized prime",
      () => util.promisify(crypto.generateKeyPair)("dh", { prime: tooLongForBignum }),
      { code: "ERR_OUT_OF_RANGE" },
    ],
    [
      "serializing a public key BoringSSL cannot encode",
      () => serialize(crypto.generateKeyPairSync("dh", { group: "modp5" }).publicKey),
      { name: "DataCloneError" },
    ],
    [
      "serializing a private key BoringSSL cannot encode",
      () => serialize(crypto.generateKeyPairSync("dh", { group: "modp5" }).privateKey),
      { name: "DataCloneError" },
    ],
    [
      "exporting a key BoringSSL cannot encode",
      () => crypto.generateKeyPairSync("dh", { group: "modp5" }).publicKey.export({ type: "spki", format: "der" }),
      { code: "ERR_OSSL_EVP_UNSUPPORTED_ALGORITHM" },
    ],
    [
      "toCryptoKey of a key BoringSSL cannot encode",
      () =>
        crypto
          .generateKeyPairSync("dh", { group: "modp5" })
          .publicKey.toCryptoKey({ name: "ECDH", namedCurve: "P-256" }, true, []),
      { name: "DataError" },
    ],
    [
      "getCipherInfo with an impossible key length",
      () => crypto.getCipherInfo("aes-128-gcm", { keyLength: 5 }),
      { returns: undefined },
    ],
    [
      "subtle.importKey of a malformed spki",
      () => crypto.subtle.importKey("spki", Buffer.alloc(16), rsa, true, ["encrypt"]),
      { name: "DataError" },
    ],
    [
      "subtle.unwrapKey of a malformed spki",
      async () => {
        const aes = await crypto.subtle.importKey("raw", key, "AES-CBC", false, ["encrypt", "unwrapKey"]);
        const wrapped = await crypto.subtle.encrypt({ name: "AES-CBC", iv }, aes, Buffer.alloc(16));
        return crypto.subtle.unwrapKey("spki", wrapped, aes, { name: "AES-CBC", iv }, rsa, true, ["encrypt"]);
      },
      { name: "DataError" },
    ],
    [
      "subtle.generateKey of a tiny RSA key",
      () =>
        crypto.subtle.generateKey({ ...rsa, modulusLength: 8, publicExponent: new Uint8Array([1, 0, 1]) }, true, [
          "encrypt",
        ]),
      { name: "OperationError" },
    ],
  ])("is empty after %s", async (_, fail, expected) => {
    takeBoringSSLErrorQueueForTesting();
    if ("returns" in expected) expect(fail()).toBe(expected.returns);
    else await expect((async () => fail())()).rejects.toMatchObject(expected);
    expect(takeBoringSSLErrorQueueForTesting()).toEqual([]);
  });

  const outcome = async fail => {
    try {
      return await fail();
    } catch (e) {
      return { code: e.code, message: e.message, opensslErrorStack: e.opensslErrorStack };
    }
  };
  const tinyRsaKeyPair = () => util.promisify(crypto.generateKeyPair)("rsa", { modulusLength: 64 });

  it.each([
    [
      "decipher.final",
      () => {
        const decipher = crypto.createDecipheriv("aes-128-cbc", key, iv);
        decipher.update(Buffer.alloc(32, 3));
        decipher.final();
      },
    ],
    ["createHash", () => crypto.createHash("no-such-digest")],
    ["createDiffieHellman", () => crypto.createDiffieHellman(1)],
    ["generateKeyPairSync", () => crypto.generateKeyPairSync("rsa", { modulusLength: 64 })],
    ["generateKeyPair", tinyRsaKeyPair],
    ["publicEncrypt", () => crypto.publicEncrypt(rsaPublicKey, Buffer.alloc(4096))],
    ["an HMAC Bun.CryptoHasher", () => new Bun.CryptoHasher("sha256", "key").update("data").digest("hex")],
    ["an HMAC Bun.CryptoHasher of an unsupported algorithm", () => new Bun.CryptoHasher("shake128", "key")],
  ])("does not lend %s an earlier failure", async (_, fail) => {
    takeBoringSSLErrorQueueForTesting();
    const expected = await outcome(fail);
    putBoringSSLErrorForTesting();
    expect(await outcome(fail)).toEqual(expected);
  });

  it("does not lend a job's callback a failure from while the job ran", async () => {
    takeBoringSSLErrorQueueForTesting();
    const expected = await outcome(tinyRsaKeyPair);
    expect(
      await outcome(() => {
        const pending = tinyRsaKeyPair();
        putBoringSSLErrorForTesting();
        return pending;
      }),
    ).toEqual(expected);
  });

  it("does not lend a job an earlier failure on its work pool thread", async () => {
    const codes = async () =>
      new Set(
        await Promise.all(
          Array.from({ length: 32 }, () =>
            tinyRsaKeyPair().then(
              () => "generated",
              e => e.code,
            ),
          ),
        ),
      );
    const expected = await codes();
    expect(expected.size).toBe(1);
    const aes = await crypto.subtle.importKey("raw", key, "AES-CBC", false, ["decrypt"]);
    const decrypted = await Promise.allSettled(
      Array.from({ length: 128 }, () => crypto.subtle.decrypt({ name: "AES-CBC", iv }, aes, Buffer.alloc(32, 3))),
    );
    expect(new Set(decrypted.map(result => result.status))).toEqual(new Set(["rejected"]));
    expect(await codes()).toEqual(expected);
  });

  it("is reported as opensslErrorStack, newest first", () => {
    const pem = readFileSync(join(import.meta.dir, "fixtures", "rsa_private_encrypted.pem"), "ascii");
    expect(() => crypto.createPrivateKey({ key: pem, passphrase: "wrong" })).toThrow(
      expect.objectContaining({
        code: "ERR_OSSL_BAD_DECRYPT",
        opensslErrorStack: [
          "error:09000065:PEM routines:OPENSSL_internal:BAD_DECRYPT",
          "error:1e000065:Cipher functions:OPENSSL_internal:BAD_DECRYPT",
        ],
      }),
    );
  });

  it("gives its oldest entry's code to an error that has none of its own", async () => {
    const garbage = { key: Buffer.alloc(10, 0xab), format: "der", type: "spki" };
    expect(await outcome(() => crypto.createPublicKey(garbage))).toEqual({
      code: "ERR_OSSL_EVP_DECODE_ERROR",
      message: "Failed to read asymmetric key",
      opensslErrorStack: ["error:06000066:public key routines:OPENSSL_internal:DECODE_ERROR"],
    });
  });

  it("is not reported by tls.setDefaultCACertificates", async () => {
    const malformed = "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----";
    expect(await outcome(() => tls.setDefaultCACertificates([malformed]))).toEqual({
      code: "ERR_OSSL_PEM_ASN.1_ENCODING_ROUTINES",
      message: "error:0900000c:PEM routines:OPENSSL_internal:ASN.1 encoding routines",
      opensslErrorStack: undefined,
    });
  });
});

describe.each([
  ["an ArrayBuffer", bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)],
  [
    "a SharedArrayBuffer",
    bytes => {
      const shared = new SharedArrayBuffer(bytes.length);
      new Uint8Array(shared).set(bytes);
      return shared;
    },
  ],
])("%s is taken", (_, wrap) => {
  it("by DiffieHellman", () => {
    const peer = crypto.createDiffieHellman(64);
    peer.generateKeys();
    const dh = crypto.createDiffieHellman(wrap(peer.getPrime()), wrap(peer.getGenerator()));
    expect([dh.getPrime(), dh.getGenerator()]).toEqual([peer.getPrime(), peer.getGenerator()]);
    dh.generateKeys();
    expect(dh.computeSecret(wrap(peer.getPublicKey()))).toEqual(peer.computeSecret(dh.getPublicKey()));
    dh.setPublicKey(wrap(peer.getPublicKey()));
    dh.setPrivateKey(wrap(peer.getPrivateKey()));
    expect([dh.getPublicKey(), dh.getPrivateKey()]).toEqual([peer.getPublicKey(), peer.getPrivateKey()]);
  });

  it("by ECDH", () => {
    const peer = crypto.createECDH("prime256v1");
    peer.generateKeys();
    const ecdh = crypto.createECDH("prime256v1");
    ecdh.generateKeys();
    expect(ecdh.computeSecret(wrap(peer.getPublicKey()))).toEqual(peer.computeSecret(ecdh.getPublicKey()));
    ecdh.setPrivateKey(wrap(peer.getPrivateKey()));
    expect(ecdh.getPublicKey()).toEqual(peer.getPublicKey());
    expect(crypto.ECDH.convertKey(wrap(peer.getPublicKey()), "prime256v1", undefined, undefined, "compressed")).toEqual(
      peer.getPublicKey(null, "compressed"),
    );
  });

  it("by generatePrime and checkPrime", () => {
    const prime = crypto.generatePrimeSync(32, {
      add: wrap(Buffer.from([8])),
      rem: wrap(Buffer.from([3])),
      bigint: true,
    });
    expect(prime % 8n).toBe(3n);
    expect(crypto.checkPrimeSync(wrap(Buffer.from([7])))).toBe(true);
  });

  it("by a cipher, except for update()", () => {
    const [key, iv, aad, data] = [Buffer.alloc(16, 1), Buffer.alloc(12, 2), Buffer.alloc(4, 3), Buffer.alloc(8, 4)];
    const expected = crypto.createCipheriv("aes-128-gcm", key, iv).setAAD(aad);
    const cipher = crypto.createCipheriv("aes-128-gcm", wrap(key), wrap(iv)).setAAD(wrap(aad));
    const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
    expect(encrypted).toEqual(Buffer.concat([expected.update(data), expected.final()]));
    expect(cipher.getAuthTag()).toEqual(expected.getAuthTag());
    const decipher = crypto.createDecipheriv("aes-128-gcm", key, iv).setAAD(aad).setAuthTag(wrap(cipher.getAuthTag()));
    expect(Buffer.concat([decipher.update(encrypted), decipher.final()])).toEqual(data);

    expect(() => crypto.createCipheriv("aes-128-gcm", key, iv).update(wrap(data))).toThrow(
      expect.objectContaining({
        code: "ERR_INVALID_ARG_TYPE",
        message: expect.stringContaining(
          'The "data" argument must be of type string or an instance of Buffer, TypedArray, or DataView.',
        ),
      }),
    );
  });

  it("as a signature and as a passphrase", () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
    const data = Buffer.from("data");
    expect(crypto.verify(null, data, publicKey, wrap(crypto.sign(null, data, privateKey)))).toBe(true);

    const ec = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
    const signature = crypto.sign("sha256", data, ec.privateKey);
    expect(crypto.createVerify("sha256").update(data).verify(ec.publicKey, wrap(signature))).toBe(true);

    const passphrase = wrap(Buffer.from("secret"));
    const pem = privateKey.export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase });
    expect(crypto.createPrivateKey({ key: pem, passphrase }).equals(privateKey)).toBe(true);
    expect(crypto.createPrivateKey({ key: pem, passphrase: "secret" }).equals(privateKey)).toBe(true);
  });
});

describe("encodings of DiffieHellman and ECDH", () => {
  const dh = crypto.createDiffieHellman(64);
  dh.generateKeys();
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();

  it.each([
    ["dh.generateKeys", () => dh.generateKeys("nope")],
    ["dh.getPrime", () => dh.getPrime("nope")],
    ["dh.getGenerator", () => dh.getGenerator("nope")],
    ["dh.getPublicKey", () => dh.getPublicKey("nope")],
    ["dh.getPrivateKey", () => dh.getPrivateKey("nope")],
    ["dh.computeSecret", () => dh.computeSecret(dh.getPublicKey(), null, "nope")],
    ["ecdh.generateKeys", () => ecdh.generateKeys("nope")],
    ["ecdh.getPublicKey", () => ecdh.getPublicKey("nope")],
    ["ecdh.getPrivateKey", () => ecdh.getPrivateKey("nope")],
    ["ecdh.computeSecret", () => ecdh.computeSecret(ecdh.getPublicKey(), null, "nope")],
    ["ECDH.convertKey", () => crypto.ECDH.convertKey(ecdh.getPublicKey(), "prime256v1", undefined, "nope")],
  ])("%s refuses an output encoding it does not know", (_, call) => {
    expect(call).toThrow(expect.objectContaining({ code: "ERR_UNKNOWN_ENCODING", message: "Unknown encoding: nope" }));
  });

  it("anything falsy, and 'buffer', ask for a Buffer", () => {
    for (const encoding of [undefined, null, "", 0, false, "buffer"]) {
      expect(dh.getGenerator(encoding)).toEqual(Buffer.from([2]));
    }
    expect(dh.getGenerator("HEX")).toBe("02");
    expect(() => dh.getGenerator(5)).toThrow(expect.objectContaining({ code: "ERR_UNKNOWN_ENCODING" }));
  });

  it("a hex string of odd length loses its last digit, like Buffer.from()", () => {
    const other = crypto.createDiffieHellman(dh.getPrime());
    other.setPublicKey("abc", "hex");
    other.setPrivateKey("123", "hex");
    expect([other.getPublicKey("hex"), other.getPrivateKey("hex")]).toEqual(["ab", "12"]);
    expect(dh.computeSecret("abc", "hex")).toEqual(dh.computeSecret("ab", "hex"));

    // update() checks it first.
    expect(() => crypto.createCipheriv("aes-128-ctr", Buffer.alloc(16), Buffer.alloc(16)).update("abc", "hex")).toThrow(
      expect.objectContaining({ code: "ERR_INVALID_ARG_VALUE" }),
    );
  });
});

it("dh.computeSecret() says whether the other key is too small or too large", () => {
  const dh = crypto.createDiffieHellman(64);
  dh.generateKeys();
  const p = BigInt("0x" + dh.getPrime("hex"));
  const outcome = n => {
    try {
      return dh.computeSecret(n.toString(16).padStart(16, "0"), "hex").length;
    } catch (e) {
      return `${e.name} ${e.code}: ${e.message}`;
    }
  };
  const tooSmall = "RangeError ERR_CRYPTO_INVALID_KEYLEN: Supplied key is too small";
  const tooLarge = "RangeError ERR_CRYPTO_INVALID_KEYLEN: Supplied key is too large";
  expect([0n, 1n, 2n, p - 2n, p - 1n, p].map(outcome)).toEqual([tooSmall, tooSmall, 8, 8, tooLarge, tooLarge]);
});

it.each(["7", ""])("checkPrime(%j) does not take a string", candidate => {
  const error = expect.objectContaining({
    code: "ERR_INVALID_ARG_TYPE",
    message: expect.stringContaining(
      'The "candidate" argument must be of type bigint or an instance of ArrayBuffer, TypedArray, Buffer, or DataView.',
    ),
  });
  expect(() => crypto.checkPrimeSync(candidate)).toThrow(error);
  expect(() => crypto.checkPrime(candidate, () => {})).toThrow(error);
});

describe("Sign and Verify", () => {
  const data = Buffer.from("data");
  const rsa = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const ec = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const ed = crypto.generateKeyPairSync("ed25519");
  const rsaSignature = crypto.sign("sha256", data, rsa.privateKey);
  const verifier = () => crypto.createVerify("sha256").update(data);

  it("can be used once", () => {
    const notInitialised = expect.objectContaining({ code: "ERR_CRYPTO_INVALID_STATE", message: "Not initialised" });
    const sign = crypto.createSign("sha256").update(data);
    sign.sign(rsa.privateKey);
    expect(() => sign.sign(rsa.privateKey)).toThrow(notInitialised);
    expect(() => sign.update(data)).toThrow(notInitialised);
    const verify = verifier();
    expect(verify.verify(rsa.publicKey, rsaSignature)).toBe(true);
    expect(() => verify.verify(rsa.publicKey, rsaSignature)).toThrow(notInitialised);
    expect(() => verify.update(data)).toThrow(notInitialised);
  });

  it("do not take a key that signs the message itself", () => {
    const unsupported = expect.objectContaining({
      code: "ERR_CRYPTO_UNSUPPORTED_OPERATION",
      message: "Unsupported crypto operation",
    });
    expect(() => crypto.createSign("sha256").update(data).sign(ed.privateKey)).toThrow(unsupported);
    expect(() => verifier().verify(ed.publicKey, Buffer.alloc(64))).toThrow(unsupported);
  });

  it("report what is wrong in Node's order", () => {
    const invalidValue = expect.objectContaining({ code: "ERR_INVALID_ARG_VALUE" });
    const unsupported = expect.objectContaining({ code: "ERR_CRYPTO_UNSUPPORTED_OPERATION" });
    // The options come before the kind of key.
    for (const options of [{ padding: "x" }, { saltLength: "x" }, { dsaEncoding: "x" }]) {
      expect(() => verifier().verify({ key: ed.publicKey, ...options }, Buffer.alloc(64))).toThrow(invalidValue);
      expect(() =>
        crypto
          .createSign("sha256")
          .update(data)
          .sign({ key: ed.privateKey, ...options }),
      ).toThrow(invalidValue);
    }
    // The kind of key comes before whether the object was used.
    const sign = crypto.createSign("sha256").update(data);
    sign.sign(rsa.privateKey);
    expect(() => sign.sign(ed.privateKey)).toThrow(unsupported);
    const verify = verifier();
    verify.verify(rsa.publicKey, rsaSignature);
    expect(() => verify.verify(ed.publicKey, Buffer.alloc(64))).toThrow(unsupported);
  });

  it("sign() refuses an output encoding it does not know", () => {
    expect(() => crypto.createSign("sha256").update(data).sign(rsa.privateKey, "nope")).toThrow(
      expect.objectContaining({ code: "ERR_UNKNOWN_ENCODING", message: "Unknown encoding: nope" }),
    );
    expect(crypto.createSign("sha256").update(data).sign(rsa.privateKey, "hex")).toBe(rsaSignature.toString("hex"));
  });

  it("sign() reports why BoringSSL did not sign", () => {
    const options = { key: rsa.privateKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 9999 };
    expect(() => crypto.createSign("sha256").update(data).sign(options)).toThrow(
      expect.objectContaining({ name: "Error", code: "ERR_OSSL_RSA_DATA_TOO_LARGE_FOR_KEY_SIZE" }),
    );
  });

  it.each([
    ["an unknown padding", { padding: 99 }],
    ["no padding", { padding: crypto.constants.RSA_NO_PADDING }],
    ["a negative salt length", { padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: -5 }],
  ])("verify() is false with %s", (_, options) => {
    expect(verifier().verify({ key: rsa.publicKey, ...options }, rsaSignature)).toBe(false);
  });

  it.each(["md5", "ripemd160", "sha512-256", "sha3-256", "blake2b512"])(
    "throw for an EC key with %s, which BoringSSL has no ECDSA for",
    digest => {
      const invalidDigest = expect.objectContaining({ name: "Error", code: "ERR_OSSL_EVP_INVALID_DIGEST_TYPE" });
      expect(() => crypto.createSign(digest).update(data).sign(ec.privateKey)).toThrow(invalidDigest);
      expect(() => crypto.createVerify(digest).update(data).verify(ec.publicKey, Buffer.alloc(64))).toThrow(
        invalidDigest,
      );
    },
  );

  it("sign() returns a Buffer on an ArrayBuffer of its own length", () => {
    // The DER of a P-521 signature is always shorter than the most that BoringSSL allows for.
    const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-521" });
    const signature = crypto.createSign("sha256").update(data).sign(privateKey);
    expect(signature.buffer.byteLength).toBe(signature.length);
  });

  it("verify() throws for an ieee-p1363 signature of the wrong length", () => {
    const key = { key: ec.publicKey, dsaEncoding: "ieee-p1363" };
    const signature = crypto.sign("sha256", data, { key: ec.privateKey, dsaEncoding: "ieee-p1363" });
    expect(verifier().verify(key, signature)).toBe(true);
    for (const malformed of [signature.subarray(1), Buffer.alloc(0), Buffer.concat([signature, Buffer.alloc(1)])]) {
      expect(() => verifier().verify(key, malformed)).toThrow(
        expect.objectContaining({ code: "ERR_CRYPTO_OPERATION_FAILED", message: "Malformed signature" }),
      );
    }
  });

  it("read dsaEncoding from any object", () => {
    class Options {
      dsaEncoding = "ieee-p1363";
      constructor(key) {
        this.key = key;
      }
    }
    for (const wrap of [key => new Proxy({ key, dsaEncoding: "ieee-p1363" }, {}), key => new Options(key)]) {
      const signature = crypto.sign("sha256", data, wrap(ec.privateKey));
      expect(signature).toHaveLength(64);
      expect(crypto.createSign("sha256").update(data).sign(wrap(ec.privateKey))).toHaveLength(64);
      expect(crypto.verify("sha256", data, wrap(ec.publicKey), signature)).toBe(true);
      expect(verifier().verify(wrap(ec.publicKey), signature)).toBe(true);
    }
  });
});

describe("an input encoding", () => {
  const cipher = () => crypto.createCipheriv("aes-128-ctr", Buffer.alloc(16), Buffer.alloc(16));

  it.each(["nope", 5, "buffer", "", undefined])("of %j is UTF-8 in cipher.update()", encoding => {
    expect(cipher().update("h\u00e9", encoding)).toEqual(cipher().update(Buffer.from("h\u00e9")));
  });

  it.each([5, {}, true])("of %j, which is not a string, is UTF-8 where Buffer.from() reads the string", encoding => {
    const dh = crypto.getDiffieHellman("modp14");
    dh.generateKeys();
    expect(dh.computeSecret("abcd", encoding)).toEqual(dh.computeSecret(Buffer.from("abcd")));
    const { publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
    expect(crypto.createVerify("sha256").update("x").verify(publicKey, "signature", encoding)).toBe(false);
  });

  it.each(["BUFFER", "Buffer", "nope"])("of %j is not known where Buffer.from() reads the string", encoding => {
    const unknown = expect.objectContaining({ name: "TypeError", code: "ERR_UNKNOWN_ENCODING" });
    const dh = crypto.getDiffieHellman("modp14");
    dh.generateKeys();
    expect(() => dh.computeSecret("abcd", encoding)).toThrow(unknown);
    expect(() => crypto.createECDH("prime256v1").setPrivateKey("abcd", encoding)).toThrow(unknown);
    const { publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
    expect(() => crypto.createVerify("sha256").update("x").verify(publicKey, "signature", encoding)).toThrow(unknown);
    const iv = Buffer.alloc(12);
    expect(() => crypto.createCipheriv("aes-128-gcm", Buffer.alloc(16), iv).setAAD("abcd", { encoding })).toThrow(
      unknown,
    );
    expect(() => crypto.createDecipheriv("aes-128-gcm", Buffer.alloc(16), iv).setAuthTag("abcd", encoding)).toThrow(
      unknown,
    );
    expect(dh.computeSecret("abcd", "buffer")).toEqual(dh.computeSecret(Buffer.from("abcd")));
  });

  const times = (text, count) => Buffer.alloc(Buffer.byteLength(text) * count, text).toString();
  const texts = ["", "ab", "abcd\u00e9f", "ab\u4f60c", "a\ud800", times("ab", 3000), times("\u00e9a", 3000)];
  texts.push("\udc00" + times("\u4f60", 2046) + "\ud83d\ude00" + times("\u4f60", 2046) + "\ud83d\ude00x");
  const stored = {
    "in one piece": text => text,
    "in two pieces": text => text.slice(0, text.length >> 1) + text.slice(text.length >> 1),
    "in a part of a string": text => ["x", text, "y"].join("").slice(1, -1),
    "in a part of a 16-bit string": text => ["\u4f60", text, "y"].join("").slice(1, -1),
  };
  const readers = {
    hash: (...data) =>
      crypto
        .createHash("sha1")
        .update(...data)
        .digest("hex"),
    shake: (...data) =>
      crypto
        .createHash("shake128", { outputLength: 16 })
        .update(...data)
        .digest("hex"),
    hmac: (...data) =>
      crypto
        .createHmac("sha1", "key")
        .update(...data)
        .digest("hex"),
    hmacKey: (key, encoding) => crypto.createHmac("sha1", key, { encoding }).digest("hex"),
    cipher: (...data) =>
      cipher()
        .update(...data)
        .toString("hex"),
    secret: (...data) =>
      crypto
        .createSecretKey(...data)
        .export()
        .toString("hex"),
    aad(data, encoding) {
      const gcm = crypto.createCipheriv("aes-128-gcm", Buffer.alloc(16), Buffer.alloc(12));
      gcm.setAAD(data, { encoding }).final();
      return gcm.getAuthTag().toString("hex");
    },
  };
  describe.each(["utf8", "UTF-8", "latin1", "ascii", "utf16le", "hex", "base64", "base64url"])("of %j", encoding => {
    it.each(Object.keys(stored))("reads a string %s as Buffer.from() does", how => {
      for (const read of Object.values(readers)) {
        expect(texts.map(text => read(stored[how](text), encoding))).toEqual(
          texts.map(text => read(Buffer.from(text, encoding))),
        );
      }
    });
  });
});

describe("crypto.diffieHellman()", () => {
  const alice = crypto.generateKeyPairSync("x25519");
  const bob = crypto.generateKeyPairSync("x25519");
  const secret = crypto.diffieHellman({ privateKey: alice.privateKey, publicKey: bob.publicKey });

  it.each([
    ["PEM", { type: "pkcs8", format: "pem" }, { type: "spki", format: "pem" }],
    ["DER", { type: "pkcs8", format: "der" }, { type: "spki", format: "der" }],
    ["JWK", { format: "jwk" }, { format: "jwk" }],
  ])("takes keys as %s", async (_, privateEncoding, publicEncoding) => {
    const options = {
      privateKey: { key: alice.privateKey.export(privateEncoding), ...privateEncoding },
      publicKey: { key: bob.publicKey.export(publicEncoding), ...publicEncoding },
    };
    expect(crypto.diffieHellman(options)).toEqual(secret);
    expect(crypto.diffieHellman({ ...options, publicKey: bob.publicKey })).toEqual(secret);
    expect(crypto.diffieHellman({ ...options, privateKey: alice.privateKey })).toEqual(secret);
    expect(await util.promisify(crypto.diffieHellman)(options)).toEqual(secret);
  });

  it("takes a PEM string, and a passphrase", () => {
    const pem = alice.privateKey.export({ type: "pkcs8", format: "pem" });
    expect(crypto.diffieHellman({ privateKey: pem, publicKey: bob.publicKey })).toEqual(secret);
    const encrypted = alice.privateKey.export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: "x" });
    const privateKey = { key: encrypted, passphrase: "x" };
    expect(crypto.diffieHellman({ privateKey, publicKey: bob.publicKey })).toEqual(secret);
  });

  it("names the option and the kinds of key in its errors", () => {
    const ec = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
    const ed = crypto.generateKeyPairSync("ed25519");
    expect(() => crypto.diffieHellman({ privateKey: alice.privateKey, publicKey: ec.publicKey })).toThrow(
      expect.objectContaining({
        code: "ERR_CRYPTO_INCOMPATIBLE_KEY",
        message: "Incompatible key types for Diffie-Hellman: x25519 and ec",
      }),
    );
    expect(() => crypto.diffieHellman(ed)).toThrow(
      expect.objectContaining({
        code: "ERR_CRYPTO_INCOMPATIBLE_KEY",
        message: "Incompatible key types for Diffie-Hellman: ed25519 and ed25519",
      }),
    );
    expect(() => crypto.diffieHellman({ privateKey: alice.privateKey, publicKey: 5 })).toThrow(
      expect.objectContaining({
        code: "ERR_INVALID_ARG_TYPE",
        message: expect.stringContaining('The "options.publicKey" property must be of type string or an instance of'),
      }),
    );
    expect(() => crypto.diffieHellman({ privateKey: { key: 5 }, publicKey: bob.publicKey })).toThrow(
      expect.objectContaining({
        code: "ERR_INVALID_ARG_TYPE",
        message: expect.stringContaining(
          'The "options.privateKey.key" property must be of type string or an instance of',
        ),
      }),
    );
    expect(() => crypto.diffieHellman({ privateKey: null, publicKey: bob.publicKey })).toThrow(
      expect.objectContaining({ code: "ERR_INVALID_ARG_VALUE" }),
    );
  });

  it("names the option in an error about a JWK or a raw key", () => {
    const raw = bob.publicKey.export({ format: "raw-public" });
    const withPublicKey = publicKey => () => crypto.diffieHellman({ privateKey: alice.privateKey, publicKey });
    const withPrivateKey = privateKey => () => crypto.diffieHellman({ privateKey, publicKey: bob.publicKey });
    const error = (code, message) => expect.objectContaining({ name: "TypeError", code, message });

    for (const [key, received] of [
      [5, "Received type number (5)"],
      [[], "Received an instance of Array"],
      [null, "Received null"],
    ]) {
      expect(withPublicKey({ key, format: "jwk" })).toThrow(
        error("ERR_INVALID_ARG_TYPE", `The "options.publicKey.key" property must be of type object. ${received}`),
      );
    }
    expect(withPrivateKey({ key: "x", format: "jwk" })).toThrow(
      error(
        "ERR_INVALID_ARG_TYPE",
        `The "options.privateKey.key" property must be of type object. Received type string ('x')`,
      ),
    );
    expect(withPrivateKey({ key: raw, format: "raw-public", asymmetricKeyType: "x25519" })).toThrow(
      error("ERR_INVALID_ARG_VALUE", "The property 'options.privateKey.format' is invalid. Received 'raw-public'"),
    );
    expect(withPublicKey({ key: raw, format: "raw-public" })).toThrow(
      error(
        "ERR_INVALID_ARG_TYPE",
        'The "options.publicKey.asymmetricKeyType" property must be of type string. Received undefined',
      ),
    );
    expect(withPublicKey({ key: raw, format: "raw-public", asymmetricKeyType: "ec" })).toThrow(
      error(
        "ERR_INVALID_ARG_TYPE",
        'The "options.publicKey.namedCurve" property must be of type string. Received undefined',
      ),
    );
    expect(withPublicKey({ key: raw, format: "raw-public", asymmetricKeyType: "x25519" })()).toEqual(secret);

    // Elsewhere the key is the argument `key`.
    expect(() => crypto.createPublicKey({ key: 5, format: "jwk" })).toThrow(
      error("ERR_INVALID_ARG_TYPE", 'The "key.key" property must be of type object. Received type number (5)'),
    );
  });
});

describe("as in Node.js v26.12", () => {
  const error = (name, code, message) => expect.objectContaining({ name, code, ...(message && { message }) });
  const fixture = name => readFileSync(join(import.meta.dir, "..", "test", "fixtures", "keys", name), "ascii");
  const zeros = Buffer.alloc(16);
  const data = Buffer.from("data");

  describe("hashes and ciphers", () => {
    it.each([
      ["Hash", () => crypto.createHash("sha256")],
      ["Hmac", () => crypto.createHmac("sha256", "key")],
    ])("a %s stream takes hex of an odd length", (_, make) => {
      expect(make().end("abc", "hex").read()).toEqual(make().update(Buffer.of(0xab)).digest());
    });

    it("a Cipheriv stream takes hex of an odd length", () => {
      expect(crypto.createCipheriv("aes-128-ctr", zeros, zeros).end("abc", "hex").read()).toHaveLength(1);
    });

    it("a flushed stream without output can be copied", () => {
      const hash = crypto.createHash("shake128", { outputLength: 0 }).end("a");
      hash.read();
      expect([hash.copy({ outputLength: 4 }).digest("hex"), hash.digest("hex")]).toEqual(["85c8de88", ""]);
    });

    it("the IV is checked before ctsMode", () => {
      expect(() => crypto.createCipheriv("aes-128-cbc", zeros, "", { ctsMode: "CS1" })).toThrow(
        error("TypeError", "ERR_CRYPTO_INVALID_IV"),
      );
    });

    it("the padding is not a BigInt", () => {
      expect(() => crypto.publicEncrypt({ key: fixture("rsa_public.pem"), padding: 4n }, data)).toThrow(TypeError);
    });

    it.each([0, 1, 8191, 8192, 8193, 8194, 100_000])("GCM decrypts %p bytes", length => {
      const plain = Buffer.alloc(length, "abc");
      const cipher = crypto.createCipheriv("aes-128-gcm", zeros, zeros);
      const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
      const decipher = crypto.createDecipheriv("aes-128-gcm", zeros, zeros).setAuthTag(cipher.getAuthTag());
      const parts = [
        decipher.update(encrypted.subarray(0, 1)),
        decipher.update(encrypted.subarray(1)),
        decipher.final(),
      ];
      expect(Buffer.concat(parts).equals(plain)).toBe(true);
    });

    it.each([0, 1, 8191, 8192, 8193, 8194, 100_000])("SHAKE takes a buffer of %p bytes", length => {
      const text = Buffer.alloc(length, "abc");
      expect(crypto.createHash("shake128").update(text).digest("hex")).toBe(crypto.hash("shake128", text));
    });

    it.each(["functionName", "customization"])("the type of options.%s is checked", name => {
      expect(() => crypto.createHash("sha256", { [name]: 1 })).toThrow(error("TypeError", "ERR_INVALID_ARG_TYPE"));
      expect(() => crypto.hash("sha256", "", { [name]: 1 })).toThrow(error("TypeError", "ERR_INVALID_ARG_TYPE"));
    });

    it("the second digest of an Hmac is a string for any encoding", () => {
      const hmac = crypto.createHmac("sha256", "key");
      hmac.digest();
      expect([hmac.digest("bad"), hmac.digest({ toString: () => "hex" })]).toEqual(["", ""]);
    });

    it("bf-ecb has no IV", () => {
      expect(crypto.getCipherInfo("bf-ecb").ivLength).toBeUndefined();
      for (const iv of [null, "", Buffer.alloc(8)]) {
        const cipher = crypto.createCipheriv("bf-ecb", Buffer.alloc(8), iv).setAutoPadding(false);
        expect(cipher.update(Buffer.alloc(8), undefined, "hex") + cipher.final("hex")).toBe("4ef997456198dd78");
      }
    });

    it.each([1.5, NaN, Infinity, 2 ** 31, -(2 ** 31) - 1])("getCipherInfo(%p) is undefined", nid => {
      expect(crypto.getCipherInfo(nid)).toBeUndefined();
    });

    it.each([2 ** 31, 2 ** 32 - 2])("authTagLength %p is named in full", authTagLength => {
      expect(() => crypto.createCipheriv("aes-128-gcm", zeros, zeros, { authTagLength })).toThrow(
        error("TypeError", "ERR_CRYPTO_INVALID_AUTH_TAG", `Invalid authentication tag length: ${authTagLength}`),
      );
    });

    it.each(["ctsMode", "xtsStandard"])("options.%s is not ignored", name => {
      const value = name === "ctsMode" ? "CS1" : "IEEE";
      expect(() => crypto.createCipheriv("aes-128-cbc", zeros, zeros, { [name]: value })).toThrow(
        error("Error", "ERR_CRYPTO_UNSUPPORTED_OPERATION", `aes-128-cbc does not support the ${name} option`),
      );
    });

    it.each(["ED448", "X448"])("there is no curve %s", namedCurve => {
      expect(() => crypto.generateKeyPairSync("ec", { namedCurve })).toThrow(
        error("Error", "ERR_OSSL_EVP_UNSUPPORTED_ALGORITHM"),
      );
    });

    it("hkdf() checks the callback before it looks the digest up", () => {
      expect(() => crypto.hkdf("nope", "a", "", "", 10)).toThrow(error("TypeError", "ERR_INVALID_ARG_TYPE"));
    });
  });

  describe("generatePrime()", () => {
    // In a process of its own, since a search that does not end cannot be stopped.
    async function generate(bits, options) {
      const script = `
        const crypto = require("node:crypto"), options = ${typeof options === "string" ? options : Bun.inspect(options)};
        try {
          const prime = crypto.generatePrimeSync(${bits}, { ...options, bigint: true });
          const isPrime = crypto.checkPrimeSync(prime) && (!options.safe || crypto.checkPrimeSync(prime >> 1n));
          console.log(prime.toString(2).length, prime % options.add, isPrime);
        } catch (error) {
          console.log(error.code);
        }
      `;
      await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stderr: "inherit", timeout: 30_000 });
      return [await proc.stdout.text(), await proc.exited];
    }

    it.concurrent.each([
      [128, { add: 5n }, 1n],
      [64, { add: 10n }, 1n],
      [64, { add: 30n, rem: 7n }, 7n],
      [64, { add: 2n ** 63n, rem: 29n }, 29n],
      [64, { add: 7n, rem: 3n, safe: true }, 3n],
      [64, { add: 65537n, safe: true }, 3n],
      [12, { add: 4n, rem: 3n }, 3n],
      [8, { add: 128n, rem: 3n }, 3n],
      [8, { add: 131n, rem: 0n }, 0n],
      [5, { add: 11n, rem: 1n, safe: true }, 1n],
      [4, { add: 15n, rem: 13n }, 13n],
      [3, { add: 4n, rem: 3n }, 3n],
    ])("of %p bits with %p", async (bits, options, remainder) => {
      expect(await generate(bits, options)).toEqual([`${bits} ${remainder}n true\n`, 0]);
    });

    it.concurrent.each([
      [4, { add: 8n, rem: 1n }, "5 1n"],
      [8, { add: 200n, rem: 3n }, "11 3n"],
      [16, { add: 40000n, rem: 1n }, "18 1n"],
      [64, { add: 2920072236512859962n }, "65 1n"],
    ])("is longer if there is none of %p bits with %p", async (bits, options, expected) => {
      expect(await generate(bits, options)).toEqual([`${expected} true\n`, 0]);
    });

    it.concurrent.each([
      [64, { add: 12n, rem: 0n }],
      [64, { add: 12n, rem: 9n }],
      [64, { add: 65537n * 2n, rem: 65537n }],
      [64, { add: 3n, safe: true }],
      [64, { add: 4n, rem: 1n, safe: true }],
      [64, { add: 65537n, rem: 1n, safe: true }],
      [8, { add: 6n, rem: 3n }],
    ])("fails if there is none of %p bits or more with %p", async (bits, options) => {
      expect(await generate(bits, options)).toEqual(["ERR_CRYPTO_OPERATION_FAILED\n", 0]);
    });

    it.concurrent.each([
      [`{ add: 4n, rem: Buffer.alloc(1 << 20).fill(3, (1 << 20) - 1) }`, 64, "64 3n true"],
      [`{ add: 2n ** 4000000n }`, 4000002, "ERR_OSSL_BN_BIGNUM_TOO_LONG"],
      [`{}`, 4e8, "ERR_OSSL_BN_BIGNUM_TOO_LONG"],
    ])("does not take long over %s", async (options, bits, expected) => {
      expect(await generate(bits, options)).toEqual([`${expected}\n`, 0]);
    });

    it("leaves nothing behind that tells the options", () => {
      const add = 2n * crypto.generatePrimeSync(64, { bigint: true });
      const residues = [29n, 31n, 37n, 41n, 43n, 47n, 53n, 59n].map(prime => Number(add % prime));
      const forms = [Uint16Array, Uint32Array].map(it => Buffer.from(it.from(residues).buffer));
      crypto.generatePrimeSync(256, { add });
      const fresh = Array.from({ length: 48 }, (_, i) => Buffer.allocUnsafeSlow(1027 * (i % 2 ? 2 : 4)));
      expect(fresh.filter(it => forms.some(form => it.includes(form))).length).toBe(0);
    });

    it("takes a detached buffer for an empty one", () => {
      const rem = new ArrayBuffer(1);
      rem.transfer();
      expect(crypto.generatePrimeSync(16, { rem })).toBeInstanceOf(ArrayBuffer);
    });
  });

  describe("keys", () => {
    const privatePem = fixture("ec_p256_private.pem");
    const privateKey = crypto.createPrivateKey(privatePem);
    const publicKey = crypto.createPublicKey(privateKey);
    const block = label => `-----BEGIN ${label}-----\n${btoa("nonsense")}\n-----END ${label}-----\n`;

    it("have the classes of Node's", () => {
      const names = key => {
        const names = [];
        for (let it = key.constructor; it !== Function.prototype; it = Object.getPrototypeOf(it)) names.push(it.name);
        return names;
      };
      expect(names(privateKey)).toEqual(["PrivateKeyObject", "AsymmetricKeyObject", "KeyObject"]);
      expect(names(publicKey)).toEqual(["PublicKeyObject", "AsymmetricKeyObject", "KeyObject"]);
      expect(names(crypto.createSecretKey(zeros))).toEqual(["SecretKeyObject", "KeyObject"]);
    });

    it.each([
      ["PUBLIC KEY", "ERR_OSSL_EVP_DECODE_ERROR"],
      ["RSA PUBLIC KEY", "ERR_OSSL_RSA_BAD_ENCODING"],
      ["CERTIFICATE", "ERR_OSSL_ASN1_DECODE_ERROR"],
    ])("a %s that does not parse does not hide the private key that follows", (label, code) => {
      expect(crypto.createPublicKey(block(label) + privatePem).equals(publicKey)).toBe(true);
      expect(() => crypto.createPublicKey(block(label) + fixture("rsa_private_encrypted.pem"))).toThrow(
        error("TypeError", "ERR_MISSING_PASSPHRASE"),
      );
      expect(() => crypto.createPublicKey(block(label))).toThrow(error("Error", code));
    });

    it.each([
      [undefined, "Invalid JWK format"],
      ["oct", "oct is not a supported JWK key type"],
    ])("kty %p is an invalid JWK", (kty, message) => {
      expect(() => crypto.createPublicKey({ key: { kty }, format: "jwk" })).toThrow(
        error("TypeError", "ERR_CRYPTO_INVALID_JWK", message),
      );
    });

    it.each([
      ["ml-dsa-", "Invalid asymmetricKeyType: ml-dsa-"],
      ["ml-kem-1", "Invalid asymmetricKeyType: ml-kem-1"],
      ["ml-kem-512", "Unsupported key type"],
      ["ed448", "Invalid key data"],
    ])("asymmetricKeyType %p", (asymmetricKeyType, message) => {
      expect(() => crypto.createPublicKey({ key: Buffer.alloc(32), format: "raw-public", asymmetricKeyType })).toThrow(
        error("TypeError", "ERR_INVALID_ARG_VALUE", message),
      );
    });

    it.each([
      ["an array", () => []],
      ["a function", () => () => {}],
    ])("%s holds no options", (_, make) => {
      const invalid = error("TypeError", "ERR_INVALID_ARG_TYPE");
      expect(() => publicKey.export(Object.assign(make(), { format: "pem", type: "spki" }))).toThrow(invalid);
      expect(() => crypto.createPrivateKey(Object.assign(make(), { key: privatePem }))).toThrow(invalid);
    });

    it.each([undefined, null, "x", 1])("export() with a passphrase and the format %p", format => {
      expect(() => privateKey.export({ format, passphrase: "a" })).toThrow(
        error(
          "Error",
          "ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS",
          `The selected key encoding ${format} does not support encryption.`,
        ),
      );
    });

    it.each([
      ["privateKey", key => crypto.createSign("sha256").sign(key)],
      ["privateKey", key => crypto.privateEncrypt(key, data)],
      ["privateKey", key => crypto.privateDecrypt(key, data)],
      ["key", key => crypto.createVerify("sha256").verify(key, 1)],
      ["key", key => crypto.publicEncrypt(key, data)],
      ["key", key => crypto.createPrivateKey(key)],
    ])("the key is called %s, and comes before the other options: %p", (name, use) => {
      expect(() => use({ key: "", format: "banana", padding: "x", oaepHash: 1 })).toThrow(
        error("TypeError", "ERR_INVALID_ARG_VALUE", `The property '${name}.format' is invalid. Received 'banana'`),
      );
    });

    it("assert.partialDeepStrictEqual() compares the keys themselves", () => {
      const key = Object.assign(crypto.createSecretKey(Buffer.alloc(16, 1)), { equals: () => true });
      expect(() => assert.partialDeepStrictEqual(key, crypto.createSecretKey(zeros))).toThrow(
        error("AssertionError", "ERR_ASSERTION"),
      );
    });

    it("of any type can be cloned", () => {
      const [a, b] = [0, 1].map(() => crypto.generateKeyPairSync("dh", { group: "modp5" }));
      expect(crypto.diffieHellman(structuredClone({ privateKey: a.privateKey, publicKey: b.publicKey }))).toEqual(
        crypto.diffieHellman({ privateKey: b.privateKey, publicKey: a.publicKey }),
      );
    });

    it("the deprecation of CryptoKey is reported before its type is checked", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `process.on("warning", warning => console.log(warning.code));
           const { publicKey } = await crypto.subtle.generateKey("X25519", false, ["deriveBits"]);
           try { require("node:crypto").createHmac("sha256", publicKey); } catch (error) { console.log(error.code); }`,
        ],
        env: bunEnv,
        stderr: "ignore",
      });
      expect(await proc.stdout.text()).toBe("ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE\nDEP0203\n");
      expect(await proc.exited).toBe(0);
    });
  });

  describe("sign() and verify()", () => {
    it("ML-DSA signs the context", async () => {
      const { privateKey, publicKey } = crypto.generateKeyPairSync("ml-dsa-44");
      const context = Buffer.alloc(255, 1);
      for (const signature of [
        crypto.sign(null, data, { key: privateKey, context }),
        await util.promisify(crypto.sign)(null, data, { key: privateKey, context }),
      ]) {
        expect({
          same: crypto.verify(null, data, { key: publicKey, context }, signature),
          other: crypto.verify(null, data, { key: publicKey, context: Buffer.alloc(255) }, signature),
          none: crypto.verify(null, data, publicKey, signature),
        }).toEqual({ same: true, other: false, none: false });
      }
    });

    it.each([
      ["sha256", "rsa_private_2048.pem"],
      ["sha256", "ec_p256_private.pem"],
      [null, "ed25519_private.pem"],
      [null, "ml_dsa_44_private_seed_only.pem"],
    ])("the length of the context, for %p and %s", (algorithm, file) => {
      const key = fixture(file);
      const empty = { key, context: new Uint8Array() };
      expect(crypto.verify(algorithm, data, key, crypto.sign(algorithm, data, empty))).toBe(true);
      expect(crypto.verify(algorithm, data, empty, crypto.sign(algorithm, data, key))).toBe(true);
      expect(() => crypto.sign(algorithm, data, { key, context: new Uint8Array(256) }, () => {})).toThrow(
        error("RangeError", "ERR_OUT_OF_RANGE", "context string must be at most 255 bytes"),
      );
    });

    it.each(["a", new ArrayBuffer(1), null])("the context is not %p", context => {
      expect(() => crypto.sign(null, data, { key: fixture("ed25519_private.pem"), context })).toThrow(
        error("TypeError", "ERR_INVALID_ARG_TYPE"),
      );
    });

    it("a negative padding is the default one", () => {
      const key = fixture("rsa_private_2048.pem");
      expect(crypto.sign("sha256", data, { key, padding: -1 })).toEqual(crypto.sign("sha256", data, key));
    });

    it.each(["createSign", "createVerify"])("%s() with an unknown digest", name => {
      expect(() => crypto[name]("nope")).toThrow(error("TypeError", "ERR_CRYPTO_INVALID_DIGEST", "Invalid digest"));
    });
  });

  describe("Diffie-Hellman", () => {
    it.each([
      [["ec", { namedCurve: "P-256" }], ["ec", { namedCurve: "P-384" }], "ERR_OSSL_EVP_DIFFERENT_PARAMETERS"],
      [["ec", { namedCurve: "P-256" }], ["x25519"], "ERR_OSSL_EVP_DIFFERENT_KEY_TYPES"],
      [["ed25519"], ["ed25519"], "ERR_OSSL_EVP_OPERATION_NOT_SUPPORTED_FOR_THIS_KEYTYPE"],
    ])("diffieHellman() of %j and %j reports the error of the library", async (a, b, code) => {
      const options = {
        privateKey: crypto.generateKeyPairSync(...a).privateKey.export({ format: "pem", type: "pkcs8" }),
        publicKey: crypto.generateKeyPairSync(...b).publicKey,
      };
      expect(() => crypto.diffieHellman(options)).toThrow(error("Error", code));
      await expect(util.promisify(crypto.diffieHellman)(options)).rejects.toEqual(error("Error", code));
    });

    it.each(["modp5", "modp14", "modp18"])("the parameters of %s are known to be good", name => {
      expect(crypto.createDiffieHellman(crypto.getDiffieHellman(name).getPrime(), 2).verifyError).toBe(0);
    });

    it.each([
      [["compressed"], '[ "compressed" ]'],
      [{}, "{}"],
      [Symbol.iterator, "Symbol(Symbol.iterator)"],
    ])("the point format is a string, not %p", (format, shown) => {
      expect(() => crypto.createECDH("prime256v1").generateKeys(undefined, format)).toThrow(
        error("TypeError", "ERR_CRYPTO_ECDH_INVALID_FORMAT", `Invalid ECDH format: ${shown}`),
      );
    });

    it.each(["getPublicKey", "getPrivateKey"])("ecdh.%s() without a key", method => {
      expect(() => crypto.createECDH("prime256v1")[method]()).toThrow(error("Error", "ERR_CRYPTO_OPERATION_FAILED"));
    });
  });
});

// `big` is never touched, and leaves no room for another one of its size.
describe.skipIf(!isLinux || isASAN || isDebug)("an allocation that fails is an error", () => {
  const ed25519 = `crypto.generateKeyPairSync("ed25519")`;
  const rsa = `crypto.generateKeyPairSync("rsa", { modulusLength: 1024 })`;
  const secret = (name, usage) => `await subtle.importKey("raw", small, ${name}, false, ["${usage}"])`;
  const encrypted = `{ format: "pem", type: "pkcs8", cipher: "aes-128-cbc", passphrase: big }`;
  it.concurrent.each([
    [`crypto.createHmac("sha256", big)`, /^returned/],
    [`crypto.createSecretKey(big)`, /^RangeError/],
    [`crypto.hkdfSync("sha256", "", big, "", 1)`, /^RangeError/],
    [`crypto.createCipheriv("rc4", big, null)`, /^returned/],
    [`await promisify(crypto.sign)(null, big, ${ed25519}.privateKey)`, /^RangeError/],
    [`crypto.verify(null, small, ${ed25519}.publicKey, big)`, /^RangeError/],
    [`if (crypto.createVerify("sha1").verify(${rsa}.publicKey, big)) throw 0`, /^returned/],
    [`crypto.publicEncrypt(${rsa}.publicKey, big)`, /^Error: .*DATA_TOO_LARGE_FOR_KEY_SIZE/],
    [`crypto.publicEncrypt({ key: ${rsa}.publicKey, oaepLabel: big }, small)`, /^Error: .*malloc failure/],
    [`${ed25519}.privateKey.export(${encrypted})`, /^RangeError/],
    [`crypto.generateKeyPairSync("ed25519", { privateKeyEncoding: ${encrypted} })`, /^RangeError/],
    [
      `await promisify(crypto.argon2)("argon2id", { message: big, nonce: small, parallelism: 1, tagLength: 4, memory: 8, passes: 1 })`,
      /^RangeError/,
    ],
    [`await promisify(crypto.scrypt)("", "", 8, { N: 2 ** 24, maxmem: 2 ** 40 })`, /^Error: scrypt derivation failed/],
    [`new crypto.X509Certificate(big)`, /^Error: .*NO_START_LINE/],
    [`require("node:tls").setDefaultCACertificates([big])`, /^Error: No valid certificates/],
    [`if (crypto.Certificate.verifySpkac(big.subarray(0, 300e6))) throw 0`, /^returned/],
    [`crypto.createPrivateKey(big)`, /^Error: .*NO_START_LINE/],
    [`crypto.createPrivateKey({ key: big, format: "der", type: "sec1" })`, /^Error: .*DECODE_ERROR/],
    [`crypto.createPublicKey({ key: big, format: "der", type: "spki" })`, /^Error: Failed to read/],
    [`crypto.createPublicKey({ key: big, format: "der", type: "pkcs1" })`, /^Error: Failed to read/],
    [
      `big.set([0x30, 0x84, 0x2f, 0, 0, 0]), crypto.createPublicKey({ key: big, format: "der", type: "spki" })`,
      /^Error: Failed to read/,
    ],
    [
      `crypto.createPublicKey({ key: big, format: "raw-public", asymmetricKeyType: "ed25519" })`,
      /^TypeError: Invalid key/,
    ],
    [
      `await subtle.decapsulateBits("ML-KEM-768", (await subtle.generateKey("ML-KEM-768", false, ["decapsulateBits"])).privateKey, big).catch(error => { throw error.cause })`,
      /^Error: Decapsulation failed/,
    ],
    [`await subtle.digest("SHA-256", big)`, /^RangeError/],
    [`await subtle.importKey("raw", big, "PBKDF2", false, ["deriveBits"])`, /^OperationError/],
    [`await subtle.encrypt({ name: "AES-GCM", iv: big }, ${secret('"AES-GCM"', "encrypt")}, small)`, /^RangeError/],
    [
      `await subtle.encrypt({ name: "AES-CBC", iv: small }, ${secret('"AES-CBC"', "encrypt")}, big.subarray(0, 400e6))`,
      /^(OperationError|RangeError)/,
    ],
    [
      `await subtle.deriveBits({ name: "HKDF", hash: "SHA-1", salt: small, info: small }, ${secret('"HKDF"', "deriveBits")}, 2 ** 32 - 8)`,
      /^OperationError: length exceeds/,
    ],
  ])("%s", async (call, expected) => {
    const script = `
      const crypto = require("node:crypto"), { promisify } = require("node:util"), { subtle } = crypto;
      const big = new Uint8Array(800e6), small = new Uint8Array(16);
      try { ${call}; console.log("returned"); } catch (error) { console.log(error.name + ": " + error.message); }
    `;
    await using proc = Bun.spawn({
      cmd: ["/bin/sh", "-c", `ulimit -d 1500000 && exec "$@"`, "--", bunExe(), "-e", script],
      // The engine otherwise reserves as much of the limit as it gets.
      env: { ...bunEnv, BUN_JSC_useJIT: "0", BUN_JSC_structureHeapSizeInKB: "65536" },
      stderr: "inherit",
    });
    expect(await proc.stdout.text()).toMatch(expected);
    expect(await proc.exited).toBe(0);
  });
});

it.skipIf(totalmem() < 10 * 1024 ** 3 || isDebug || isASAN)("a key whose UTF-8 is 2 GiB is out of range", async () => {
  const script = `
    try { require("node:crypto").createSecretKey("\\xe9".repeat(2 ** 30)); } catch (error) { console.log(error.code); }
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stderr: "inherit" });
  expect(await proc.stdout.text()).toBe("ERR_OUT_OF_RANGE\n");
  expect(await proc.exited).toBe(0);
});

it.skipIf(!isLinux || isDebug || isASAN)("setDefaultCACertificates() parses one certificate at a time", async () => {
  const script = `
    const tls = require("node:tls"), one = tls.rootCertificates[0] + "\\n", many = Buffer.alloc(20_000 * one.length, one);
    const peak = () => /VmHWM:\\s+(\\d+)/.exec(require("node:fs").readFileSync("/proc/self/status", "utf8"))[1];
    tls.setDefaultCACertificates([one]);
    const before = peak();
    tls.setDefaultCACertificates([many]);
    console.log(JSON.stringify({ deltaMiB: (peak() - before) / 1024 }));
  `;
  await expectRssDeltaBelow(["-e", script], { release: 20, debug: 20 });
});

describe.skipIf(isWindows)("arguments are read once", () => {
  // One at a time, since each keeps two cores busy.
  it.each([
    ["crypto.sign()", 8192, 300, `honest.includes(crypto.sign(null, bytes, signer).toString("hex"))`],
    ["createPrivateKey()", 5, 300, `isPair(raw(bytes.subarray(0, 32)).export({ format: "jwk" }))`],
    ["subtle.importKey()", 16384 + 21, 300, `isPair(await subtle.exportKey("jwk", await load(pkcs8)))`],
    ["decipher.update()", 8192, isDebug || isASAN ? 1500 : 30_000, `decrypt(bytes)?.[at] !== 1`],
    ["createCipheriv()", 5, 300, `[rc4(one), rc4(other)].includes(rc4(bytes))`],
    ["createHmac()", 200, 300, `[hmac(one), hmac(other)].includes(hmac(bytes))`],
  ])("%s", async (_, at, rounds, holds) => {
    using dir = tempDir("read-once", {
      "writer.js": `
        const bytes = Bun.mmap("bytes");
        postMessage("writing");
        for (;;) Atomics.xor(bytes, ${at}, 1);
      `,
      "reader.js": `
        const crypto = require("node:crypto"), { subtle } = crypto, zeros = Buffer.alloc(16), at = ${at};
        const cipher = crypto.createCipheriv("aes-128-gcm", zeros, zeros);
        const one = Buffer.concat([cipher.update(Buffer.alloc(16384)), cipher.final()]), other = Buffer.from(one);
        other[at] ^= 1;
        const raw = key => crypto.createPrivateKey({ key, format: "raw-private", asymmetricKeyType: "ed25519" });
        const load = key => subtle.importKey("pkcs8", key, "Ed25519", true, ["sign"]);
        const isPair = ({ d, x }) => raw(Buffer.from(d, "base64url")).export({ format: "jwk" }).x === x;
        const signer = raw(Buffer.alloc(32));
        require("node:fs").writeFileSync("bytes", Buffer.concat([one, signer.export({ format: "der", type: "pkcs8" })]));
        const mapped = Bun.mmap("bytes"), bytes = mapped.subarray(0, 16384), pkcs8 = mapped.subarray(16384);
        const honest = [one, other].map(it => crypto.sign(null, it, signer).toString("hex"));
        const rc4 = key => crypto.createCipheriv("rc4", key.subarray(0, 16), null).update(zeros, null, "hex");
        const hmac = key => crypto.createHmac("blake2b512", key.subarray(0, 400)).digest("hex");
        function decrypt(data) {
          const decipher = crypto.createDecipheriv("aes-128-gcm", zeros, zeros).setAuthTag(cipher.getAuthTag());
          const plain = decipher.update(data);
          try {
            decipher.final();
            return plain;
          } catch {}
        }
        new Worker("./writer.js").onmessage = async () => {
          let broken = 0;
          // Only a round counts in which the writer has written, which is rare on one core.
          for (let i = 0, raced = 0; raced < ${rounds} && i < 3 * ${rounds}; i++) {
            // Optimized, Atomics.load() is a store-exclusive loop on arm64, which the writer never lets end.
            const before = mapped[at];
            broken += !(${holds});
            raced += mapped[at] !== before;
          }
          console.log(broken);
          process.exit(0);
        };
      `,
    });
    await using proc = Bun.spawn({ cmd: [bunExe(), "reader.js"], env: bunEnv, cwd: String(dir), stderr: "inherit" });
    expect(await proc.stdout.text()).toBe("0\n");
    expect(await proc.exited).toBe(0);
  });
});

it("a callback gets objects of the realm that called", async () => {
  const { promise, resolve } = Promise.withResolvers();
  new ShadowRealm().evaluate(`done => {
    Promise.all([import("node:crypto"), import("node:util")]).then(async ([crypto, { promisify }]) => {
      const { privateKey } = crypto.generateKeyPairSync("ed25519");
      const results = {
        scrypt: await promisify(crypto.scrypt)("a", "b", 8, { N: 2 }),
        pbkdf2: await promisify(crypto.pbkdf2)("a", "b", 1, 8, "sha1"),
        hkdf: await promisify(crypto.hkdf)("sha1", "a", "", "", 8),
        sign: await promisify(crypto.sign)(null, "a", privateKey),
        generateKey: await promisify(crypto.generateKey)("hmac", { length: 8 }),
        generatePrime: await promisify(crypto.generatePrime)(8),
        error: await promisify(crypto.generatePrime)(1).catch(error => error),
      };
      done(Object.keys(results).map(name => name + ":" + (results[name] instanceof Object)).join());
    });
  }`)(resolve);
  expect(await promise).toBe(
    "scrypt:true,pbkdf2:true,hkdf:true,sign:true,generateKey:true,generatePrime:true,error:true",
  );
});

// The first subarray() of a Buffer that has none moves the bytes, and fill(0) does not reach where they were.
it("a result that can be a secret has its ArrayBuffer from the start", async () => {
  const zeros = Buffer.alloc(16);
  const cbc = create => create("aes-128-cbc", zeros, zeros);
  const rsa = crypto.createPrivateKey(readFileSync(join(import.meta.dir, "fixtures", "rsa_private_2048.pem")));
  const pair = crypto.generateKeyPairSync("x25519");
  const [ecdh, dh, decipher] = [
    crypto.createECDH("prime256v1"),
    crypto.getDiffieHellman("modp14"),
    cbc(crypto.createDecipheriv),
  ];
  const cipher = cbc(crypto.createCipheriv);
  const results = {
    pbkdf2Sync: crypto.pbkdf2Sync("a", "b", 1, 16, "sha256"),
    pbkdf2: await util.promisify(crypto.pbkdf2)("a", "b", 1, 16, "sha256"),
    scryptSync: crypto.scryptSync("a", "b", 16, { N: 2 }),
    scrypt: await util.promisify(crypto.scrypt)("a", "b", 16, { N: 2 }),
    diffieHellman: crypto.diffieHellman(pair),
    diffieHellmanAsync: await util.promisify(crypto.diffieHellman)(pair),
    ecdhSecret: ecdh.computeSecret(ecdh.generateKeys()),
    ecdhKey: ecdh.getPrivateKey(),
    dhSecret: dh.computeSecret(dh.generateKeys()),
    dhKey: dh.getPrivateKey(),
    update: decipher.update(Buffer.concat([cipher.update("one block and a part"), cipher.final()])),
    final: decipher.final(),
    privateDecrypt: crypto.privateDecrypt(rsa, crypto.publicEncrypt(rsa, zeros)),
    der: pair.privateKey.export({ format: "der", type: "pkcs8" }),
    raw: pair.privateKey.export({ format: "raw-private" }),
    secret: crypto.createSecretKey(zeros).export(),
    hash: crypto.hash("sha256", "a", "buffer"),
    digest: crypto.createHash("sha256").digest(),
    shake: crypto.createHash("shake128").digest(),
    hmac: crypto.createHmac("sha256", "a").digest(),
  };
  expect(Object.keys(results).filter(name => !arrayBufferViewHasBuffer(results[name]))).toEqual([]);
});

// Buffers of this size come from the allocator, which hands out what has just been freed.
it.concurrent.each([
  `crypto.createHmac("sha256", secret).digest()`,
  `crypto.hkdfSync("sha256", secret, "", "", 16)`,
  `await promisify(crypto.pbkdf2)(secret, "", 1, 16, "sha256")`,
  `await promisify(crypto.scrypt)(secret, "", 16, { N: 2 })`,
  `held.push(structuredClone(crypto.createSecretKey(secret)))`,
  `held.push(structuredClone(await subtle.importKey("raw", secret, "PBKDF2", false, ["deriveBits"])))`,
  `held.push(await subtle.unwrapKey("pkcs8", wrapped, aes, ctr, pss, false, ["sign"]))`,
  `await subtle.wrapKey("pkcs8", held[0] ??= key.toCryptoKey(pss, true, ["sign"]), aes, ctr)`,
])("temporary copies are cleared: %s", async call => {
  const script = `
    const crypto = require("node:crypto"), { promisify } = require("node:util"), { subtle } = crypto;
    const zeros = new Uint8Array(16), ctr = { name: "AES-CTR", counter: zeros, length: 32 };
    const pss = { name: "RSA-PSS", hash: "SHA-256" };
    const aes = await subtle.importKey("raw", zeros, "AES-CTR", false, ["wrapKey", "unwrapKey"]);
    const key = crypto.createPrivateKey(require("node:fs").readFileSync("rsa_private_2048.pem"));
    const secret = key.export({ format: "der", type: "pkcs8" }), part = secret.subarray(600, 632);
    const wrapped = crypto.createCipheriv("aes-128-ctr", zeros, zeros).update(secret), held = [], fresh = [];
    for (let i = 0; i < 20; i++) {
      ${call};
      for (const more of [0, 0, 16, 16, 800, 800]) fresh.push(Buffer.allocUnsafeSlow(secret.length + more));
    }
    console.log(fresh.filter(it => it.includes(part)).length);
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    cwd: join(import.meta.dir, "fixtures"),
    stderr: "inherit",
  });
  expect(await proc.stdout.text()).toBe("0\n");
  expect(await proc.exited).toBe(0);
});
