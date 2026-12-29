import {
  deflateSync,
  gunzipSync,
  gzipSync,
  inflateSync,
  zstdCompress,
  zstdCompressSync,
  zstdDecompress,
  zstdDecompressSync,
} from "bun";
import { dlopen, toArrayBuffer } from "bun:ffi";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux, libcPathForDlopen, rss, tls } from "harness";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import http2 from "node:http2";
import type { AddressInfo } from "node:net";
import zlib from "node:zlib";
import path from "path";

// A hand-written empty frame: magic, a descriptor without a content size (so it goes through the
// streaming decoder), the window descriptor (unless all of the frame is there and can go straight to the
// output or has one block, the decoder allocates a window of 2^windowLog bytes) and one empty raw last block.
const emptyFrameWithWindowLog = (windowLog: number) =>
  new Uint8Array([0x28, 0xb5, 0x2f, 0xfd, 0x00, (windowLog - 10) << 3, 0x01, 0x00, 0x00]);
const emptyFrameWith16MiBWindow = emptyFrameWithWindowLog(24);

describe("Zstandard compression", async () => {
  // Test data of various sizes
  const testCases = [
    // { name: "empty", data: new Uint8Array(0) },
    { name: "small", data: new TextEncoder().encode("Hello, World!") },
    { name: "medium", data: await Bun.file(path.join(__dirname, "..", "..", "..", "bun.lock")).bytes() },
    {
      name: "large",
      data: Buffer.from(
        (await Bun.file(path.join(__dirname, "..", "..", "..", "..", "src", "js_parser", "parser.rs")).text()).repeat(
          5,
        ),
      ),
    },
  ] as const;

  it("throws with invalid level", () => {
    expect(() => zstdCompressSync(new Uint8Array(123), { level: 0 })).toThrowErrorMatchingInlineSnapshot(
      `"Compression level must be between 1 and 22"`,
    );
    expect(() => zstdCompress(new Uint8Array(123), { level: 0 })).toThrowErrorMatchingInlineSnapshot(
      `"Compression level must be between 1 and 22"`,
    );
  });

  it("throws with invalid input", () => {
    expect(() => zstdDecompressSync("wow such compressed")).toThrow();
    expect(() => zstdDecompress("veryyy such compressed")).toThrow();
    const valid = zstdCompressSync(Buffer.from("wow such compressed"));
    valid[0] = 0;
    valid[valid.length - 1] = 0;
    expect(() => zstdDecompressSync(valid)).toThrow();
  });

  it("does not leak on streaming decompression error (unknown content size + corrupt stream)", () => {
    // Zstd frame header with content size *unknown* so decompressAlloc takes the streaming path:
    //   28 B5 2F FD - magic
    //   00          - Frame_Header_Descriptor: FCS_flag=0, Single_Segment=0 → content size not present
    //   58          - Window_Descriptor
    // followed by garbage block data so ZSTD_decompressStream errors after the output buffer
    // has already been allocated.
    const bad = Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0x00, 0x58, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);

    // Ensure this input actually hits the streaming error path (not InvalidZstdData / fast path).
    expect(() => zstdDecompressSync(bad)).toThrowError(/ZstdDecompressionError/);

    expectStreamingDecompressionNotToLeak(() => {
      try {
        zstdDecompressSync(bad);
      } catch {}
    }, "failed");
  }, 60_000);

  it("does not leak on streaming decompression of an empty result (unknown content size)", () => {
    // The streaming path reserves an output buffer before it knows the result is empty; the empty
    // Buffer handed to JS owns no memory, so that reservation has to be freed rather than leaked.
    const frame = emptyFrameWithWindowLog(10);
    expect(zstdDecompressSync(frame)).toHaveLength(0);

    expectStreamingDecompressionNotToLeak(() => zstdDecompressSync(frame), "empty");
  }, 60_000);

  function expectStreamingDecompressionNotToLeak(decompressOnce: () => void, what: string) {
    const iterations = 10000;
    function batch() {
      for (let i = 0; i < iterations; i++) decompressOnce();
      Bun.gc(true);
      return rss();
    }

    // Warm up until RSS stabilizes (allocator / ASAN's 256 MiB quarantine reach steady state).
    // A leak of the ~4 KiB output buffer per call never converges: every batch adds 40+ MiB.
    let prev = batch();
    let growthMiB = Infinity;
    for (let round = 0; round < 10; round++) {
      const cur = batch();
      growthMiB = (cur - prev) / 1024 / 1024;
      prev = cur;
      if (growthMiB < 10) break;
    }

    expect(
      growthMiB,
      `RSS grew by ${growthMiB.toFixed(1)} MiB over ${iterations} ${what} zstd decompressions after warmup`,
    ).toBeLessThan(10);
  }

  // Test with known zstd-compressed data
  describe("zstd CLI compatibility", () => {
    for (const { name, compressed, original } of [
      {
        name: "package.json",
        compressed: Buffer.from(
          `KLUv/WSNFW02AJpFEA0swI6MHj4FfolQucJR+D/dUfm04dDfbha4DpjPR5DcwT8VjwrYBlgWQSBZVCDAAMkAwgDN0Fnp0emTbzV3s8XzzePrP5tnXee6lFcSy0tZXkqS5Hx74axOMwq0A80A9vRxGnOx/dE7qyPOqh0QDaJJXIAsnVj89s9Ld9HZ8q8LsTbQIqi/tU6xiCbRIC42zx1zOJrDWWc/SjRHgQZRwb9U9YgW0RA4LtjnnGL8k15Jx3ySeWWBuQFSUB27sC0vFVW/nMVzWNQgZuYGCixB1Z/DqgWdHQlHK9AcEEuQnF+pZ5C8FBSdbPilliXIrcueYhBzA0aXCsZyoWQqJgwGMi1JoXyysR/BUq/VbapTq06KetbN//pBkUwqlAWaCXOJVEwQ/lVU59DpxEKpmKhAIEwWSmXCQCLy6QVd1pbLwwLBQDRTJQKxTBPpqpMizZPH5EBCRjOpUB5ENFMDCIVk0uw48i0TzZUTW9SiRoCAg+173KLNkbIAAda9AZwhA18TttawaCNOIICtdPi1e4D0y3VmJb/T1MOIzkp6Rj3s5r7+E0X0q/bNc6+hoya8urnSSam3w8fifG2ly4+TYh2PWTntcb0l5+tmz2SPfHj9x0U6rb6kgw97ko1WtKpbrp79OE3Zza9aLGLxUhpNdrNbL/mVfCqqnCYvRV1b2/N1Yp1d2zRuHXXpVxTV+qJHq6WO1fouF78bm9Azr3pTW3o2o/mNvs3F3GmGKkR2ThpJkwgOAkAVOGvmSLupW7xZea58KMlLJbIjjd3CxafZ2O90BSK5VDQZSoPIFGHi3oTQK/zzGPkUcEbLYSZQKCgZBxfNBGWCW67Wa8JLprJgQWMmAg0ZDRnMDZC9s7HDbA8ObD22SdzCUUiiKJLO4ePa3ZqIyQAP638xODy0B6fXet4C4MAOGdW+RuXERrWx4amcRuU0PNU2qsVoGc+x2sBoD9HDQ+TA9c2K2T7t0MYPBxV4+qJ6a1lfSdYv6mxTQKjEDMKeUpoYSCASCQUjoQKxfL2ATjrouuOSL6iL8VoeRDKYKaOxPIhI13883q7/dKsVnZ2Wjoqgk9St/MildBTEHEkb67B+7vFu1KW8lL2a0vP8lsSh7sb+FYGEqOGZQWhoRkRSkIIU0gFBBAiCgayUED0SwOIkh7QYUwwhYsyIiIiIiCgoKUhB0xqNm0CdtADU/RPtR76+iC/H0LlxiV3RVBFQVEMfxTGI2Zki6LAMtubw2rzhYzwPwg87PQlElpR2/Ls7SocTKT+QmoPqFjbSRY1GAW4NB/JyQLGOudpTBRZdeSqepHTFnuc4a8Ss72CugyxKenYUVOMaAoFYx+FohmwccIUOgMWQzG4VloyBA5vfdcuCzhKsy5eskQlhKnttUeMRaPlYFHi3OfDbo4Algi5qE4hp5wnxnh7+G+EQhWKqZozIPSmLpnluDThpmqjQqBljNYyKGkDcPw/5oT7PwZRMx7KYCsfB3ACkfW+7kwKchL/+pMOJBRpNiCOl9SZO/Gva20fQ65DnhOl6GVzhO9S+5S9c1fx4Qgf06Kk8smDpbO63cRVeSUZnNUjq2sQY2VGFLA3jD9FRQYS9WIomzkhQD+AlQZRL5Csjm/Xw4aq5wb+UMQG2qucFzKTE7fAJ/KuFs8akw8bEwRiIpbD9tihD+Dv+YXx2LnC/f1CFDfi4KbAEv6wR3OLofbPh4M7hQtr8wc/fl55p8gyO2oeK6MM25EiwttB6VmfH+CogsSoe0iY36kzdeRr7rnhQWj9TwbtxgGbMBHaMocqY5+7Q5wBo3WheMOyhzEU6mvwwx4GXHTEfe8dwOwOIDnMSYk/GvsB1w8VguyIACtHwOL6QwLn3howqxiWgx3DAg2meUJA55NgAECWRKmD31H2+aJNmGATiaCOL0ktbox3NImajx4kQIZQFuSp3UahXx74rUnSNLYda0Urr7WVd5VgSSO0y+MOEODnzh0uaDYohHCQQIF50S1NW5ySRld+sch5S+BoQhwDmEHZUNor7k0GZ9F1cRc5TJPHsnxicpUq8/LO0gACwagmWA3U+X1d13YqBcolfjqRQ7udoZq6QWR4+ErRi5nzuMeEm28nfnwwJrisZqooPIw9kuaYpJyKdZBLqaGte3r2nr5z0FiRCALP2h6JGshUEkMIo/eYWNTBa6lKeuTVPb+XAGE4XzyTEM62qLNLnMGV8FuL0iqvzvKJ+AO0t4i/yc8fwHyK4Qheni3NOna2pYKszuq2MsSxBNUALonv3UJNZo6HwDH1zg+VvIe2KZpTDIeg6DLxcPf2ZbhipV1fEllrxJ2kfnMhggh9ZURGN`,
          "base64",
        ),
        original: Buffer.from(
          JSON.stringify(
            {
              "private": true,
              "name": "bun",
              "version": "1.2.14",
              "workspaces": ["./packages/bun-types", "./packages/@types/bun"],
              "devDependencies": {
                "@types/react": "^18.3.3",
                "esbuild": "^0.21.4",
                "mitata": "^0.1.11",
                "peechy": "0.4.34",
                "prettier": "^3.5.3",
                "prettier-plugin-organize-imports": "^4.0.0",
                "react": "^18.3.1",
                "react-dom": "^18.3.1",
                "source-map-js": "^1.2.0",
                "typescript": "^5.7.2",
              },
              "resolutions": {
                "bun-types": "workspace:packages/bun-types",
                "@types/bun": "workspace:packages/@types/bun",
              },
              "scripts": {
                "build": "bun run build:debug",
                "watch":
                  "zig build check --watch -fincremental --prominent-compile-errors --global-cache-dir build/debug/zig-check-cache --zig-lib-dir vendor/zig/lib",
                "watch-windows":
                  "zig build check-windows --watch -fincremental --prominent-compile-errors --global-cache-dir build/debug/zig-check-cache --zig-lib-dir vendor/zig/lib",
                "agent":
                  "(bun run --silent build:debug &> /tmp/bun.debug.build.log || (cat /tmp/bun.debug.build.log && rm -rf /tmp/bun.debug.build.log && exit 1)) && rm -f /tmp/bun.debug.build.log && ./build/debug/bun-debug",
                "build:debug": "bun ./scripts/build.mjs -GNinja -DCMAKE_BUILD_TYPE=Debug -B build/debug",
                "build:debug:asan":
                  "bun ./scripts/build.mjs -GNinja -DCMAKE_BUILD_TYPE=Debug -DENABLE_ASAN=ON -B build/debug-asan",
                "build:valgrind":
                  "bun ./scripts/build.mjs -GNinja -DCMAKE_BUILD_TYPE=Debug -DENABLE_BASELINE=ON -ENABLE_VALGRIND=ON -B build/debug-valgrind",
                "build:release": "bun ./scripts/build.mjs -GNinja -DCMAKE_BUILD_TYPE=Release -B build/release",
                "build:ci":
                  "bun ./scripts/build.mjs -GNinja -DCMAKE_BUILD_TYPE=Release -DCMAKE_VERBOSE_MAKEFILE=ON -DCI=true -B build/release-ci --verbose --fresh",
                "build:assert":
                  "bun ./scripts/build.mjs -GNinja -DCMAKE_BUILD_TYPE=RelWithDebInfo -DENABLE_ASSERTIONS=ON -DENABLE_LOGS=ON -B build/release-assert",
                "build:asan":
                  "bun ./scripts/build.mjs -GNinja -DCMAKE_BUILD_TYPE=Release -DENABLE_ASSERTIONS=ON -DENABLE_LOGS=OFF -DENABLE_ASAN=ON -DENABLE_LTO=OFF -B build/release-asan",
                "build:logs":
                  "bun ./scripts/build.mjs -GNinja -DCMAKE_BUILD_TYPE=Release -DENABLE_LOGS=ON -B build/release-logs",
                "build:safe":
                  "bun ./scripts/build.mjs -GNinja -DCMAKE_BUILD_TYPE=Release -DZIG_OPTIMIZE=ReleaseSafe -B build/release-safe",
                "build:smol": "bun ./scripts/build.mjs -GNinja -DCMAKE_BUILD_TYPE=MinSizeRel -B build/release-smol",
                "build:local":
                  "bun ./scripts/build.mjs -GNinja -DCMAKE_BUILD_TYPE=Debug -DWEBKIT_LOCAL=ON -B build/debug-local",
                "build:release:local":
                  "bun ./scripts/build.mjs -GNinja -DCMAKE_BUILD_TYPE=Release -DWEBKIT_LOCAL=ON -B build/release-local",
                "build:release:with_logs":
                  "cmake . -DCMAKE_BUILD_TYPE=Release -DENABLE_LOGS=true -GNinja -Bbuild-release && ninja -Cbuild-release",
                "build:debug-zig-release":
                  "cmake . -DCMAKE_BUILD_TYPE=Release -DZIG_OPTIMIZE=Debug -GNinja -Bbuild-debug-zig-release && ninja -Cbuild-debug-zig-release",
                "run:linux":
                  'docker run --rm  -v "$PWD:/root/bun/" -w /root/bun ghcr.io/oven-sh/bun-development-docker-image',
                "css-properties": "bun run src/css/properties/generate_properties.ts",
                "uv-posix-stubs": "bun run src/bun.js/bindings/libuv/generate_uv_posix_stubs.ts",
                "bump": "bun ./scripts/bump.ts",
                "typecheck": "tsc --noEmit && cd test && bun run typecheck",
                "fmt": "bun run prettier",
                "fmt:cpp": "bun run clang-format",
                "fmt:zig": "bun run zig-format",
                "lint": "bunx oxlint --config=oxlint.json --format=github src/js",
                "lint:fix": "oxlint --config oxlint.json --fix",
                "test": "node scripts/runner.node.mjs --exec-path ./build/debug/bun-debug",
                "test:release": "node scripts/runner.node.mjs --exec-path ./build/release/bun",
                "banned": "bun test test/internal/ban-words.test.ts",
                "glob-sources": "bun scripts/glob-sources.mjs",
                "zig": "vendor/zig/zig.exe",
                "zig:test": "bun ./scripts/build.mjs -GNinja -DCMAKE_BUILD_TYPE=Debug -DBUN_TEST=ON -B build/debug",
                "zig:test:release":
                  "bun ./scripts/build.mjs -GNinja -DCMAKE_BUILD_TYPE=Release -DBUNTEST=ON -B build/release",
                "zig:test:ci":
                  "bun ./scripts/build.mjs -GNinja -DCMAKE_BUILD_TYPE=Release -DBUN_TEST=ON -DZIG_OPTIMIZE=ReleaseSafe -DCMAKE_VERBOSE_MAKEFILE=ON -DCI=true -B build/release-ci --verbose --fresh",
                "zig:fmt": "bun run zig-format",
                "zig:check": "bun run zig build check --summary new",
                "zig:check-all": "bun run zig build check-all --summary new",
                "zig:check-windows": "bun run zig build check-windows --summary new",
                "analysis":
                  "bun ./scripts/build.mjs -DCMAKE_BUILD_TYPE=Debug -DENABLE_ANALYSIS=ON -DENABLE_CCACHE=OFF -B build/analysis",
                "analysis:no-llvm": "bun run analysis -DENABLE_LLVM=OFF",
                "clang-format": "bun run analysis --target clang-format",
                "clang-format:check": "bun run analysis --target clang-format-check",
                "clang-format:diff": "bun run analysis --target clang-format-diff",
                "clang-tidy": "bun run analysis --target clang-tidy",
                "clang-tidy:check": "bun run analysis --target clang-tidy-check",
                "clang-tidy:diff": "bun run analysis --target clang-tidy-diff",
                "zig-format": "bun run analysis:no-llvm --target zig-format",
                "zig-format:check": "bun run analysis:no-llvm --target zig-format-check",
                "prettier":
                  "bunx prettier@latest --plugin=prettier-plugin-organize-imports --config .prettierrc --write scripts packages src docs 'test/**/*.{test,spec}.{ts,tsx,js,jsx,mts,mjs,cjs,cts}' '!test/**/*fixture*.*'",
                "node:test": "node ./scripts/runner.node.mjs --quiet --exec-path=$npm_execpath --node-tests ",
                "clean:zig":
                  "rm -rf build/debug/cache/zig build/debug/CMakeCache.txt 'build/debug/*.o' .zig-cache zig-out || true",
              },
            },
            null,
            2,
          ) + "\n",
        ),
      },
    ] as const) {
      it(`can decompress ${name}`, async () => {
        // Test sync decompression
        const syncDecompressed = zstdDecompressSync(compressed);
        expect(syncDecompressed.toString()).toStrictEqual(original.toString());

        // Test async decompression
        const asyncDecompressed = await zstdDecompress(compressed);
        expect(asyncDecompressed.toString()).toStrictEqual(original.toString());
      });
    }
  });

  for (const { data: input, name } of testCases) {
    describe.concurrent(name + " (" + input.length + " bytes)", () => {
      for (let level = 1; level <= 22; level++) {
        it("level " + level, async () => {
          // Kick off async compression first so it runs in the thread pool while
          // the sync compression below blocks the main thread.
          const asyncCompressedPromise = zstdCompress(input, { level });

          // Sync compression
          const syncCompressed = zstdCompressSync(input, { level });

          // Async compression
          const asyncCompressed = await asyncCompressedPromise;

          // Compare compressed results (they should be identical with same level)
          expect(syncCompressed).toStrictEqual(asyncCompressed);

          // Kick off async decompression of sync compressed data first so it overlaps
          // with the sync decompression below.
          const asyncDecompressedPromise = zstdDecompress(syncCompressed);

          // Sync decompression of async compressed data
          const syncDecompressed = zstdDecompressSync(asyncCompressed);

          // Async decompression of sync compressed data
          const asyncDecompressed = await asyncDecompressedPromise;

          // Compare decompressed results
          expect(syncDecompressed).toStrictEqual(asyncDecompressed);

          // Verify both match original
          expect(syncDecompressed).toStrictEqual<Uint8Array>(input);
          expect(asyncDecompressed).toStrictEqual<Uint8Array>(input);
        });
      }
    });
  }
});

// zstdDecompressSync sizes its output from the frame header when the content size is
// present and at most 16 MiB. Anything else is decoded in a stream into a buffer that
// starts at a guess (the input size, or the 16 MiB limit) and grows as needed.
describe("decompressing frames whose size is not known up front", () => {
  const MiB = 1024 * 1024;

  // CompressionStream does not know the total size when it writes the frame header.
  async function compressWithoutContentSize(data: Uint8Array): Promise<Uint8Array> {
    const frame = await new Response(new Response(data).body!.pipeThrough(new CompressionStream("zstd"))).bytes();
    // RFC 8878 3.1.1.1.1: with the Frame_Content_Size_flag (bits 7-6) and the
    // Single_Segment_flag (bit 5) both clear, the header carries no content size.
    expect(frame[4] & 0xe0).toBe(0);
    return frame;
  }

  function patternBytes(length: number): Buffer {
    // Incompressible, but deterministic: xorshift32.
    const bytes = Buffer.alloc(length);
    let x = 0x9e3779b9;
    for (let i = 0; i < length; i += 4) {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      bytes.writeUInt32LE(x >>> 0, i);
    }
    return bytes;
  }

  it.concurrent("output larger than the input (the buffer has to grow)", async () => {
    const original = Buffer.from(JSON.stringify(Array.from({ length: 20_000 }, (_, i) => ({ id: i, ok: true }))));
    const frame = await compressWithoutContentSize(original);
    expect(frame.length).toBeLessThan(original.length / 4);

    expect(zstdDecompressSync(frame)).toEqual(original);
    expect(await zstdDecompress(frame)).toEqual(original);
  });

  it.concurrent("output smaller than the input (the initial buffer is enough)", async () => {
    const original = patternBytes(256 * 1024);
    const frame = await compressWithoutContentSize(original);
    expect(frame.length).toBeGreaterThan(original.length);

    expect(zstdDecompressSync(frame)).toEqual(original);
    expect(await zstdDecompress(frame)).toEqual(original);
  });

  it.concurrent("several frames in one input", async () => {
    const parts = [patternBytes(64 * 1024), Buffer.alloc(300 * 1024, "abc"), Buffer.from("tail")];
    const frames = await Promise.all(parts.map(compressWithoutContentSize));
    const original = Buffer.concat(parts);

    expect(zstdDecompressSync(Buffer.concat(frames))).toEqual(original);
    expect(await zstdDecompress(Buffer.concat(frames))).toEqual(original);
  });

  it.concurrent("content size in the header just over the 16 MiB limit", async () => {
    // The streaming decoder starts with exactly 16 MiB of room, so this frame fills it
    // completely and still has one byte to go.
    const original = Buffer.alloc(16 * MiB + 1, 0x5a);
    const frame = zstdCompressSync(original);

    const fromSync = zstdDecompressSync(frame);
    expect([fromSync.length, fromSync.equals(original)]).toEqual([original.length, true]);
    const fromAsync = await zstdDecompress(frame);
    expect([fromAsync.length, fromAsync.equals(original)]).toEqual([original.length, true]);
  });
});

// The output buffers are sized by the input: the compression bound of the caller's data, or
// whatever the (possibly hostile) frames say they decompress to. When that allocation fails
// the call has to throw or reject, not take the process down. ASAN's allocation cap makes the
// failure deterministic: native allocations above CAP_MIB fail, while the JS Buffers the
// script itself creates are backed by JSC's own allocator and are not affected.
describe.skipIf(!isASAN)("a failed allocation is an error, not a crash", () => {
  const MiB = 1024 * 1024;
  const CAP_MIB = 8;
  const outOfMemory = { name: "RangeError", message: "Out of memory" };

  // With a block of one byte that is not the last one, which is what a stream allocates the window for.
  const twoBlocksWith16MiBWindow = Buffer.of(...emptyFrameWith16MiBWindow.subarray(0, -3), 8, 0, 0, 97, 1, 0, 0);

  // Like twoBlocksWith16MiBWindow, a stream whose decoder has to allocate a 16 MiB window (larger
  // than the cap) before it can produce anything, so the codec's own allocation fails, not one of ours.
  const brotliWith16MiBWindow = (input: Uint8Array) =>
    zlib.brotliCompressSync(input, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 1, [zlib.constants.BROTLI_PARAM_LGWIN]: 24 },
    });

  // Runs `script` in a child whose native allocations above the cap fail. `inputs` arrive in the
  // child as Buffers in a `inputs` object; the script prints a JSON object, which is returned.
  async function runCapped(
    inputs: Record<string, Uint8Array>,
    script: string,
    stdin?: ReadableStream,
  ): Promise<unknown> {
    const inputsBase64 = Object.fromEntries(
      Object.entries(inputs).map(([name, bytes]) => [name, Buffer.from(bytes).toString("base64")]),
    );
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        /* js */ `
          const inputs = Object.fromEntries(
            Object.entries(${JSON.stringify(inputsBase64)}).map(([name, b64]) => [name, Buffer.from(b64, "base64")]),
          );
          const describeError = e => ({ name: e.name, message: e.message });
          const results = {};
          const attempt = (name, fn) => { try { results[name] = fn().length; } catch (e) { results[name] = describeError(e); } };
          ${script}
          console.log(JSON.stringify(results));
        `,
      ],
      env: {
        ...bunEnv,
        WebKitMallocForceEnabled: "1",
        // detect_leaks=0: LeakSanitizer cannot see through JSC cells to the natives they own.
        ASAN_OPTIONS: [
          bunEnv.ASAN_OPTIONS,
          "allocator_may_return_null=1",
          `max_allocation_size_mb=${CAP_MIB}`,
          "detect_leaks=0",
        ]
          .filter(Boolean)
          .join(":"),
      },
      stdin,
      stdout: "pipe",
      // ASAN logs a warning for every refused allocation; drained, not asserted on.
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout, `the child printed nothing and exited with ${exitCode}\nstderr:\n${stderr}`).not.toBe("");
    expect(exitCode).toBe(0);
    return JSON.parse(stdout);
  }

  it.concurrent("zstd: compress and decompress, sync and async", async () => {
    // The first three decompress to more than the cap and each reaches the allocation differently:
    // a header size under the 16 MiB limit is allocated up front; one above it starts the
    // streaming decoder at 16 MiB; no header size starts small and fails while growing.
    const frames = {
      headerSize: zstdCompressSync(Buffer.alloc(12 * MiB)),
      headerSizeAboveLimit: zstdCompressSync(Buffer.alloc(32 * MiB)),
      noHeaderSize: await new Response(
        new Response(Buffer.alloc(12 * MiB)).body!.pipeThrough(new CompressionStream("zstd")),
      ).bytes(),
      largeWindow: twoBlocksWith16MiBWindow,
      largeWindowTruncated: twoBlocksWith16MiBWindow.subarray(0, -1),
    };
    expect(frames.noHeaderSize[4] & 0xe0).toBe(0);
    expect(zstdDecompressSync(frames.largeWindow)).toHaveLength(1);

    const results = await runCapped(
      frames,
      /* js */ `
        // The compression bound of this is a little over the cap.
        const input = Buffer.alloc(${2 * CAP_MIB} * 1024 * 1024);
        attempt("compressSync", () => Bun.zstdCompressSync(input));
        results.compress = await Bun.zstdCompress(input).then(out => out.length, describeError);
        for (const [name, frame] of Object.entries(inputs)) {
          attempt("decompressSync " + name, () => Bun.zstdDecompressSync(frame));
          results["decompress " + name] = await Bun.zstdDecompress(frame).then(out => out.length, describeError);
        }
        results.afterwards = Bun.zstdDecompressSync(Bun.zstdCompressSync("still works")).toString();
        results.afterwardsAsync = (await Bun.zstdDecompress(await Bun.zstdCompress("still works"))).toString();
      `,
    );
    expect(results).toEqual({
      compressSync: outOfMemory,
      compress: outOfMemory,
      "decompressSync headerSize": outOfMemory,
      "decompress headerSize": outOfMemory,
      "decompressSync headerSizeAboveLimit": outOfMemory,
      "decompress headerSizeAboveLimit": outOfMemory,
      "decompressSync noHeaderSize": outOfMemory,
      "decompress noHeaderSize": outOfMemory,
      "decompressSync largeWindow": 1,
      "decompress largeWindow": 1,
      "decompressSync largeWindowTruncated": outOfMemory,
      "decompress largeWindowTruncated": outOfMemory,
      afterwards: "still works",
      afterwardsAsync: "still works",
    });
  });

  it.concurrent("gzip and deflate, with zlib and with libdeflate", async () => {
    // gunzip reads the size from the gzip trailer (12 MiB, which cannot be reserved, so it
    // starts small); inflate has no such hint. Both then fail while growing towards 12 MiB.
    const streams = {
      gzip: gzipSync(Buffer.alloc(12 * MiB)),
      deflate: deflateSync(Buffer.alloc(12 * MiB)),
    };

    const results = await runCapped(
      streams,
      /* js */ `
        // Both compression bounds of this are a little over the cap.
        const input = Buffer.alloc(${2 * CAP_MIB} * 1024 * 1024);
        for (const library of ["zlib", "libdeflate"]) {
          attempt("gzipSync " + library, () => Bun.gzipSync(input, { library }));
          attempt("deflateSync " + library, () => Bun.deflateSync(input, { library }));
          attempt("gunzipSync " + library, () => Bun.gunzipSync(inputs.gzip, { library }));
          attempt("inflateSync " + library, () => Bun.inflateSync(inputs.deflate, { library }));
        }
        const text = bytes => new TextDecoder().decode(bytes);
        results.afterwards = text(Bun.gunzipSync(Bun.gzipSync("still works"))) + " " + text(Bun.inflateSync(Bun.deflateSync("still works", { library: "libdeflate" }), { library: "libdeflate" }));
      `,
    );
    expect(results).toEqual({
      "gzipSync zlib": outOfMemory,
      "deflateSync zlib": outOfMemory,
      "gunzipSync zlib": outOfMemory,
      "inflateSync zlib": outOfMemory,
      "gzipSync libdeflate": outOfMemory,
      "deflateSync libdeflate": outOfMemory,
      "gunzipSync libdeflate": outOfMemory,
      "inflateSync libdeflate": outOfMemory,
      afterwards: "still works still works",
    });
  });

  it.concurrent("fetch() decompressing a response body", async () => {
    // The first four bodies decompress to 12 MiB: the gzip trailer's size cannot be reserved up front
    // and every streaming decoder (zlib, brotli, zstd) fails while growing its output. The
    // large-window bodies fail inside the codec instead, if it needs the window.
    const zeros = Buffer.alloc(12 * MiB);
    const bodies = {
      gzip: gzipSync(zeros),
      // Content-Encoding: deflate is the zlib-wrapped stream; Bun.deflateSync would emit raw deflate.
      deflate: zlib.deflateSync(zeros),
      br: zlib.brotliCompressSync(zeros, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 1 } }),
      zstd: zstdCompressSync(zeros),
      "br-large-window": brotliWith16MiBWindow(zeros),
      "zstd-large-window": twoBlocksWith16MiBWindow,
      "zstd-large-window-truncated": twoBlocksWith16MiBWindow.subarray(0, -1),
      afterwards: gzipSync(Buffer.from("still works")),
    };
    const encodings: Record<string, string> = {
      "br-large-window": "br",
      "zstd-large-window": "zstd",
      "zstd-large-window-truncated": "zstd",
      afterwards: "gzip",
    };

    const results = await runCapped(
      bodies,
      /* js */ `
        const encodings = ${JSON.stringify(encodings)};
        using server = Bun.serve({
          port: 0,
          fetch(req) {
            const name = new URL(req.url).pathname.slice(1);
            return new Response(inputs[name], { headers: { "Content-Encoding": encodings[name] ?? name } });
          },
        });
        for (const name of Object.keys(inputs)) {
          results[name] = await fetch(new URL(name, server.url))
            .then(res => res.text())
            .then(text => text.length > 64 ? text.length : text, e => ({ name: e.name, code: e.code }));
        }
      `,
    );
    const fetchOutOfMemory = { name: "TypeError", code: "OutOfMemory" };
    expect(results).toEqual({
      gzip: fetchOutOfMemory,
      deflate: fetchOutOfMemory,
      br: fetchOutOfMemory,
      zstd: fetchOutOfMemory,
      "br-large-window": fetchOutOfMemory,
      "zstd-large-window": "a",
      "zstd-large-window-truncated": fetchOutOfMemory,
      afterwards: "still works",
    });
  });

  it.concurrent.each(["net", "tls"])("a socket write whose rest cannot be kept (%s)", async transport => {
    const results = await runCapped(
      { key: Buffer.from(tls.key), cert: Buffer.from(tls.cert) },
      /* js */ `
        import { once } from "node:events";
        import { connect, createServer } from "node:${transport}";
        const { promise, resolve } = Promise.withResolvers();
        const server = createServer({ key: inputs.key, cert: inputs.cert }, socket => {
          socket.on("error", error => resolve(error.code));
          socket.write(Buffer.alloc(32 * 1024 * 1024));
        });
        await once(server.listen(0, "127.0.0.1"), "listening");
        const client = connect({ port: server.address().port, host: "127.0.0.1", rejectUnauthorized: false }).on("error", () => {}).pause();
        results.write = await promise;
        client.destroy();
        server.close();
      `,
    );
    expect(results).toEqual({ write: "ENOMEM" });
  });

  it.concurrent.each(["tcp", "tls"])("a socket end(data) whose rest cannot be kept (%s)", async transport => {
    const results = await runCapped(
      { key: Buffer.from(tls.key), cert: Buffer.from(tls.cert) },
      /* js */ `
        const isTls = ${transport === "tls"};
        const closed = Promise.withResolvers();
        const peerClosed = Promise.withResolvers();
        const end = socket => {
          results.end = socket.end(Buffer.alloc(32 * 1024 * 1024));
          results.countsAll = socket.bytesWritten >= 32 * 1024 * 1024;
        };
        using server = Bun.listen({
          port: 0,
          hostname: "127.0.0.1",
          tls: isTls && { key: inputs.key, cert: inputs.cert },
          socket: { data() {}, [isTls ? "handshake" : "open"]: end, close: (_, error) => closed.resolve(error?.code) },
        });
        await Bun.connect({
          port: server.port,
          hostname: "127.0.0.1",
          tls: isTls && { rejectUnauthorized: false },
          socket: { data() {}, close: (_, error) => peerClosed.resolve(error?.code) },
        });
        results.close = await closed.promise;
        results.peerClose = await peerClosed.promise;
      `,
    );
    expect(results).toEqual({ end: -1, countsAll: false, close: "ENOMEM", peerClose: "ECONNRESET" });
  });

  it.concurrent.each([
    ["no body", ""],
    ["a body that came later", "hello"],
  ])("a write whose rest cannot be kept, on the socket of an upgrade request with %s", async (_, body) => {
    const results = await runCapped(
      {},
      /* js */ `
        import { once } from "node:events";
        import { createServer } from "node:http";
        import { connect } from "node:net";
        const { promise, resolve } = Promise.withResolvers();
        const server = createServer().on("upgrade", (request, socket) => {
          let code;
          socket.on("error", error => (code = error.code)).on("close", () => resolve(code));
          request.resume().on("end", () => setImmediate(() => socket.write(Buffer.alloc(32 * 1024 * 1024))));
          client.write("${body}");
        });
        await once(server.listen(0, "127.0.0.1"), "listening");
        const client = connect(server.address().port, "127.0.0.1").on("error", () => {}).pause();
        client.write("POST / HTTP/1.1\\r\\nHost: a\\r\\nConnection: Upgrade\\r\\nUpgrade: a\\r\\nContent-Length: ${body.length}\\r\\n\\r\\n");
        results.write = await promise;
        client.destroy();
        server.close();
      `,
    );
    expect(results).toEqual({ write: "ENOMEM" });
  });

  it.concurrent("response bodies without a length", async () => {
    const results = await runCapped(
      { zstd: zstdCompressSync(Buffer.alloc(11 * MiB)) },
      /* js */ `
        import { once } from "node:events";
        import { createServer } from "node:net";
        import { Readable } from "node:stream";
        const pieces = Array(11).fill(Buffer.alloc(1024 * 1024));
        const server = createServer(socket =>
          socket.on("error", () => {}).once("data", request => {
            if (request.includes("/chunked")) {
              socket.write("HTTP/1.1 200 OK\\r\\nTransfer-Encoding: chunked\\r\\n\\r\\n" + (11 * 1024 * 1024).toString(16) + "\\r\\n");
              return Readable.from(pieces).pipe(socket, { end: false });
            }
            const isPlain = request.includes("/plain");
            const status = request.includes("/error") ? "500 Error" : "200 OK";
            socket.write("HTTP/1.1 " + status + "\\r\\n" + (isPlain ? "" : "Content-Encoding: zstd\\r\\n") + "\\r\\n");
            if (isPlain) Readable.from(pieces).pipe(socket, { end: false });
            else socket.end(inputs.zstd);
          }),
        );
        await once(server.listen(0, "127.0.0.1"), "listening");
        const endpoint = "http://127.0.0.1:" + server.address().port;
        const s3 = new Bun.S3Client({ accessKeyId: "t", secretAccessKey: "t", endpoint, bucket: "b" });
        results.plain = await (await fetch(endpoint + "/plain")).bytes().then(bytes => bytes.length, e => e.code);
        results.zstd = await (await fetch(endpoint + "/zstd")).bytes().then(bytes => bytes.length, e => e.code);
        results.s3 = await s3.file("zstd").bytes().then(bytes => bytes.length, e => e.code);
        results.s3Chunked = await s3.file("chunked").bytes().then(bytes => bytes.length, e => e.code);
        results.s3Error = await s3.file("error").stream().getReader().read().catch(e => e.code);
        for (const [name, stream] of [
          ["plainStream", (await fetch(endpoint + "/plain")).body],
          ["zstdStream", (await fetch(endpoint + "/zstd")).body],
          ["s3Stream", s3.file("zstd").stream()],
        ]) {
          results[name] = await stream.bytes().then(bytes => bytes.length, describeError);
        }
        server.close();
      `,
    );
    expect(results).toEqual({
      plain: "OutOfMemory",
      zstd: "OutOfMemory",
      s3: "OutOfMemory",
      s3Chunked: "OutOfMemory",
      s3Error: "OutOfMemory",
      plainStream: outOfMemory,
      zstdStream: outOfMemory,
      s3Stream: outOfMemory,
    });
  });

  it.concurrent.each([
    ["identity", () => Buffer.alloc(11 * MiB)],
    ["gzip", () => zlib.gzipSync(Buffer.alloc(11 * MiB), { level: 0 })],
  ])("a response body whose stream starts after the allocation failed (%s)", async (encoding, wire) => {
    const [go, closed] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const server = http2.createSecureServer({ ...tls, maxSessionMemory: 64 });
    server.on("stream", async (stream: http2.ServerHttp2Stream, headers) => {
      stream.on("error", () => {}).respond({ ":status": 200, "content-encoding": encoding });
      if (headers[":path"] === "/go") return go.resolve();
      stream.on("close", closed.resolve);
      await go.promise;
      stream.write(wire());
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      const results = await runCapped(
        {},
        /* js */ `
          import { readFileSync } from "node:fs";
          const url = "https://127.0.0.1:${(server.address() as AddressInfo).port}";
          const opts = { protocol: "http2", tls: { rejectUnauthorized: false } };
          const res = await fetch(url, opts);
          await fetch(url + "/go", opts);
          // Blocks until the client has given up, so nothing it reports is looked at before the stream starts.
          readFileSync(0);
          results.read = await res.body.pipeTo(new WritableStream()).catch(e => e.code);
        `,
        new ReadableStream({ start: controller => void closed.promise.then(() => controller.close()) }),
      );
      expect(results).toEqual({ read: "OutOfMemory" });
    } finally {
      server.close();
    }
  });

  it.concurrent("DecompressionStream", async () => {
    // A stream's own output is produced in small chunks, so only the codecs' window allocations can
    // fail here; the default-window brotli stream decompresses all 12 MiB to prove that.
    const zeros = Buffer.alloc(12 * MiB);
    const streams = {
      brotli: zlib.brotliCompressSync(zeros, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 1 } }),
      brotliLargeWindow: brotliWith16MiBWindow(zeros),
      zstdLargeWindow: twoBlocksWith16MiBWindow,
    };

    const results = await runCapped(
      streams,
      /* js */ `
        const decompressedLength = async (bytes, format) => {
          let length = 0;
          for await (const chunk of new Response(bytes).body.pipeThrough(new DecompressionStream(format))) {
            length += chunk.length;
          }
          return length;
        };
        for (const [name, bytes] of Object.entries(inputs)) {
          results[name] = await decompressedLength(bytes, name.startsWith("brotli") ? "brotli" : "zstd").catch(describeError);
        }
        results.afterwards = await decompressedLength(inputs.brotli, "brotli");
      `,
    );
    expect(results).toEqual({
      brotli: 12 * MiB,
      brotliLargeWindow: outOfMemory,
      zstdLargeWindow: outOfMemory,
      afterwards: 12 * MiB,
    });
  });

  it.concurrent("zlib.brotliDecompressSync()", async () => {
    const results = await runCapped(
      {
        compressed: zlib.brotliCompressSync(Buffer.alloc(12 * MiB), {
          params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 2, [zlib.constants.BROTLI_PARAM_LGWIN]: 24 },
        }),
        // A window of 24 bits, and the header of 16 MiB that are stored as they are.
        stored: Buffer.from("cfffffff", "hex"),
        afterwards: zlib.brotliCompressSync("still works"),
      },
      /* js */ `
        import { brotliDecompressSync } from "node:zlib";
        for (const [name, bytes] of Object.entries(inputs)) {
          try {
            results[name] = brotliDecompressSync(bytes).toString();
          } catch ({ code, errno }) {
            results[name] = { code, errno };
          }
        }
      `,
    );
    expect(results).toEqual({
      compressed: { code: "ERR__ERROR_ALLOC_RING_BUFFER_2", errno: -27 },
      stored: { code: "ERR__ERROR_ALLOC_RING_BUFFER_1", errno: -26 },
      afterwards: "still works",
    });
  });
});

// From Zen 4 and Sapphire Rapids on, src/jsc/bindings/highway_zstd.cpp takes blocks with 4096 or more. It counts them
// in batches of 3712 and groups of 128, by their 2 highest bits, and writes 64 codes at a time to each of 4 streams.
describe("literals compress to the same bytes on every CPU", () => {
  function generate(length: number, byte: (below: (limit: number) => number) => number) {
    let state = 1;
    const below = (limit: number) => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 8) % limit;
    };
    return Uint8Array.from({ length }, () => byte(below));
  }
  const summary = (frames: Uint8Array[]) => Bun.hash.crc32(Buffer.concat(frames)).toString(16);

  const lengths = [
    ...Array.from({ length: 40 }, (_, i) => 4090 + 7 * i),
    ...Array.from({ length: 60 }, (_, i) => 7400 + 13 * i),
    ...[-1, 0, 1, 63, 64, 65, 127, 128].map(more => 3 * 3712 + more),
    40_000,
  ];
  it.each<[string, Parameters<typeof generate>[1], string]>([
    ["below 64", below => below(1 + below(64)), "9e16bfa8"],
    ["from 64", below => 64 + below(1 + below(64)), "69fb7288"],
    ["from 128", below => 128 + below(1 + below(64)), "65b24856"],
    ["from 192", below => 255 - below(1 + below(64)), "ee68972"],
    ["below 128", below => below(1 + below(128)), "3153d744"],
    ["seldom from 64", below => (below(200) ? below(1 + below(64)) : 64 + below(192)), "9be55c96"],
    ["seldom from 128", below => (below(200) ? 32 + below(1 + below(95)) : 128 + below(128)), "b8dd43ab"],
    ["long codes", below => below(1 + below(1 + below(256))), "7d0ac514"],
    ["a code of 1 bit", below => (below(16) < 9 ? 200 : below(256)), "54f03807"],
    ["nothing to gain, and no room left", below => (below(140) ? below(256) : 200), "404d578e"],
  ])("%s", (_, byte, expected) => {
    // Short codes where the streams start and end.
    const common = byte(() => 0);
    const bytes = generate(40_000, byte).fill(common, -7);
    const inputs = lengths.map(length => bytes.slice(-length).fill(common, 0, 4));
    const frames = inputs.map(input => zstdCompressSync(input, { level: 1 }));
    expect(frames.findIndex((frame, i) => !zstdDecompressSync(frame).equals(inputs[i]))).toBe(-1);
    expect(summary(frames)).toBe(expected);
  });

  it("no room left at a level that is content with little gain", () => {
    const bytes = generate(4300, below => (below(140) ? below(256) : 200));
    expect(summary([0, 100, 200].map(less => zstdCompressSync(bytes.subarray(less), { level: 19 })))).toBe("2eedd71b");
  });

  it("a byte that only the last batch has", () => {
    const bytes = generate(3 * 3712 + 1, below => below(1 + below(64))).fill(255, -1);
    expect(summary([3712, 0].map(less => zstdCompressSync(bytes.subarray(less), { level: 1 })))).toBe("a110c272");
  });

  it("where a block is split, before anything is known about matches", () => {
    // The statistics change at the third chunk of the second block, by about as much as the splitter asks for.
    const [block, chunk] = [128 * 1024, 8192];
    const second = new Uint8Array(block).fill(65);
    second.fill(66, 3 * chunk, 3 * chunk + 3600);
    const input = Buffer.concat([new Uint8Array(block).fill(67), second]);
    const compressed = zlib.zstdCompressSync(input, {
      pledgedSrcSize: input.length,
      params: { [zlib.constants.ZSTD_c_compressionLevel]: 3 },
    });
    const expected = "28b52ffda0000004004c000008430100fcff3910028500001841424103500100ec9139837dfe6f0f";
    expect(compressed.toString("hex")).toBe(expected);
    expect(zlib.zstdDecompressSync(compressed).equals(input)).toBe(true);
  });

  const shuffled = (length: number, byte: (index: number) => number) => {
    const urn = Array.from({ length }, (_, i) => byte(i));
    return generate(length, below => urn.splice(below(urn.length), 1)[0]);
  };

  it("long codes where the room ends", () => {
    const drawn = shuffled(4065, i => (i < 56 ? 0 : 1 + ((i % 448) % 239)));
    // They are among the last 64 of the last stream, for which 107 bytes are left.
    const rare = Array.from({ length: 32 }, (_, i) => 255 - ((i < 16 ? i : 3 * i) % 16));
    const input = Buffer.from([...drawn.subarray(0, 3107), ...rare, ...drawn.subarray(3107)]);
    const [room, out] = [4174, Buffer.alloc(4174 + 64, 0x55)];
    const stream: any = zlib.createZstdCompress({ params: { [zlib.constants.ZSTD_c_compressionLevel]: 1 } });
    stream._handle.writeSync(zlib.constants.ZSTD_e_end, input, 0, input.length, out, 0, room);
    expect([...stream._writeState]).toEqual([room - 10 - input.length, 0]);
    expect(out.subarray(room)).toEqual(Buffer.alloc(64, 0x55));
    stream.close();
  });

  const trained = readFileSync(path.join(__dirname, "../../../../src/zstd/decoder/tests/fixtures/dictionary"));

  it("little room left, and just enough gain", () => {
    const drawn = shuffled(4032, i => (i < 384 ? i % 4 : 4 + (i % 252)));
    // The last stream ends with short codes, of which no three in a row come twice.
    const short = Array.from("0001002003011012013021022023031032033111211312212313213322232333", Number);
    const frame = zlib.zstdCompressSync(Buffer.from([...drawn.subarray(0, 3072), ...short, ...drawn.subarray(3072)]), {
      // Its ID makes the header longer.
      dictionary: trained,
      // The least that is written to directly.
      chunkSize: 4174,
      params: { [zlib.constants.ZSTD_c_compressionLevel]: 19, [zlib.constants.ZSTD_c_minMatch]: 4 },
    });
    expect([frame.length, summary([frame])]).toEqual([4089, "d369641b"]);
  });

  it("with the codes of a dictionary, which can have 12 bits", () => {
    // 8 codes each of 4 to 9 bits, and 64 of 12 bits.
    const weights = Array.from({ length: 112 }, (_, symbol) => (symbol < 48 ? 9 - (symbol >> 3) : 1));
    const tree = [127 + 111, ...Array.from({ length: 56 }, (_, i) => weights[2 * i] * 17)];
    const dictionary = Buffer.concat([trained.subarray(0, 8), Buffer.from(tree), trained.subarray(9 + trained[8])]);

    const byCode = weights.flatMap((weight, symbol) => Array(1 << (weight - 1)).fill(symbol));
    const bytes = generate(9000, below => byCode[below(4096)]);
    const longest = generate(81, below => 48 + below(64));
    for (let i = 0; i < 9; i++) bytes.set(longest.subarray(9 * i, 9 * i + 9), 100 + 1001 * i);
    const frames = [4400, 5001, 9000].map(length => zlib.zstdCompressSync(bytes.subarray(0, length), { dictionary }));
    // Behind the headers of the frame and of the block: there is no other tree, and how many literals there are.
    const headers = frames.map(frame => frame.readUInt32LE(14));
    expect(headers.map(header => [header & 3, (header >> 4) & 0x3fff])).toEqual(
      [4396, 4997, 8944].map(count => [3, count]),
    );
    expect(summary(frames)).toBe("dfdb0f99");
  });

  it("three of them, from where a match of 3 bytes is too far back", () => {
    const some = generate(4000, below => below(16));
    const rare = generate(2000, below => 128 + below(128));
    const frames = [256 * 1024 - 1, 256 * 1024].map(far => {
      const bytes = new Uint8Array(far + 2000);
      bytes.set(some.subarray(0, 2000));
      bytes.set(some.subarray(2000), far);
      // What is around them differs, so that no longer match has them.
      for (let at = 50; at < 2000; at += 50) {
        bytes.set([100, ...rare.subarray(at, at + 3), 101], at);
        bytes.set([102, ...rare.subarray(at, at + 3), 103], far + at);
      }
      return zstdCompressSync(bytes, { level: 18 });
    });
    expect([...frames.map(it => it.length), summary(frames)]).toEqual([2414, 2414, "514b4b6"]);
  });

  it("a whole block", () => {
    const bytes = generate(128 * 1024, below => below(1 + below(64)));
    expect(summary([0, 1, 200].map(less => zstdCompressSync(bytes.subarray(less), { level: 1 })))).toBe("3ed66f41");
  });
});

it.each([1, 2, 3, 4, 5, 6])("a long write after a short flush keeps track of the recent offsets at level %d", level => {
  const source = readFileSync(__filename);
  const out = Buffer.alloc(16384);
  for (let start = 0; start < 4000; start += 200) {
    // A frame starts with the offsets 1, 4 and 8.
    const input = Buffer.concat([
      source.subarray(start, start + 200),
      Buffer.from(`${start}<abcdefgh>abcdefg>abcdefg>abcdefg>abcdefg`),
      source.subarray(start + 200, start + 5000),
    ]);
    const stream: any = zlib.createZstdCompress({ params: { [zlib.constants.ZSTD_c_compressionLevel]: level } });
    stream._handle.writeSync(zlib.constants.ZSTD_e_flush, input, 0, 200, out, 0, out.length);
    const used = out.length - stream._writeState[0];
    stream._handle.writeSync(zlib.constants.ZSTD_e_end, input, 200, input.length - 200, out, used, out.length - used);
    expect(zstdDecompressSync(out.subarray(0, out.length - stream._writeState[0])).equals(input)).toBe(true);
    stream.close();
  }
});

function noise(length: number, seed: number, mask = 255) {
  const bytes = Buffer.alloc(length);
  for (let i = 0; i < length; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) | 0;
    bytes[i] = (seed >>> 24) & mask;
  }
  return bytes;
}

it("a frame that starts with a pattern does not depend on the frames before it", () => {
  const { ZSTD_c_compressionLevel: level, ZSTD_c_windowLog: windowLog } = zlib.constants;
  // Tables from `zstd --train`, the recent offsets 1, 2 and 3, and 4 bytes of content.
  const dictionary = Buffer.from(
    "37a430ecf68aed403c10b8da3407fcffffffffffffffef953e352293e89d926823b4491239a978d5a8b19905fecc8d88667f0142b38f8888f8ffbb89e8ff47690be8892704b3000010140c8a0553f1a4760b0004e0cc90cac68e4a49236996e4300c430819630c21840011181118110000000000a4324894991e261d43c88c800800000000000000" +
      "010000000200000003000000" +
      "6564207b",
    "hex",
  );
  const text = readFileSync(import.meta.path);
  const input = Buffer.concat([Buffer.alloc(1024, "abc"), text]);
  const others = [text.subarray(20000, 40000), noise(20000, 1, 7), noise(30000, 4, 0x91)];
  const frames = others.map(other => {
    zlib.zstdCompressSync(other, { params: { [level]: 9 } });
    return zlib.zstdCompressSync(input, { dictionary, params: { [level]: 9, [windowLog]: 10 } });
  });
  expect(frames.map(frame => Bun.hash(frame))).toEqual(frames.map(() => Bun.hash(frames[0])));
  expect(zlib.zstdDecompressSync(frames[0], { dictionary }).equals(input)).toBe(true);
});

it.each([5, 16, 19])("workers take long matches that go back further than their overlap at level %d", level => {
  const half = noise(1 << 20, 2);
  const input = Buffer.concat([half, half]);
  const c = zlib.constants;
  const frame = zlib.zstdCompressSync(input, {
    params: {
      [c.ZSTD_c_compressionLevel]: level,
      [c.ZSTD_c_enableLongDistanceMatching]: 1,
      [c.ZSTD_c_nbWorkers]: 2,
      [c.ZSTD_c_jobSize]: 512 << 10,
      [c.ZSTD_c_overlapLog]: 1,
    },
  });
  expect(frame.length).toBeLessThan(half.length * 1.05);
  expect(zlib.zstdDecompressSync(frame).equals(input)).toBe(true);
});

it.each([3, 5, 9, 13])("matches go as far back as a window of 32 MB allows at level %d", level => {
  const piece = noise(1 << 16, 3);
  const input = Buffer.alloc(17 << 20);
  piece.copy(input);
  piece.copy(input, input.length - piece.length);
  const c = zlib.constants;
  const frame = zlib.zstdCompressSync(input, {
    params: { [c.ZSTD_c_compressionLevel]: level, [c.ZSTD_c_windowLog]: 25 },
  });
  expect(frame.length).toBeLessThan(piece.length * 1.25);
  expect(zlib.zstdDecompressSync(frame).equals(input)).toBe(true);
});

it.each([1, 3, 5, 6, 12, 15, 19])("versions of a file match once the first is out of reach at level %d", level => {
  let version = Buffer.from(noise(30000, 5).toString("base64"));
  const versions: Buffer[] = [];
  for (let i = 0; i < 24; i++) {
    const at = (i * 7919) % 39000;
    version = Buffer.concat([version.subarray(0, at), noise(40, i), version.subarray(at + 7)]);
    versions.push(version);
  }
  const input = Buffer.concat(versions);
  const c = zlib.constants;
  const frame = zlib.zstdCompressSync(input, {
    params: { [c.ZSTD_c_compressionLevel]: level, [c.ZSTD_c_windowLog]: 17 },
  });
  expect(frame.length).toBeLessThan(45000);
  expect(zlib.zstdDecompressSync(frame).equals(input)).toBe(true);
});

// https://github.com/oven-sh/bun/issues/50501
describe("a new version of a file", () => {
  function stylesheet(length: number, indent = 2) {
    const words = "color margin padding border display flex none auto 0 1px 2rem solid #fff #212529 inherit center";
    const word = words.split(" ");
    const picks = noise(4 * 1400, 8);
    let text = "";
    for (let i = 0; i < picks.length; i += 4) {
      const [a, b, c, d] = [picks[i], picks[i + 1], picks[i + 2], picks[i + 3]];
      if (a < 64) text += `}\n.${word[c >> 4]}-${i} {\n`;
      text += `${Buffer.alloc(indent * (1 + (b >> 6)), " ")}${word[a & 15]}-${word[b & 15]}: ${word[c & 15]} ${d};\n`;
    }
    return Buffer.from(word.map(it => text.replaceAll(it, it.toUpperCase())).join("")).subarray(0, length);
  }
  /** Both versions. On average, one in `spacing` bytes gives way to the next of `edits`. */
  function edited(old: Buffer, spacing: number, edits = [""]) {
    const text = old.toString("latin1");
    let kept = "";
    for (let at = 0, i = 0; at < text.length; i++) {
      const end = at + 1 + ((gaps[i] * spacing) >> 7);
      kept += text.slice(at, end) + edits[i % edits.length];
      at = end + 1;
    }
    return [old, Buffer.from(kept, "latin1")];
  }
  const params = (level: number | string) => ({ [zlib.constants.ZSTD_c_compressionLevel]: +level });
  function decoded(frame: Buffer, input: Buffer, dictionary?: Buffer) {
    expect(zlib.zstdDecompressSync(frame, { dictionary }).equals(input)).toBe(true);
    return frame.length;
  }
  function sizeOf(input: Buffer, dictionary: Buffer | undefined, params: Record<number, number>) {
    return decoded(zlib.zstdCompressSync(input, { dictionary, params }), input, dictionary);
  }
  /** A write ends at each of `ends`. */
  async function streamedSizeOf(input: Buffer, options: zlib.ZstdOptions & { dictionary: Buffer }, ends: number[]) {
    const stream = zlib.createZstdCompress(options);
    const output = Array.fromAsync(stream);
    ends.forEach((end, i) => stream.write(input.subarray(ends[i - 1], end)));
    stream.end(input.subarray(ends.at(-1)));
    return decoded(Buffer.concat(await output), input, options.dictionary);
  }
  const steps = (input: Buffer, step: number) => Array.from({ length: input.length / step }, (_, i) => (i + 1) * step);
  const flush = zlib.constants.ZSTD_e_flush;

  it.each([5, 9, 12, 13, 14, 19, 22])("repeats the most recent offset less one at level %d", level => {
    const dictionary = noise(2000, 10);
    const input = Buffer.concat([0, 401, 802, 1203].map(start => dictionary.subarray(start, start + 400)));
    // What zstd 1.5.7 writes at levels 12 to 19.
    expect(zlib.zstdCompressSync(input, { dictionary, params: params(level) }).toString("hex")).toBe(
      "28b52ffd604005850000089104042c8d2f34bed0f802e3f4f90a",
    );
  });

  let sheet: Buffer, indented: Buffer, gaps: Buffer, manyLines: Record<number, Buffer>;
  beforeAll(() => {
    [sheet, indented, gaps] = [stylesheet(270000), stylesheet(40000, 4), noise(10000, 9)];
    manyLines = { 8: drawn(8), 24: drawn(24) };
  });
  const start = (length: number) => sheet.subarray(0, length);
  const replaced = (old: Buffer, edit: (text: string) => string) => [old, Buffer.from(edit(old.toString()))];
  function records() {
    const text = noise(300, 13).toString("hex");
    const lines = Array.from({ length: 100 }, (_, i) => `${text.slice(0, 350)}${i * 7919}${text.slice(350)}\n`);
    return edited(Buffer.from(lines.join("")), 1000);
  }
  function zeros() {
    const head = noise(300, 11);
    const numbers = BigUint64Array.from(noise(8000, 12), it => BigInt(it + 1));
    const kept = [head.subarray(0, 100), head.subarray(101, 200), head.subarray(201)];
    return [Buffer.concat([head, Buffer.from(numbers.buffer)]), Buffer.concat([...kept, Buffer.alloc(60000)])];
  }

  // By level, what zstd 1.5.7 needs. Below level 13, or 16 for more than 256 KB, what it needs at that one.
  describe.each<[string, () => Buffer[], number, Record<number, number>]>([
    ["900 bytes lack one in 20", () => edited(start(900), 20), 1.1, { 5: 68, 11: 68, 13: 68, 19: 67 }],
    ["1800 bytes lack one in 20", () => edited(start(1800), 20), 1.1, { 7: 101, 12: 101, 13: 101, 19: 100 }],
    ["12000 bytes lack one in 60", () => edited(start(12000), 60), 1.1, { 11: 268, 13: 268, 14: 266, 19: 265 }],
    ["40000 bytes lack one in 10", () => edited(start(40000), 10), 1.1, { 12: 5814, 13: 5814, 16: 3756, 22: 3756 }],
    ["40000 bytes lack one in 10, with less effort", () => edited(start(40000), 10), 1.2, { 14: 3884, 15: 3867 }],
    ["40000 bytes lack one in 20", () => edited(start(40000), 20), 1.1, { 11: 2703, 13: 2703, 14: 1919, 19: 1854 }],
    [
      "40000 bytes lack one in 60",
      () => edited(start(40000), 60),
      1.1,
      { 9: 911, 13: 911, 14: 789, 15: 777, 16: 767, 17: 767, 18: 767, 19: 767, 20: 767, 21: 767, 22: 767 },
    ],
    ["40000 bytes lack one in 400", () => edited(start(40000), 400), 1.1, { 5: 189, 13: 189, 14: 186, 19: 186 }],
    ["150000 bytes lack one in 30", () => edited(start(150000), 30), 1.1, { 9: 7654, 13: 7654, 14: 6461, 19: 5391 }],
    ["270000 bytes lack one in 60", () => edited(start(270000), 60), 1.1, { 15: 5864, 16: 5864, 19: 5167 }],
    ["records that are alike lack one in 1000", records, 1.1, { 5: 131, 13: 131, 14: 131, 19: 131, 22: 126 }],
    ["zeros follow two bytes that lack", zeros, 1.1, { 5: 29, 9: 29, 13: 29, 19: 29 }],
    [
      "spaces are gone",
      () => replaced(start(40000), it => it.replaceAll(": ", ":").replaceAll(" {", "{")),
      1.1,
      { 5: 1125, 13: 1125, 14: 1101, 19: 1121 },
    ],
    [
      "lines are indented less",
      () => replaced(indented, it => it.replaceAll("\n ", "\n")),
      1.15,
      { 5: 871, 13: 871, 14: 820, 15: 639, 19: 574, 22: 574 },
    ],
    ["one in 60 is replaced", () => edited(start(40000), 60, ["?", "!", "~"]), 1.1, { 5: 925, 9: 925, 13: 925 }],
    [
      "one in 60 lacks or is replaced",
      () => edited(start(40000), 60, ["", "?", "", "", "!"]),
      1.1,
      { 9: 1120, 13: 1120, 14: 988, 19: 964 },
    ],
  ])("%s", (_, versions, slack, sizes) => {
    let dictionary: Buffer, input: Buffer;
    beforeAll(() => {
      [dictionary, input] = versions();
    });
    it.each(Object.entries(sizes))("with the old one as the dictionary at level %s", (level, size) => {
      expect(sizeOf(input, dictionary, params(level))).toBeLessThan(size * slack);
    });
  });

  /** What follows a line is no hint where it is from. */
  function drawn(kinds: number) {
    const kind = Array.from(
      { length: kinds },
      (_, i) => `  ${noise(6 + (i % 7) * 3, 20 + i).toString("hex")}: ${i}px;\n`,
    );
    return Buffer.from(Array.from(noise(6000, 14), it => kind[it % kinds]).join(""));
  }
  const lines = (length: number, kinds: 8 | 24 = 24) => manyLines[kinds].subarray(0, length);
  function relined(old: Buffer, added: number, dropped: number) {
    const all = old.toString().split("\n");
    const picks = noise(all.length, 15);
    const kept: string[] = [];
    for (let i = 0; i < all.length; i++) {
      if (picks[i] % 16 === 0) {
        const from = (picks[i] * all.length) >> 8;
        kept.push(...all.slice(from, from + added));
        i += dropped;
      }
      kept.push(all[i] ?? "");
    }
    return [old, Buffer.from(kept.join("\n"))];
  }
  const behind = (head: Buffer, [old, input]: Buffer[]) => [old, Buffer.concat([head, input])];
  const inOne = (versions: Buffer[]) => [undefined, Buffer.concat(versions)];
  const swapped = ([old, input]: Buffer[]) => {
    return [old, Buffer.concat([input.subarray(input.length >> 1), input.subarray(0, input.length >> 1)])];
  };
  function without(old: Buffer, every: number) {
    return [old, Buffer.from(old.toString("latin1").replace(RegExp(`([^]{${every - 1}})[^]`, "g"), "$1"), "latin1")];
  }
  /** Each version is an edit of the one before. */
  function versions(first: Buffer, known: number[], wanted: number, edits = [""], spacing = 1500) {
    const all = [first];
    for (let i = 0; i < 3; i++) all.push(edited(all[i], spacing + i, edits)[1]);
    return [Buffer.concat(known.map(it => all[it])), all[wanted]];
  }
  /** Up to `head`, something is added behind each `every` bytes. The rest lacks one in 100. */
  function busy(
    old: Buffer,
    head: number,
    every: number,
    added = (at: number) => String.fromCharCode(128 + ((at * 7) % 127)),
  ) {
    let text = "";
    let at = 0;
    for (; at < head; at += every) text += old.toString("latin1", at, at + every) + added(at);
    return [old, Buffer.concat([Buffer.from(text, "latin1"), edited(old.subarray(at), 100)[1]])];
  }
  const flipped = (old: Buffer, every: number) => [old, Buffer.from(old.map((it, i) => ((i + 1) % every ? it : ~it)))];
  function overwritten(old: Buffer, spacing: number, width: number) {
    const input = Buffer.from(old);
    for (let at = 0, i = 0; (at += 4 + ((gaps[i++] * spacing) >> 7)) + width < old.length; at += width) {
      input.fill(1 + (i % 7), at, at + width);
    }
    return [old, input];
  }
  /** Behind each `every` bytes, `dropped` bytes give way to `added` others. */
  function patched([old, input]: Buffer[], every: number, added: number, dropped: number) {
    const parts: Buffer[] = [];
    for (let at = 0; at < input.length; at += every + dropped) {
      parts.push(input.subarray(at, at + every), noise(added, at + 1, 63));
    }
    return [old, Buffer.concat(parts)];
  }
  function cut(old: Buffer, spacing: number) {
    const parts: Buffer[] = [];
    for (let at = 0, i = 0; at < old.length; at += 1 + ((i++ * 7) % 40)) {
      parts.push(old.subarray(at, (at += 1 + ((gaps[i] * spacing) >> 7))));
    }
    return [old, Buffer.concat(parts)];
  }
  const periodic = (length: number, period: number) => Buffer.alloc(length, noise(period, period));
  type Form = (below: (limit: number) => number) => string;
  const forms = {
    sensor: it => `temp=2${it(10)} hum=4${it(10)} pres=101${it(10)} bat=9${it(10)}\n`,
    log: it => `2026-01-01T00:${10 + it(50)}:${10 + it(50)}Z INFO id=${it(250)}${it(250)} took ${it(250)}ms\n`,
    signs: it => `x=${it(2) ? "-" : ""}1.0;y=${it(2) ? "-" : ""}1.0;z=${it(2) ? "-" : ""}0.5\n`,
    flags: it => `{"a":${it(2)},"bb":${it(9)},"ccc":${it(2)},"dddd":${it(9)}}\n`,
  } satisfies Record<string, Form>;
  function filled(form: Form, count: number, seed: number) {
    const picks = noise(8 * count, seed);
    let i = 0;
    return Buffer.from(Array.from({ length: count }, () => form(limit => picks[i++] % limit)).join(""));
  }
  /** What is in front of both versions has nothing but its form in common. */
  function afterForms(form: Form, count: number, seed: number) {
    return edited(lines(30000), 40).map((it, i) => Buffer.concat([filled(form, count, seed + i), it]));
  }
  const pixels = (seed: number) => without(Buffer.from(noise(12000, seed).map((it, i) => (i % 4 < 3 ? it : 255))), 4);
  const after = (head: Buffer, [old, input]: Buffer[]) => [Buffer.concat([head, old]), input];
  const letters = ["a", "b", "c", "d", "e"];
  const holed = ([old, input]: Buffer[]) => [old, Buffer.concat([input.subarray(0, 3000), input.subarray(8000)])];
  function triples() {
    const text = noise(300, 13).toString("hex");
    const line = (i: number) => `${text.slice(0, 300)}${((i / 3) | 0) * 7919}${text.slice(300)}\n`;
    return Buffer.from(Array.from({ length: 60 }, (_, i) => line(i)).join(""));
  }
  function twice() {
    const all = lines(24000);
    const parts = [all.subarray(0, 12000), all.subarray(1000, 7000), all.subarray(12000)];
    return replaced(Buffer.concat(parts), it => it.replaceAll("7px", "7p"));
  }
  function key(length: number) {
    const text = noise(length, 21).toString("base64").slice(0, length);
    return [Buffer.from(text.replace(/.{4}/g, "$&-")), Buffer.from(text)];
  }
  function dump(rows: number) {
    const hex = noise(16 * rows, 23).toString("hex");
    const row = (i: number) => hex.slice(32 * i, 32 * i + 32).replace(/.{4}/g, "$& ");
    const text = Array.from({ length: rows }, (_, i) => `${(16 * i).toString(16).padStart(8, "0")}: ${row(i)}\n`);
    return replaced(Buffer.from(text.join("")), it => it.replaceAll(" ", ""));
  }
  function runs(picks: Buffer, longest: number, byte: (pick: number) => number) {
    const run = (i: number) => Buffer.alloc(1 + (picks[2 * i] % longest), byte(picks[2 * i + 1]));
    return Buffer.concat(Array.from({ length: picks.length / 2 }, (_, i) => run(i)));
  }

  /** What zstd 1.5.7 needs at level 19, and by level, how many times as much is too much. */
  type Case = [name: string, both: () => (Buffer | undefined)[], size: number, slacks: Record<number, number>];
  function isSmall(...[, both, size, slacks]: Case) {
    let dictionary: Buffer | undefined, input: Buffer;
    beforeAll(() => {
      [dictionary, input] = both() as [Buffer | undefined, Buffer];
    });
    it.each(Object.entries(slacks))("at level %s", (level, slack) => {
      expect(sizeOf(input, dictionary, params(level))).toBeLessThan(size * slack);
    });
  }
  describe.each<Case>([
    ["8 kinds of lines lack one in 8", () => edited(lines(3000, 8), 8), 503, { 5: 1.1 }],
    ["8 kinds of lines lack one in 30", () => edited(lines(12000, 8), 30), 725, { 5: 0.75, 12: 0.75 }],
    ["24 kinds of lines lack every 40th", () => without(lines(40000), 40), 303, { 9: 1.2, 14: 1.25, 15: 1.1 }],
    [
      "24 kinds of lines lack spaces",
      () => replaced(lines(40000), it => it.replaceAll(": ", ":")),
      1555,
      { 13: 0.55, 16: 0.55, 19: 0.6 },
    ],
    ["lines are gone from 3000 bytes", () => relined(lines(3000), 0, 3), 42, { 5: 1.1, 14: 1.15 }],
    ["lines are gone from 40000 bytes", () => relined(lines(40000), 0, 3), 241, { 11: 1.25, 16: 1.25, 19: 1.2 }],
    ["lines are new", () => relined(lines(40000), 3, 0), 517, { 5: 1.35, 13: 1.2, 14: 1.3, 17: 1.25 }],
    ["the halves have changed places", () => swapped(edited(lines(60000), 12)), 7035, { 11: 1.2 }],
    [
      "the halves of 8 kinds of lines have changed places",
      () => swapped(edited(lines(20000, 8), 40)),
      681,
      { 11: 2.4 },
    ],
    ["the halves lack one in 16", () => swapped(edited(lines(30000), 16)), 2708, { 9: 1.09, 11: 0.85 }],
    ["the halves lack one in 12", () => swapped(edited(lines(40000), 12)), 4743, { 13: 0.87 }],
    ["5000 bytes are gone", () => holed(edited(lines(30000), 60)), 524, { 5: 3.6, 9: 1.3 }],
    ["one in 10 lacks or is replaced", () => edited(lines(30000), 10, ["", "\x01", "\x01"]), 4245, { 16: 1.08 }],
    ["the first 8000 bytes have got more", () => busy(lines(40000), 8000, 12), 2306, { 5: 1.5 }],
    ["the first 20000 bytes have got more", () => busy(lines(40000, 8), 20000, 12), 3382, { 9: 1.8, 13: 1.35 }],
    [
      "601 bytes again and again have got more",
      () => busy(Buffer.alloc(12000, noise(601, 28, 3)), 12000, 12),
      1673,
      { 5: 1.15 },
    ],
    ["50 bytes are new in front of 3000", () => behind(noise(50, 16), edited(lines(3000), 100)), 120, { 14: 1.1 }],
    ["12 bytes are new in front of 1000", () => behind(noise(12, 16), edited(lines(1000), 40)), 65, { 5: 0.99 }],
    [
      "50 bytes are new in front of 150000",
      () => behind(noise(50, 16), edited(start(150000), 100)),
      1914,
      { 5: 1.15, 14: 1.1 },
    ],
    [
      "5000 bytes are new in front of 150000",
      () => behind(noise(5000, 16), edited(lines(150000, 8), 100)),
      6987,
      { 19: 1.15 },
    ],
    ["more than a block lacks one in 30", () => edited(lines(150000, 8), 30), 9690, { 9: 0.7, 14: 0.7 }],
    ["3000 bytes lack one in 8", () => edited(start(3000), 8), 362, { 5: 1.25, 9: 1.25 }],
    ["2 letters lack one in 30", () => edited(noise(12000, 24, 1), 30), 503, { 11: 1.1, 14: 1.1 }],
    ["2 letters lack one in 100", () => edited(noise(12000, 24, 1), 100), 194, { 5: 1.1 }],
    ["4 letters lack one in 12", () => edited(noise(3000, 24, 3), 12), 362, { 5: 1.34 }],
    ["4 letters lack one in 30", () => edited(noise(6000, 24, 3), 30), 274, { 5: 1.3 }],
    [
      "bytes are added, replaced or gone",
      () => edited(start(12000), 30, ["\x01\x02\x03", "\x04\x05\x06\x07\x08", ""]),
      1246,
      { 5: 1.3, 12: 1.2 },
    ],
    [
      "semicolons are doubled behind 100 new bytes",
      () =>
        behind(
          noise(100, 16, 63),
          replaced(start(20000), it => it.replaceAll(";", ";;")),
        ),
      1617,
      { 5: 1.4, 9: 1.3 },
    ],
    ["dashes are gone", () => key(40000), 14386, { 5: 0.1, 13: 0.1, 19: 0.1 }],
    ["pixels are not transparent any more", () => pixels(22), 485, { 13: 1.1, 19: 1.1 }],
    ["other pixels are not either", () => pixels(16), 606, { 12: 1.2, 19: 0.8 }],
    ["every 6th byte is gone", () => without(start(12000), 6), 779, { 13: 0.8, 19: 0.9 }],
    ["16 letters lack every 5th", () => without(noise(40000, 30, 15), 5), 7195, { 5: 0.4 }],
    ["every 7th byte of lines is another one", () => flipped(lines(3000), 7), 339, { 5: 1.4 }],
    ["2 bytes at a time are overwritten", () => overwritten(lines(12000), 20, 2), 753, { 12: 2.23 }],
    ["5 bytes at a time are overwritten", () => overwritten(start(40000), 20, 5), 2745, { 5: 2.4 }],
    [
      "1000 bytes again and again have got more",
      () => busy(Buffer.alloc(12000, noise(1000, 28, 3)), 12000, 12),
      2740,
      { 5: 1.19 },
    ],
    [
      "more short runs lack one in 30",
      () =>
        edited(
          runs(noise(6000, 33), 30, it => 32 * (it & 3)),
          30,
        ),
      1640,
      { 13: 1.62 },
    ],
    ["8 bytes give way to 8", () => patched(edited(lines(40000, 8), 20), 3000, 8, 8), 3567, { 5: 0.8 }],
    ["9 bytes give way to 9", () => patched(edited(lines(40000), 100), 3000, 9, 9), 664, { 7: 1.4, 16: 1.1, 19: 1.1 }],
    ["9 bytes give way to 9 more often", () => patched(edited(lines(12000, 8), 100), 300, 9, 9), 577, { 14: 1.3 }],
    ["15 bytes give way to 12", () => patched(edited(lines(40000), 100), 3000, 12, 15), 747, { 5: 1.1, 14: 1.1 }],
    ["100 bytes give way to 100", () => patched(edited(lines(40000), 100), 3000, 100, 100), 1583, { 5: 1.1, 19: 1.1 }],
    ["200 bytes at a time are gone", () => patched(edited(lines(40000), 20), 3000, 0, 200), 2465, { 9: 1.2 }],
    ["the first of 7000 bytes is gone", () => after(noise(1, 16), edited(lines(7000), 60)), 178, { 5: 1.1 }],
    ["8 bytes are new in front of 7000", () => behind(noise(8, 16), edited(lines(7000), 60)), 187, { 12: 1.1 }],
    ["2 bytes again and again lack one in 1000", () => edited(periodic(140000, 2), 1000), 508, { 16: 0.94 }],
    ["8 bytes again and again lack one in 260", () => edited(periodic(140000, 8), 260), 1389, { 13: 0.75 }],
    ["25 bytes again and again lack one in 100", () => edited(periodic(140000, 25), 100), 2533, { 12: 0.76 }],
    ["25 bytes again and again lack one in 1000", () => edited(periodic(40000, 25), 1000), 161, { 19: 0.9 }],
    ["100 bytes again and again lack up to 40", () => cut(periodic(12000, 100), 260), 163, { 16: 1.1 }],
    ["one in 6 is replaced in more lines", () => edited(lines(12000, 8), 6, letters), 2754, { 5: 0.95 }],
    ["one in 8 is replaced in lines", () => edited(lines(3000), 8, ["\x01"]), 344, { 12: 1.17 }],
    ["every 5th of 40000 bytes is another one", () => flipped(start(40000), 5), 5163, { 5: 1.25 }],
    ["other readings are in front", () => afterForms(forms.sensor, 400, 40), 2297, { 12: 1.08 }],
    ["other logs are in front", () => afterForms(forms.log, 1500, 42), 12103, { 12: 1.07 }],
    ["other signs are in front", () => afterForms(forms.signs, 400, 40), 1248, { 13: 1.17 }],
    ["other flags are in front", () => afterForms(forms.flags, 400, 40), 1835, { 12: 1.15 }],
    ["every 7th byte of more lines is another one", () => flipped(lines(12000), 7), 1344, { 5: 1.15 }],
    ["one in 8 is replaced in more lines", () => edited(lines(40000, 8), 8, ["\x01"]), 6031, { 16: 0.8 }],
    [
      "9 bytes give way to 9 among many edits",
      () => patched(edited(lines(40000, 8), 20), 3000, 9, 9),
      3515,
      { 7: 0.8 },
    ],
    ["9 bytes give way to 9 all the time", () => patched(edited(lines(40000), 20), 300, 9, 9), 3965, { 14: 1.1 }],
    [
      "15 bytes give way to 12 among many edits",
      () => patched(edited(lines(40000, 8), 20), 3000, 12, 15),
      3525,
      { 5: 0.8 },
    ],
    ["14 bytes give way to 20", () => patched(edited(lines(12000, 8), 100), 300, 20, 14), 972, { 5: 1.2 }],
    ["60 of 100 bytes are gone", () => patched([start(12000), start(12000)], 40, 0, 60), 253, { 12: 1.04 }],
    ["4 bytes again and again lack one in 260", () => edited(periodic(140000, 4), 260), 1360, { 12: 0.88 }],
    ["one in 5 lacks or gives way to one or two", () => edited(noise(3000, 30), 5, ["", "x", "yz"]), 688, { 5: 1.22 }],
    ["many other readings are in front", () => afterForms(forms.sensor, 3000, 40), 9261, { 12: 1.09 }],
    ["one in 6 is replaced in 40000 bytes of lines", () => edited(lines(40000, 8), 6, ["\x01"]), 6899, { 5: 1.2 }],
    [
      "8 kinds of lines lack one in 30 behind the old ones",
      () => inOne(edited(lines(12000, 8), 30)),
      1215,
      { 16: 1.12 },
    ],
    ["every 5th byte is another one", () => flipped(noise(40000, 30), 5), 8045, { 5: 1.1 }],
    ["every 5th of 16 letters is another one", () => flipped(noise(40000, 30, 15), 5), 24073, { 5: 0.2, 7: 0.19 }],
    ["one in 3 of 64 letters is replaced", () => edited(noise(40000, 30, 63), 3, letters), 11743, { 5: 1.83 }],
    ["one in 4 of 16 letters is replaced", () => edited(noise(12000, 30, 15), 4, ["\x01"]), 1911, { 5: 1.28 }],
    ["one in 4 gives way to one or two", () => edited(noise(3000, 30), 4, ["\x01\x02", "\x03"]), 1312, { 5: 1.15 }],
    ["one in 6 is replaced", () => edited(start(12000), 6, letters), 1801, { 12: 1.5 }],
    ["one in 6 is replaced in lines", () => edited(lines(3000, 8), 6, letters), 485, { 12: 1.65 }],
    ["one in 6 lacks or is replaced", () => edited(start(40000), 6, ["", "\x01"]), 8123, { 7: 1.28 }],
    ["one in 10 lacks or is replaced in lines", () => edited(lines(40000), 10, ["", "\x01"]), 6086, { 7: 1.06 }],
    [
      "short runs lack one in 30",
      () =>
        edited(
          runs(noise(400, 33), 30, it => 32 * (it & 3)),
          30,
        ),
      152,
      { 5: 1.38 },
    ],
    [
      "40 bytes again and again lack one in 300",
      () => edited(Buffer.alloc(40000, noise(40, 28, 63)), 300),
      423,
      { 12: 0.595 },
    ],
    ["40 bytes are new in front of 3000", () => behind(noise(40, 32), edited(lines(3000), 30)), 174, { 5: 1.2 }],
    ["40 bytes are in front of the old one", () => after(noise(40, 32), edited(lines(12000), 70)), 249, { 9: 1.1 }],
    [
      "2000 bytes are in front of the old one",
      () => after(noise(2000, 32), edited(lines(40000), 70)),
      717,
      { 5: 1.1, 16: 1.1 },
    ],
    ["lines lack one in 30 behind the old ones", () => inOne(edited(lines(12000), 30)), 1548, { 13: 1.2 }],
    ["lines lack one in 60 behind the old ones", () => inOne(edited(lines(12000), 60)), 1319, { 11: 1.2 }],
    ["100 rows of a dump lack spaces behind the old ones", () => inOne(dump(100)), 2767, { 19: 1.11 }],
    ["300 rows of a dump lack spaces behind the old ones", () => inOne(dump(300)), 13307, { 19: 0.75 }],
    ["there are three old ones", () => versions(start(40000), [0, 1, 2], 3), 122, { 14: 0.7, 19: 0.7 }],
    [
      "there are three old ones with lines",
      () => versions(lines(40000, 8), [0, 1, 2], 3),
      132,
      { 5: 0.9, 14: 0.85, 19: 0.8 },
    ],
    ["three old ones have got more", () => versions(lines(40000, 8), [0, 1, 2], 3, ["\x01\x02"]), 174, { 14: 1.1 }],
    ["there are two old ones of 20000 bytes", () => versions(lines(20000), [0, 1], 2, ["\x01"], 600), 79, { 5: 1.6 }],
    [
      "there are two old ones of 40000 bytes",
      () => versions(lines(40000, 8), [0, 1], 2, ["\x01"], 600),
      130,
      { 9: 1.2 },
    ],
    [
      "two old ones lack bytes or have got more",
      () => versions(lines(40000), [0, 1], 2, ["", "\x01\x02"], 300),
      293,
      { 13: 1.04 },
    ],
    ["20000 bytes are known, and an old one", () => versions(start(20000), [1, 0], 1), 20, { 5: 1.5, 19: 1.2 }],
    ["40000 bytes are between old ones", () => versions(start(40000), [0, 2, 1], 2), 26, { 5: 1.2 }],
    ["8000 bytes are between old ones", () => versions(lines(8000), [0, 2, 1], 2), 25, { 9: 1.3, 16: 1.2 }],
    ["records that come thrice lack one in 150", () => edited(triples(), 150), 560, { 5: 0.75, 13: 0.75 }],
    ["records that come thrice lack one in 1000", () => edited(triples(), 1000), 85, { 5: 1.6, 16: 1.2 }],
    ["a part comes twice in both", twice, 124, { 5: 1.1, 13: 1.1 }],
    [
      "runs lack one in 200",
      () =>
        edited(
          runs(noise(960, 26), 60, it => 48 + (it & 7)),
          200,
        ),
      123,
      { 19: 1.01 },
    ],
  ])("%s", isSmall);

  it.each([5, 13, 16])("follows what the tables have no room for at level %d", level => {
    const [dictionary, input] = busy(noise(42000, 29, 31), 2000, 5, at => noise(6, at * 7919, 31).toString());
    const small = { [zlib.constants.ZSTD_c_hashLog]: 6, [zlib.constants.ZSTD_c_chainLog]: 6 };
    expect(sizeOf(input, dictionary, { ...params(level), ...small })).toBeLessThan(4000);
  });

  // Speed cannot be tested reliably. What bounds the time shows in a few bytes.
  it.each<[string, () => Buffer[], number, number]>([
    ["a short input", () => [filled(forms.sensor, 500, 42).subarray(20), filled(forms.sensor, 100, 43)], 7, 395],
    ["pieces of three bytes", () => edited(lines(3000), 3), 12, 883],
    ["catching up", () => edited(periodic(140000, 25), 5000), 16, 199],
    ["what has paid off long ago", () => edited(periodic(140000, 8), 100), 5, 2626],
    ["looking ahead", () => edited(periodic(40000, 8), 260), 16, 427],
    ["what could be replaced", () => edited(periodic(40000, 8), 100), 14, 814],
    ["what is found anyway", () => patched([start(40000), start(40000)], 40, 12, 12), 13, 7180],
    ["what has not paid off", () => [filled(forms.signs, 500, 40), filled(forms.signs, 1500, 41)], 12, 1649],
  ])("does not spend more on %s", (_, both, level, size) => {
    const [dictionary, input] = both();
    expect(sizeOf(input, dictionary, params(level))).toBe(size);
  });

  // What zstd 1.5.7 needs at level 19.
  it.each([5, 13, 19])("with workers at level %d", level => {
    const [dictionary, input] = edited(lines(40000), 60);
    const workers = { [zlib.constants.ZSTD_c_nbWorkers]: 2 };
    expect(sizeOf(input, dictionary, { ...params(level), ...workers })).toBeLessThan(801 * 1.1);
  });

  it.each(Object.entries({ 9: 1.25, 16: 1.1, 19: 1.1 }))("with long distance matching at level %s", (level, slack) => {
    const [dictionary, input] = edited(lines(40000), 60);
    const long = { [zlib.constants.ZSTD_c_enableLongDistanceMatching]: 1 };
    expect(sizeOf(input, dictionary, { ...params(level), ...long })).toBeLessThan(801 * slack);
  });

  it.each([9, 13, 19])("behind a trained dictionary at level %d", level => {
    const trained = readFileSync(path.join(__dirname, "../../../../src/zstd/decoder/tests/fixtures/dictionary"));
    const [dictionary, input] = after(trained, edited(lines(40000), 60));
    expect(sizeOf(input, dictionary, params(level))).toBeLessThan(824 * 1.1);
  });

  // From here to the streams: what is fine without following the old one, and not if it is followed blindly.
  describe.each<Case>([
    [
      "600 bytes again and again lack every 1000th",
      () => without(Buffer.alloc(100000, noise(600, 600)), 1000),
      155,
      { 9: 0.3 },
    ],
    [
      "there is no old one, but long runs",
      () => inOne([runs(noise(400, 33), 255, it => 32 * (it & 1))]),
      277,
      { 7: 0.8 },
    ],
    [
      "long runs lack one in 30",
      () =>
        edited(
          runs(noise(2000, 33), 150, it => 32 * (it & 1)),
          30,
        ),
      987,
      { 16: 0.9 },
    ],
    [
      "one in 4 of 12000 gives way to one or two",
      () => edited(noise(12000, 30), 4, ["\x01\x02", "\x03"]),
      5138,
      { 5: 1.18 },
    ],
    [
      "there are two old ones of 20000 bytes",
      () => versions(lines(20000), [0, 1], 2, ["\x01"], 600),
      79,
      { 16: 1.2, 19: 1.2 },
    ],
    ["25 bytes again and again lack up to 40", () => cut(periodic(40000, 25), 260), 478, { 16: 1.07 }],
    [
      "one in 8 of 40000 gives way to one or two",
      () => edited(noise(40000, 30), 8, ["\x01\x02", "\x03"]),
      9975,
      { 7: 1.23 },
    ],
    ["replaced bytes are known", () => versions(start(8000), [1, 0], 1, ["\x01"]), 20, { 5: 1.5, 13: 1.3 }],
    ["added bytes are known", () => versions(start(20000), [0, 2, 1], 2, ["\x01\x02"], 600), 20, { 19: 1.8 }],
    ["8000 bytes are known, and an old one", () => versions(start(8000), [1, 0], 1), 20, { 9: 1.6 }],
    ["40000 bytes are between old ones", () => versions(start(40000), [0, 2, 1], 2), 26, { 14: 1.2, 19: 1.2 }],
    ["8000 bytes are between old ones", () => versions(lines(8000), [0, 2, 1], 2), 25, { 14: 1.2 }],
    [
      "there is no old one, but runs",
      () => inOne([runs(noise(25000, 6), 24, it => 32 * (it & 3))]),
      10624,
      { 22: 0.94 },
    ],
  ])("a better source is not given up when %s", isSmall);

  it.each([5, 13, 19])("does not follow the old one out of the window at level %d", level => {
    const old = noise(4090, 3);
    const parts = [old];
    for (let at = 0, i = 0; at < old.length; i++) {
      parts.push(old.subarray(at, (at += 100)));
      if (i < 30) at++;
      else parts.push(noise(6, i));
    }
    const input = Buffer.concat(parts);
    const small = { [zlib.constants.ZSTD_c_windowLog]: 12 };
    expect(sizeOf(input, undefined, { ...params(level), ...small })).toBeGreaterThan(input.length - 3700);
  });

  it.each([9, 13])("does not depend on what has been found in the frame before at level %d", level => {
    const [dictionary, input] = versions(lines(20000, 8), [0, 2, 1], 2, [""], 600);
    const options = { dictionary, params: params(level) };
    const [one, other] = [noise(3000, 1), input].map(before => {
      zlib.zstdCompressSync(before, options);
      return zlib.zstdCompressSync(input, options);
    });
    expect(one.equals(other)).toBe(true);
  });

  it.each([5, 14])("does not depend on what has been followed in the frame before at level %d", level => {
    const [dictionary, input] = edited(lines(140000), 100);
    const options = { dictionary, params: params(level) };
    const first = zlib.zstdCompressSync(input, options);
    zlib.zstdCompressSync(input.subarray(5000), options);
    expect(zlib.zstdCompressSync(input, options).equals(first)).toBe(true);
  });

  it.each(Object.entries({ 13: 1727, 14: 1366, 19: 1303 }))("as a stream at level %s", async (level, size) => {
    const [dictionary, input] = edited(start(40000), 30);
    const options = { dictionary, params: params(level) };
    expect(await streamedSizeOf(input, options, steps(input, 5000))).toBeLessThan(size * 1.1);
  });

  // What zstd 1.5.7 needs at level 19.
  it.each([5, 14, 16])("as a stream that is flushed again and again at level %d", async level => {
    const [dictionary, input] = edited(lines(40000, 8), 60);
    const options = { dictionary, flush, params: params(level) };
    expect(await streamedSizeOf(input, options, steps(input, 1000))).toBeLessThan(1781);
  });

  it.each([9, 14, 19])("as a stream that is flushed after 3 bytes at level %d", async level => {
    const [dictionary, input] = edited(lines(12000, 8), 100);
    expect(await streamedSizeOf(input, { dictionary, flush, params: params(level) }, [3])).toBeLessThan(198 * 1.1);
  });

  it.each([5, 13])("as a stream that is flushed in a part that is known at level %d", async level => {
    const [old, input] = edited(lines(40000), 100);
    const options = { dictionary: Buffer.concat([old, input.subarray(5000, 20000)]), flush, params: params(level) };
    expect(await streamedSizeOf(input, options, [18500])).toBeLessThan(398 * 1.1);
  });

  it("as a stream that is flushed in a part that is known at level 14", async () => {
    const [old, input] = edited(lines(60000, 8), 70);
    const options = { dictionary: Buffer.concat([old, input.subarray(20000, 36000)]), flush, params: params(14) };
    expect(await streamedSizeOf(input, options, [34400])).toBeLessThan(901 * 1.1);
  });

  it.each(Object.entries({ 13: 1892, 14: 1423, 19: 1433 }))("behind the old one at level %s", (level, size) => {
    const [old, input] = edited(start(40000), 30);
    const frame = zstdCompressSync(Buffer.concat([old, input]), { level: +level });
    expect(zstdDecompressSync(frame).equals(Buffer.concat([old, input]))).toBe(true);
    expect(frame.length - zstdCompressSync(old, { level: +level }).length).toBeLessThan(size * 1.1);
  });
});

describe.each([6, 9, 12, 15, 19])("data of another kind in front makes little difference at level %d", level => {
  const random = noise(1 << 19, 6);
  const repeated = (width: number, times: number) =>
    random.subarray(0, 300_000).map((_, i) => random[Math.floor(i / (width * times)) * width + (i % width)]);
  const stamps = BigUint64Array.from({ length: 37500 }, (_, i) => BigInt(1700000000000 + i * 1000 + (random[i] % 9)));
  const prefixes = { zeros: Buffer.alloc(9000), bases: noise(9000, 7, 3), text: readFileSync(import.meta.path) };
  it.each<[string, Uint8Array, number]>([
    ["runs", repeated(1, 16), 1 / 16],
    ["pixels of 3 bytes", repeated(3, 3), 1 / 3],
    ["pixels of 4 bytes", repeated(4, 2), 1 / 2],
    ["timestamps", new Uint8Array(stamps.buffer), 1 / 4],
  ])("%s", (_, data, share) => {
    for (const prefix of Object.values(prefixes)) {
      const input = Buffer.concat([prefix, data]);
      const frame = zstdCompressSync(input, { level });
      expect(frame.length - zstdCompressSync(prefix, { level }).length).toBeLessThan(data.length * share * 1.1 + 8000);
      expect(zstdDecompressSync(frame).equals(input)).toBe(true);
    }
  });
});

it.each([3, 7, 9, 10])("words whose hashes collide are not a reason to read behind the input, seed %d", state => {
  const below = (n: number) => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 8) % n;
  const noise = (n: number) => Buffer.from(Array.from({ length: n }, () => below(256)));
  const words = Array.from({ length: 64 }, () => noise(20));
  const text = (n: number) => Buffer.concat(Array.from({ length: n }, () => words[below(64)]));
  const start = text(600);
  const [before, first, second] = [noise(10).fill(0, 9), noise(8).fill(0x80, 0, 1), Buffer.alloc(8)];
  const inverseOfMultiplier = 0xb4cff5731e03d4bn;
  second.writeBigUInt64LE(BigInt.asUintN(64, first.readBigUInt64LE() + 0x100n * inverseOfMultiplier));
  const tail = Buffer.concat([second.subarray(1), noise(20 + below(40))]);
  const long = Array.from({ length: 40 }, (_, at) => [noise(30), start.subarray((at = below(11000)), at + 390)]);
  const earlier = [start, noise(8), before, first, noise(8), tail, text(300), ...long.flat()];
  const data = Buffer.concat([...earlier, noise(118), before, second.subarray(0, 1), tail]);
  // What a buffer can still grow into is not readable.
  const last = new Uint8Array(new ArrayBuffer(65_536, { maxByteLength: 131_072 })).subarray(-data.length);
  last.set(data);
  for (const level of [1, 2, 3, 4]) {
    expect(data.equals(zstdDecompressSync(zstdCompressSync(last, { level })))).toBe(true);
  }
});

// https://github.com/oven-sh/bun/issues/51762
describe.skipIf(!isLinux)("an output below 2 GiB gets the same bytes", () => {
  it.each([
    [1 << 15, 24],
    [1 << 15, 60],
    [1 << 21, 24],
    [1 << 21, 60],
  ])("with a dictionary of %d bytes and matches of up to %d", (dictionaryLength, matchLength) => {
    const dictionary = createHash("shake128", { outputLength: dictionaryLength }).digest();
    const pieces = Array.from({ length: 300 }, (_, i) => {
      const start = dictionary.readUInt32LE(4 * (i % 3 ? i : i % 30)) % (dictionaryLength - 200);
      return dictionary.subarray(start, start + (i % 2 ? 16 : matchLength));
    });
    const input = Buffer.concat(pieces);
    const params = { [zlib.constants.ZSTD_c_compressionLevel]: 9 };
    const frame = zlib.zstdCompressSync(input, { dictionary, params, pledgedSrcSize: input.length });
    const decompressInto = (out: Buffer) => {
      const stream = zlib.createZstdDecompress({ dictionary });
      (stream as any)._handle.writeSync(zlib.constants.ZSTD_e_end, frame, 0, frame.length, out, 0, out.length);
      stream.close();
      return out;
    };

    const libc = dlopen(libcPathForDlopen(), {
      mmap: { args: ["usize", "usize", "i32", "i32", "i32", "i64"], returns: "ptr" },
      munmap: { args: ["ptr", "usize"], returns: "i32" },
    });
    using cleanup = new DisposableStack();
    cleanup.defer(() => libc.close());
    const [room, PROT_READ_WRITE, MAP_PRIVATE_ANONYMOUS] = [input.length + 200, 3, 0x22];
    const address = libc.symbols.mmap(0x7f00_0000, room, PROT_READ_WRITE, MAP_PRIVATE_ANONYMOUS, -1, 0)!;
    cleanup.defer(() => libc.symbols.munmap(address, room));
    expect(address).toBeWithin(1, 2 ** 31);

    const low = decompressInto(Buffer.from(toArrayBuffer(address, 0, room)));
    expect(low.subarray(0, input.length)).toEqual(input);
    // Copies write beyond their end. How far tells the quick ones from those that are done one by one.
    if (process.arch === "x64") {
      expect(low.subarray(input.length)).toEqual(decompressInto(Buffer.alloc(room)).subarray(input.length));
    }
  });
});

it("levels above the highest one are the highest one", () => {
  const compress = (level: number) =>
    zlib.zstdCompressSync(readFileSync(__filename), { params: { [zlib.constants.ZSTD_c_compressionLevel]: level } });
  expect(compress(257).equals(compress(22))).toBe(true);
});

it("zlib.constants has the numbers that the errors of src/zstd have", () => {
  const source = readFileSync(path.join(__dirname, "../../../../src/zstd/decoder/error.rs"), "utf8");
  const errors = Array.from(
    source.matchAll(/ = (\d+), c"(\w+)"/g),
    ([, errno, code]) => [code, Number(errno)] as const,
  );
  expect(errors.length).toBeGreaterThan(10);
  expect(errors.map(([code]) => [code, zlib.constants[code]])).toEqual(errors);
});

describe("sync compression argument handling", () => {
  it("zstdCompressSync evaluates the options object before capturing the input", () => {
    const input = new Uint8Array(64).fill(97);
    const compressed = zstdCompressSync(input, {
      get level() {
        input.buffer.transfer();
        return 3;
      },
    });
    expect(zstdDecompressSync(compressed).byteLength).toBe(0);
  });

  it("zstdCompressSync refuses an input that is not bytes before it evaluates the options object", () => {
    expect(() =>
      zstdCompressSync(42 as any, {
        get level(): never {
          throw new Error("level option was read");
        },
      }),
    ).toThrow("data must be a string, ArrayBuffer or ArrayBufferView");
  });

  it("gzipSync evaluates the options object before capturing the input", () => {
    const input = new Uint8Array(64).fill(97);
    const compressed = gzipSync(input, {
      get level(): 6 {
        input.buffer.transfer();
        return 6;
      },
    });
    expect(gunzipSync(compressed).byteLength).toBe(0);
  });

  it("deflateSync evaluates the options object before capturing the input", () => {
    const input = new Uint8Array(64).fill(97);
    const compressed = deflateSync(input, {
      get level(): 6 {
        input.buffer.transfer();
        return 6;
      },
    });
    expect(inflateSync(compressed).byteLength).toBe(0);
  });

  it("gunzipSync refuses an input that is not bytes before it evaluates the options object", () => {
    expect(() =>
      gunzipSync(42 as any, {
        get windowBits(): never {
          throw new Error("windowBits option was read");
        },
      }),
    ).toThrow("data must be a string, ArrayBuffer or ArrayBufferView");
  });

  it("inflateSync refuses an input that is not bytes before it evaluates the options object", () => {
    expect(() =>
      inflateSync(42 as any, {
        get windowBits(): never {
          throw new Error("windowBits option was read");
        },
      }),
    ).toThrow("data must be a string, ArrayBuffer or ArrayBufferView");
  });

  it("a numeric option is converted to a number, and then treated as that number is", () => {
    const input = "hello hello hello";
    const beyond32Bits = [
      2 ** 32 + 1,
      "4294967297",
      4294967297n,
      2n ** 64n + 1n,
      { valueOf: () => 2 ** 32 + 1 },
      "Infinity",
    ];
    for (const [compress, outOfRange] of [
      [gzipSync, "Zlib error: Invalid argument"],
      [deflateSync, "Zlib error: Invalid argument"],
      [zstdCompressSync, "Compression level must be between 1 and 22"],
    ] as [(data: string, options: any) => Uint8Array, string][]) {
      const expected = compress(input, { level: 1 });
      for (const level of ["1", 1n, Object(1n), [1], { valueOf: () => 1 }, { valueOf: () => 1n }]) {
        expect(compress(input, { level })).toEqual(expected);
      }
      for (const level of beyond32Bits) expect(() => compress(input, { level })).toThrow(outOfRange);
    }
    for (const [decompress, compressed, bits] of [
      [gunzipSync, gzipSync(input), 31],
      [inflateSync, deflateSync(input), -15],
    ] as [(data: Uint8Array, options: any) => Uint8Array, Uint8Array, number][]) {
      for (const windowBits of [bits, String(bits), BigInt(bits), { valueOf: () => bits }]) {
        expect(new TextDecoder().decode(decompress(compressed, { windowBits }))).toBe(input);
      }
      for (const windowBits of beyond32Bits) {
        expect(() => decompress(compressed, { windowBits })).toThrow("Zlib error: Invalid argument");
      }
    }
  });

  it("zstdCompress and zstdCompressSync take the same levels", async () => {
    const input = "hello hello hello";
    for (const level of [undefined, 1, 22, "1", 1n, Object(1n), { valueOf: () => 1 }]) {
      expect(await zstdCompress(input, { level } as any)).toEqual(zstdCompressSync(input, { level } as any));
    }
    for (const level of [0, 23, NaN, 2 ** 32 + 1, "4294967297", 4294967297n, { valueOf: () => 2 ** 32 + 1 }]) {
      for (const compress of [zstdCompress, zstdCompressSync]) {
        expect(() => compress(input, { level } as any)).toThrow("Compression level must be between 1 and 22");
      }
    }
  });

  it("zstdDecompress and zstdDecompressSync take no options", async () => {
    const compressed = zstdCompressSync("hello");
    for (const ignored of [undefined, null, 5, "x", {}, { level: 99 }]) {
      expect(
        (
          await (zstdDecompress as (data: Uint8Array, ignored: unknown) => Promise<Buffer>)(compressed, ignored)
        ).toString(),
      ).toBe("hello");
      expect(
        (zstdDecompressSync as (data: Uint8Array, ignored: unknown) => Buffer)(compressed, ignored).toString(),
      ).toBe("hello");
    }
  });

  it("takes the bytes of every kind of buffer, and a string as UTF-8", () => {
    const text = "h\u00e9llo w\u00f6rld, \u65e5\u672c\u8a9e!";
    const bytes = new TextEncoder().encode(text);
    const shared = new Uint8Array(new SharedArrayBuffer(bytes.length));
    shared.set(bytes);
    const padded = new Uint8Array(bytes.length + 8);
    padded.set(bytes, 4);
    const inputs = [
      text,
      new String(text),
      bytes,
      bytes.buffer,
      Buffer.from(bytes),
      new DataView(bytes.buffer),
      padded.subarray(4, 4 + bytes.length),
      shared,
      shared.buffer,
    ];
    for (const [compress, decompress] of [
      [gzipSync, gunzipSync],
      [deflateSync, inflateSync],
      [zstdCompressSync, zstdDecompressSync],
    ] as ((data: any) => Uint8Array)[][]) {
      const expected = compress(text);
      for (const input of inputs) expect(compress(input)).toEqual(expected);
      const sharedCompressed = new Uint8Array(new SharedArrayBuffer(expected.length));
      sharedCompressed.set(expected);
      for (const compressed of [expected, sharedCompressed, new DataView(expected.slice().buffer)]) {
        expect(new TextDecoder().decode(decompress(compressed))).toBe(text);
      }
    }
  });

  // An empty result must not register a GC-time deallocator: the backing Vec is
  // empty, so its pointer is dangling and freeing it at collection is an invalid
  // free (aborts under ASAN/debug allocators).
  it("collecting empty decompression results does not free a dangling pointer", () => {
    const empty = new Uint8Array(0);
    for (let i = 0; i < 10; i++) {
      expect(gunzipSync(gzipSync(empty)).byteLength).toBe(0);
      expect(inflateSync(deflateSync(empty)).byteLength).toBe(0);
      expect(zstdDecompressSync(zstdCompressSync(empty)).byteLength).toBe(0);
      Bun.gc(true);
    }
  });

  // The output buffer doubles as it fills; its cap must not be tighter than the zlib backend's (ArrayBuffer max).
  // Spawned so the multi-GB buffer is released with the child.
  it("gunzipSync({library:'libdeflate'}) decompresses output larger than 1 GiB", async () => {
    const MiB = 1024 * 1024;
    const expected = 17 * 64 * MiB; // 1088 MiB
    const script = `
      import * as zlib from "node:zlib";
      const chunk = Buffer.alloc(64 * ${MiB});
      const bomb = await new Promise((resolve, reject) => {
        const g = zlib.createGzip({ level: 9 });
        const out = [];
        g.on("data", c => out.push(c));
        g.on("end", () => resolve(Buffer.concat(out)));
        g.on("error", reject);
        let left = 17;
        const w = () => { if (!left--) return g.end(); g.write(chunk) ? w() : g.once("drain", w); };
        w();
      });
      const out = Bun.gunzipSync(bomb, { library: "libdeflate" });
      console.log(JSON.stringify({ libdeflate: out.length, head: out[0], tail: out[out.length - 1] }));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr }).toEqual({
      stdout: JSON.stringify({ libdeflate: expected, head: 0, tail: 0 }),
      stderr: expect.not.stringContaining("Out of memory"),
    });
    expect(exitCode).toBe(0);
  }, 60_000);
});

// x64 builds target nehalem, so zstd picks its BMI2 kernels at run time. It used to ask CPUID in
// every CCtx and DCtx init. CPUID is a VM exit under a hypervisor, about 2 us each, two per init.
// arch_prctl(ARCH_SET_CPUID, 0) makes CPUID raise SIGSEGV on the calling thread, so a context that
// still probes the CPU kills the child. The first context of each kind is allowed to probe.
describe("zstd context setup", () => {
  const canFaultOnCpuid =
    isLinux && process.arch === "x64" && /^flags\s*:.*\bcpuid_fault\b/m.test(readFileSync("/proc/cpuinfo", "utf8"));

  it.skipIf(!canFaultOnCpuid)("asks CPUID once, not for each context", async () => {
    const script = `
      const { dlopen } = require("bun:ffi");
      const zlib = require("node:zlib");
      const { symbols: { syscall } } = dlopen(process.argv[1], {
        syscall: { args: ["i64", "i32", "u64"], returns: "i64" },
      });
      const SYS_arch_prctl = 158n, ARCH_SET_CPUID = 0x1012;
      const input = Buffer.alloc(1024, "a");
      function roundtrip() {
        const native = Bun.zstdDecompressSync(Bun.zstdCompressSync(input));
        const node = zlib.zstdDecompressSync(zlib.zstdCompressSync(input));
        if (!input.equals(native) || !input.equals(node)) throw new Error("roundtrip mismatch");
      }
      roundtrip();
      if (syscall(SYS_arch_prctl, ARCH_SET_CPUID, 0n) !== 0n) throw new Error("ARCH_SET_CPUID failed");
      for (let i = 0; i < 20; i++) roundtrip();
      syscall(SYS_arch_prctl, ARCH_SET_CPUID, 1n);
      console.log("ok");
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script, libcPathForDlopen()],
      // JSC runs CPUID as a serializing instruction each time it installs JIT code.
      env: { ...bunEnv, BUN_JSC_useBaselineJIT: "0" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr: stderr.slice(0, 2000) }).toEqual({ stdout: "ok\n", stderr: "" });
    expect(exitCode).toBe(0);
  });
});

// The async functions read the input on a pool thread. The unfixed build segfaults there, so each
// case runs in a child process: it compares the result against a fixed-length input's result.
describe.concurrent("async compression of a resizable ArrayBuffer that shrinks after the call", () => {
  async function runInChild(script: string, expectedStdout: string) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toBe(expectedStdout);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  }

  it("zstdCompress reads the bytes the caller passed", async () => {
    await runInChild(
      /* js */ `
      const fixed = Buffer.alloc(256 * 1024, 0x41);
      const expected = Buffer.from(Bun.zstdCompressSync(fixed)).toString("hex");
      let wrong = 0;
      for (let i = 0; i < 20; i++) {
        const ab = new ArrayBuffer(fixed.byteLength, { maxByteLength: 1 << 21 });
        new Uint8Array(ab).fill(0x41);
        const promise = Bun.zstdCompress(new Uint8Array(ab));
        ab.resize(0);
        if (Buffer.from(await promise).toString("hex") !== expected) wrong++;
      }
      console.log("wrong:", wrong);
    `,
      "wrong: 0\n",
    );
  });

  it("zstdDecompress reads the bytes the caller passed", async () => {
    await runInChild(
      /* js */ `
      const fixed = Buffer.from(Bun.zstdCompressSync(Buffer.alloc(256 * 1024, 0x41)));
      const expected = Buffer.from(Bun.zstdDecompressSync(fixed)).toString("hex");
      let wrong = 0;
      for (let i = 0; i < 20; i++) {
        const ab = new ArrayBuffer(fixed.byteLength, { maxByteLength: 1 << 21 });
        new Uint8Array(ab).set(fixed);
        const promise = Bun.zstdDecompress(new Uint8Array(ab));
        ab.resize(0);
        if (Buffer.from(await promise).toString("hex") !== expected) wrong++;
      }
      console.log("wrong:", wrong);
    `,
      "wrong: 0\n",
    );
  });

  it("a growable SharedArrayBuffer stays a borrow and compresses the same bytes", async () => {
    await runInChild(
      /* js */ `
      const fixed = Buffer.alloc(256 * 1024, 0x41);
      const expected = Buffer.from(Bun.zstdCompressSync(fixed)).toString("hex");
      const sab = new SharedArrayBuffer(fixed.byteLength, { maxByteLength: 1 << 21 });
      new Uint8Array(sab).fill(0x41);
      const promise = Bun.zstdCompress(new Uint8Array(sab, 0, fixed.byteLength));
      sab.grow(1 << 21);
      console.log(Buffer.from(await promise).toString("hex") === expected ? "same" : "different");
    `,
      "same\n",
    );
  });
});

describe.concurrent("Zstandard HTTP compression", () => {
  // Sample data for HTTP tests
  const testData = {
    text: "This is a test string for zstd HTTP compression tests. Repeating content to improve compression: This is a test string for zstd HTTP compression tests.",
    json: { id: 1234, name: "Test Object", values: [1, 2, 3, 4, 5], nested: { prop1: "value1", prop2: "value2" } },
    binary: Buffer.from(
      "d99672ce993fec2d180320aef27f9d05617958e6e67eb2e734cd976034d9301f410ccfca695075f02c5c2969b525a54b7e95ea61797a591daf09a8764800a8d99ad06ba3fcc5c89bd074a47f6a11c1",
      "hex",
    ),
  };

  let server;
  let serverBaseUrl;

  // Start HTTP server that can serve zstd-compressed content
  beforeAll(async () => {
    server = Bun.serve({
      port: 0, // Use a random available port
      async fetch(req) {
        const url = new URL(req.url);
        const acceptEncoding = req.headers.get("Accept-Encoding") || "";
        const supportsZstd = acceptEncoding.includes("zstd");

        // Route: /text
        if (url.pathname === "/text") {
          if (supportsZstd) {
            const compressed = await zstdCompress(testData.text, { level: 3 });
            return new Response(compressed, {
              headers: {
                "Content-Type": "text/plain",
                "Content-Encoding": "zstd",
              },
            });
          }
          return new Response(testData.text, {
            headers: { "Content-Type": "text/plain" },
          });
        }

        // Route: /json
        else if (url.pathname === "/json") {
          const jsonString = JSON.stringify(testData.json);
          if (supportsZstd) {
            const compressed = await zstdCompress(jsonString, { level: 3 });
            return new Response(compressed, {
              headers: {
                "Content-Type": "application/json",
                "Content-Encoding": "zstd",
              },
            });
          }
          return new Response(jsonString, {
            headers: { "Content-Type": "application/json" },
          });
        }

        // Route: /binary
        else if (url.pathname === "/binary") {
          if (supportsZstd) {
            const compressed = await zstdCompress(testData.binary, { level: 3 });
            return new Response(compressed, {
              headers: {
                "Content-Type": "application/octet-stream",
                "Content-Encoding": "zstd",
              },
            });
          }
          return new Response(testData.binary, {
            headers: { "Content-Type": "application/octet-stream" },
          });
        }

        // Route: /echo
        else if (url.pathname === "/echo") {
          // Echo back the request body, with zstd compression if supported
          const body = await req.arrayBuffer();
          if (supportsZstd) {
            const compressed = await zstdCompress(new Uint8Array(body), { level: 3 });
            return new Response(compressed, {
              headers: {
                "Content-Type": req.headers.get("Content-Type") || "application/octet-stream",
                "Content-Encoding": "zstd",
              },
            });
          }
          return new Response(body, {
            headers: { "Content-Type": req.headers.get("Content-Type") || "application/octet-stream" },
          });
        }

        // Default: 404
        return new Response("Not Found", { status: 404 });
      },
    });

    serverBaseUrl = `http://localhost:${server.port}`;
  });

  // Clean up the server after tests
  afterAll(() => {
    server.stop();
  });

  it("can fetch and automatically decompress zstd-encoded text", async () => {
    const response = await fetch(`${serverBaseUrl}/text`, {
      headers: { "Accept-Encoding": "gzip, deflate, br, zstd" },
    });

    expect(response.headers.get("Content-Encoding")).toBe("zstd");
    expect(response.headers.get("Content-Type")).toBe("text/plain");

    const text = await response.text();
    expect(text).toBe(testData.text);
  });

  it("can fetch and automatically decompress zstd-encoded JSON", async () => {
    const response = await fetch(`${serverBaseUrl}/json`, {
      headers: { "Accept-Encoding": "gzip, deflate, br, zstd" },
    });

    expect(response.headers.get("Content-Encoding")).toBe("zstd");
    expect(response.headers.get("Content-Type")).toBe("application/json");

    const json = await response.json();
    expect(json).toEqual(testData.json);
  });

  it("can fetch and automatically decompress zstd-encoded binary data", async () => {
    const response = await fetch(`${serverBaseUrl}/binary`, {
      headers: { "Accept-Encoding": "zstd" },
    });

    expect(response.headers.get("Content-Encoding")).toBe("zstd");
    expect(response.headers.get("Content-Type")).toBe("application/octet-stream");

    const buffer = await response.bytes();
    expect(buffer).toStrictEqual(testData.binary);
  });

  it("doesn't use zstd when not in Accept-Encoding", async () => {
    const response = await fetch(`${serverBaseUrl}/text`, {
      headers: { "Accept-Encoding": "gzip, deflate, br" },
    });

    expect(response.headers.get("Content-Encoding")).toBeNull();

    const text = await response.text();
    expect(text).toBe(testData.text);
  });

  it("can POST and receive zstd-compressed echo response", async () => {
    const testString = "Echo this back with zstd compression";

    const response = await fetch(`${serverBaseUrl}/echo`, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain",
        "Accept-Encoding": "zstd",
      },
      body: testString,
    });

    expect(response.headers.get("Content-Encoding")).toBe("zstd");
    const echoed = await response.text();
    expect(echoed).toBe(testString);
  });
});

describe("zstd levels 1 to 5 adapt to the kind of data", () => {
  let state = 1;
  const next = () => ((state ^= state << 13), (state ^= state >>> 17), (state ^= state << 5), state >>> 0);
  const noise = (length: number) =>
    Buffer.from(Uint32Array.from({ length: (length + 3) >> 2 }, next).buffer, 0, length);
  const random = noise(300_000);
  const make = (byte: (i: number) => number) => Buffer.from(Uint8Array.from({ length: 280_000 }, (_, i) => byte(i)));
  const times = BigUint64Array.from({ length: 35_000 }, (_, i) => BigInt(17e11 + i * 1000 + (random[i] & 7)));
  const words = make(i => (i % 6 === 5 ? random[i] : random[(random[i - (i % 6)] % 200) * 5 + (i % 6)]));

  const cases: [string, Buffer, number[], number][] = [
    ["runs of a byte", make(i => random[i >> 4]), [1, 2, 3, 4, 5], 21_000],
    ["runs of two bytes", make(i => random[((i / 14) | 0) * 2 + (i & 1)]), [1, 2, 3, 4, 5], 44_000],
    ["short words", words, [3, 4, 5], 135_000],
    ["timestamps behind noise", Buffer.concat([noise(9000), Buffer.from(times.buffer)]), [3, 4, 5], 84_000],
  ];
  it.each(cases)("%s", (_, input, levels, most) => {
    for (const level of levels) {
      const compressed = Bun.zstdCompressSync(input, { level });
      expect(Bun.zstdDecompressSync(compressed).equals(input)).toBe(true);
      expect(compressed.length).toBeLessThan(most);
    }
  });

  it("a stream reaches back a whole window", async () => {
    const stream = zlib.createZstdCompress({ params: { [zlib.constants.ZSTD_c_compressionLevel]: 1 } });
    const part = Buffer.concat([random, words.subarray(0, 150_000)]);
    const output = Array.fromAsync(stream);
    for (let i = 0; i < 6; i++) stream.write(part);
    stream.end();
    const compressed = Buffer.concat(await output);
    expect(zlib.zstdDecompressSync(compressed).equals(Buffer.concat(Array(6).fill(part)))).toBe(true);
    expect(compressed.length).toBeLessThan(500_000);
  });
});
