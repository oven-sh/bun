"use on demand";
import { type Bytes, NOTHING, bytesNear, bytesOf, kept } from "../../rust/bytes.ts";
import { makeOnce } from "../../rust/threads.ts";
import { Vec, only, pinned } from "../../rust/vec.ts";
import { catchUp, ch, letters } from "dough";
import { Source } from "../ast/index.ts";
import { indexOfCharUsize } from "../bun-core/string/immutable.ts";
import { StringArrayHashMap, StringHashMap } from "../collections/array-hash-map.ts";
import { OfBytes3 } from "../common/manuals.ts";
import { INVALID_PACKAGE_ID } from "../install-types/resolver-hooks.ts";
import { __AssertStr } from "../model/const-format/pmr.ts";
import { newOnce } from "../model/core/util.ts";
import { ModuleType } from "../options-types/bundle-enums.ts";
import { Path } from "../paths/index.ts";
import { DependencyMap, PackageJSON, SideEffectsKind } from "./package-json.ts";
import FILE_NODE_FALLBACKS_ASSERT_JS from "../text/node-fallbacks/assert.js" with { type: "text" };
import FILE_NODE_FALLBACKS_BUFFER_JS from "../text/node-fallbacks/buffer.js" with { type: "text" };
import FILE_NODE_FALLBACKS_CONSOLE_JS from "../text/node-fallbacks/console.js" with { type: "text" };
import FILE_NODE_FALLBACKS_CONSTANTS_JS from "../text/node-fallbacks/constants.js" with { type: "text" };
import FILE_NODE_FALLBACKS_CRYPTO_JS from "../text/node-fallbacks/crypto.js" with { type: "text" };
import FILE_NODE_FALLBACKS_DOMAIN_JS from "../text/node-fallbacks/domain.js" with { type: "text" };
import FILE_NODE_FALLBACKS_EVENTS_JS from "../text/node-fallbacks/events.js" with { type: "text" };
import FILE_NODE_FALLBACKS_HTTP_JS from "../text/node-fallbacks/http.js" with { type: "text" };
import FILE_NODE_FALLBACKS_HTTPS_JS from "../text/node-fallbacks/https.js" with { type: "text" };
import FILE_NODE_FALLBACKS_NET_JS from "../text/node-fallbacks/net.js" with { type: "text" };
import FILE_NODE_FALLBACKS_OS_JS from "../text/node-fallbacks/os.js" with { type: "text" };
import FILE_NODE_FALLBACKS_PATH_JS from "../text/node-fallbacks/path.js" with { type: "text" };
import FILE_NODE_FALLBACKS_PROCESS_JS from "../text/node-fallbacks/process.js" with { type: "text" };
import FILE_NODE_FALLBACKS_PUNYCODE_JS from "../text/node-fallbacks/punycode.js" with { type: "text" };
import FILE_NODE_FALLBACKS_QUERYSTRING_JS from "../text/node-fallbacks/querystring.js" with { type: "text" };
import FILE_NODE_FALLBACKS_STREAM_JS from "../text/node-fallbacks/stream.js" with { type: "text" };
import FILE_NODE_FALLBACKS_STRING_DECODER_JS from "../text/node-fallbacks/string_decoder.js" with { type: "text" };
import FILE_NODE_FALLBACKS_SYS_JS from "../text/node-fallbacks/sys.js" with { type: "text" };
import FILE_NODE_FALLBACKS_TIMERS_JS from "../text/node-fallbacks/timers.js" with { type: "text" };
import FILE_NODE_FALLBACKS_TTY_JS from "../text/node-fallbacks/tty.js" with { type: "text" };
import FILE_NODE_FALLBACKS_URL_JS from "../text/node-fallbacks/url.js" with { type: "text" };
import FILE_NODE_FALLBACKS_UTIL_JS from "../text/node-fallbacks/util.js" with { type: "text" };
import FILE_NODE_FALLBACKS_ZLIB_JS from "../text/node-fallbacks/zlib.js" with { type: "text" };

export const IMPORT_PATH: Bytes = bytesOf("/bun-vfs$$/node_modules/");

export class FallbackModule implements Value {
  constructor(
    readonly path: Inline<Pinned<Path>>,
    readonly packageJson: Pinned<PackageJSON>,
    readonly code: () => string,
  ) {}

  moved(): FallbackModule {
    return new FallbackModule(this.path.copy(), this.packageJson, this.code);
  }
}

function SPECSGet(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET_CELL, 0, () => FILE_NODE_FALLBACKS_ASSERT_JS);
  const s = GET_CELL[0]!;
  return s;
}

function specsGet1(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET1_CELL, 0, () => FILE_NODE_FALLBACKS_BUFFER_JS);
  const s = GET1_CELL[0]!;
  return s;
}

function specsGet10(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET10_CELL, 0, () => FILE_NODE_FALLBACKS_OS_JS);
  const s = GET10_CELL[0]!;
  return s;
}

function specsGet11(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET11_CELL, 0, () => FILE_NODE_FALLBACKS_PATH_JS);
  const s = GET11_CELL[0]!;
  return s;
}

function specsGet12(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET12_CELL, 0, () => FILE_NODE_FALLBACKS_PROCESS_JS);
  const s = GET12_CELL[0]!;
  return s;
}

function specsGet13(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET13_CELL, 0, () => FILE_NODE_FALLBACKS_PUNYCODE_JS);
  const s = GET13_CELL[0]!;
  return s;
}

function specsGet14(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET14_CELL, 0, () => FILE_NODE_FALLBACKS_QUERYSTRING_JS);
  const s = GET14_CELL[0]!;
  return s;
}

function specsGet15(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET15_CELL, 0, () => FILE_NODE_FALLBACKS_STREAM_JS);
  const s = GET15_CELL[0]!;
  return s;
}

function specsGet16(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET16_CELL, 0, () => FILE_NODE_FALLBACKS_STRING_DECODER_JS);
  const s = GET16_CELL[0]!;
  return s;
}

function specsGet17(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET17_CELL, 0, () => FILE_NODE_FALLBACKS_SYS_JS);
  const s = GET17_CELL[0]!;
  return s;
}

function specsGet18(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET18_CELL, 0, () => FILE_NODE_FALLBACKS_TIMERS_JS);
  const s = GET18_CELL[0]!;
  return s;
}

function specsGet19(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET19_CELL, 0, () => FILE_NODE_FALLBACKS_TTY_JS);
  const s = GET19_CELL[0]!;
  return s;
}

function specsGet2(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET2_CELL, 0, () => FILE_NODE_FALLBACKS_CONSOLE_JS);
  const s = GET2_CELL[0]!;
  return s;
}

function specsGet20(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET20_CELL, 0, () => FILE_NODE_FALLBACKS_URL_JS);
  const s = GET20_CELL[0]!;
  return s;
}

function specsGet21(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET21_CELL, 0, () => FILE_NODE_FALLBACKS_UTIL_JS);
  const s = GET21_CELL[0]!;
  return s;
}

function specsGet22(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET22_CELL, 0, () => FILE_NODE_FALLBACKS_ZLIB_JS);
  const s = GET22_CELL[0]!;
  return s;
}

function specsGet3(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET3_CELL, 0, () => FILE_NODE_FALLBACKS_CONSTANTS_JS);
  const s = GET3_CELL[0]!;
  return s;
}

function specsGet4(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET4_CELL, 0, () => FILE_NODE_FALLBACKS_CRYPTO_JS);
  const s = GET4_CELL[0]!;
  return s;
}

function specsGet5(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET5_CELL, 0, () => FILE_NODE_FALLBACKS_DOMAIN_JS);
  const s = GET5_CELL[0]!;
  return s;
}

function specsGet6(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET6_CELL, 0, () => FILE_NODE_FALLBACKS_EVENTS_JS);
  const s = GET6_CELL[0]!;
  return s;
}

function specsGet7(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET7_CELL, 0, () => FILE_NODE_FALLBACKS_HTTP_JS);
  const s = GET7_CELL[0]!;
  return s;
}

function specsGet8(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET8_CELL, 0, () => FILE_NODE_FALLBACKS_HTTPS_JS);
  const s = GET8_CELL[0]!;
  return s;
}

function specsGet9(): string {
  // `bun_codegen_embed` is set via RUSTFLAGS by scripts/build/rust.ts;
  // plain `cargo check` doesn't pass `--check-cfg` for it.
  makeOnce(GET9_CELL, 0, () => FILE_NODE_FALLBACKS_NET_JS);
  const s = GET9_CELL[0]!;
  return s;
}

class FallbackSpec implements Value {
  constructor(
    public name: Bytes,
    readonly indexPath: Bytes,
    readonly pretty: Bytes,
    readonly pkgjsonPath: Bytes,
    readonly code: () => string,
  ) {}
}

const CONCAT_STR_10: string = "node:tty";
const CONCAT_STR_11: string = "/bun-vfs$$/node_modules/tty/index.js";
const CONCAT_STR_12: string = "/bun-vfs$$/node_modules/timers/package.json";
const CONCAT_STR_13: string = "node:timers";
const CONCAT_STR_14: string = "/bun-vfs$$/node_modules/timers/index.js";
const CONCAT_STR_15: string = "/bun-vfs$$/node_modules/sys/package.json";
const CONCAT_STR_16: string = "node:sys";
const CONCAT_STR_17: string = "/bun-vfs$$/node_modules/sys/index.js";
const CONCAT_STR_18: string = "/bun-vfs$$/node_modules/string_decoder/package.json";
const CONCAT_STR_19: string = "node:string_decoder";
const CONCAT_STR_20: string = "/bun-vfs$$/node_modules/string_decoder/index.js";
const CONCAT_STR_21: string = "/bun-vfs$$/node_modules/stream/package.json";
const CONCAT_STR_22: string = "node:stream";
const CONCAT_STR_23: string = "/bun-vfs$$/node_modules/stream/index.js";
const CONCAT_STR_24: string = "/bun-vfs$$/node_modules/querystring/package.json";
const CONCAT_STR_25: string = "node:querystring";
const CONCAT_STR_26: string = "/bun-vfs$$/node_modules/querystring/index.js";
const CONCAT_STR_27: string = "/bun-vfs$$/node_modules/punycode/package.json";
const CONCAT_STR_28: string = "node:punycode";
const CONCAT_STR_29: string = "/bun-vfs$$/node_modules/punycode/index.js";
const CONCAT_STR_3: string = "/bun-vfs$$/node_modules/util/package.json";
const CONCAT_STR_30: string = "/bun-vfs$$/node_modules/process/package.json";
const CONCAT_STR_31: string = "node:process";
const CONCAT_STR_32: string = "/bun-vfs$$/node_modules/process/index.js";
const CONCAT_STR_33: string = "/bun-vfs$$/node_modules/path/package.json";
const CONCAT_STR_34: string = "node:path";
const CONCAT_STR_35: string = "/bun-vfs$$/node_modules/path/index.js";
const CONCAT_STR_36: string = "/bun-vfs$$/node_modules/os/package.json";
const CONCAT_STR_37: string = "node:os";
const CONCAT_STR_38: string = "/bun-vfs$$/node_modules/os/index.js";
const CONCAT_STR_39: string = "/bun-vfs$$/node_modules/net/package.json";
const CONCAT_STR_4: string = "node:util";
const CONCAT_STR_40: string = "node:net";
const CONCAT_STR_41: string = "/bun-vfs$$/node_modules/net/index.js";
const CONCAT_STR_42: string = "/bun-vfs$$/node_modules/https/package.json";
const CONCAT_STR_43: string = "node:https";
const CONCAT_STR_44: string = "/bun-vfs$$/node_modules/https/index.js";
const CONCAT_STR_45: string = "/bun-vfs$$/node_modules/http/package.json";
const CONCAT_STR_46: string = "node:http";
const CONCAT_STR_47: string = "/bun-vfs$$/node_modules/http/index.js";
const CONCAT_STR_48: string = "/bun-vfs$$/node_modules/events/package.json";
const CONCAT_STR_49: string = "node:events";
const CONCAT_STR_5: string = "/bun-vfs$$/node_modules/util/index.js";
const CONCAT_STR_50: string = "/bun-vfs$$/node_modules/events/index.js";
const CONCAT_STR_51: string = "/bun-vfs$$/node_modules/domain/package.json";
const CONCAT_STR_52: string = "node:domain";
const CONCAT_STR_53: string = "/bun-vfs$$/node_modules/domain/index.js";
const CONCAT_STR_54: string = "/bun-vfs$$/node_modules/crypto/package.json";
const CONCAT_STR_55: string = "node:crypto";
const CONCAT_STR_56: string = "/bun-vfs$$/node_modules/crypto/index.js";
const CONCAT_STR_57: string = "/bun-vfs$$/node_modules/constants/package.json";
const CONCAT_STR_58: string = "node:constants";
const CONCAT_STR_59: string = "/bun-vfs$$/node_modules/constants/index.js";
const CONCAT_STR_6: string = "/bun-vfs$$/node_modules/url/package.json";
const CONCAT_STR_60: string = "/bun-vfs$$/node_modules/console/package.json";
const CONCAT_STR_61: string = "node:console";
const CONCAT_STR_62: string = "/bun-vfs$$/node_modules/console/index.js";
const CONCAT_STR_63: string = "/bun-vfs$$/node_modules/buffer/package.json";
const CONCAT_STR_64: string = "node:buffer";
const CONCAT_STR_65: string = "/bun-vfs$$/node_modules/buffer/index.js";
const CONCAT_STR_66: string = "/bun-vfs$$/node_modules/assert/package.json";
const CONCAT_STR_67: string = "node:assert";
const CONCAT_STR_68: string = "/bun-vfs$$/node_modules/assert/index.js";
const CONCAT_STR_7: string = "node:url";
const CONCAT_STR_8: string = "/bun-vfs$$/node_modules/url/index.js";
const CONCAT_STR_9: string = "/bun-vfs$$/node_modules/tty/package.json";
const CONCAT_STR: string = "/bun-vfs$$/node_modules/zlib/package.json";
const SPECS_CONCAT_STR_1: string = "node:zlib";
const SPECS_CONCAT_STR_2: string = "/bun-vfs$$/node_modules/zlib/index.js";

const SPECS: Lasting<Pinned<FallbackSpec>[]> = [
  pinned(
    new FallbackSpec(
      /* name */ letters("assert"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_68).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_67).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_66).x),
      /* code */ SPECSGet,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("buffer"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_65).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_64).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_63).x),
      /* code */ specsGet1,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("console"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_62).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_61).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_60).x),
      /* code */ specsGet2,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("constants"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_59).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_58).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_57).x),
      /* code */ specsGet3,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("crypto"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_56).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_55).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_54).x),
      /* code */ specsGet4,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("domain"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_53).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_52).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_51).x),
      /* code */ specsGet5,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("events"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_50).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_49).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_48).x),
      /* code */ specsGet6,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("http"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_47).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_46).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_45).x),
      /* code */ specsGet7,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("https"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_44).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_43).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_42).x),
      /* code */ specsGet8,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("net"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_41).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_40).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_39).x),
      /* code */ specsGet9,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("os"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_38).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_37).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_36).x),
      /* code */ specsGet10,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("path"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_35).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_34).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_33).x),
      /* code */ specsGet11,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("process"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_32).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_31).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_30).x),
      /* code */ specsGet12,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("punycode"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_29).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_28).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_27).x),
      /* code */ specsGet13,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("querystring"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_26).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_25).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_24).x),
      /* code */ specsGet14,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("stream"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_23).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_22).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_21).x),
      /* code */ specsGet15,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("string_decoder"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_20).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_19).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_18).x),
      /* code */ specsGet16,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("sys"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_17).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_16).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_15).x),
      /* code */ specsGet17,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("timers"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_14).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_13).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_12).x),
      /* code */ specsGet18,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("tty"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_11).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_10).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_9).x),
      /* code */ specsGet19,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("url"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_8).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_7).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_6).x),
      /* code */ specsGet20,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("util"),
      /* indexPath */ bytesNear(new __AssertStr(CONCAT_STR_5).x),
      /* pretty */ bytesNear(new __AssertStr(CONCAT_STR_4).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR_3).x),
      /* code */ specsGet21,
    ),
  ),
  pinned(
    new FallbackSpec(
      /* name */ letters("zlib"),
      /* indexPath */ bytesNear(new __AssertStr(SPECS_CONCAT_STR_2).x),
      /* pretty */ bytesNear(new __AssertStr(SPECS_CONCAT_STR_1).x),
      /* pkgjsonPath */ bytesNear(new __AssertStr(CONCAT_STR).x),
      /* code */ specsGet22,
    ),
  ),
];

const MODULES: Lasting<(Lasting<[Bytes, Pinned<PackageJSON>, Pinned<Path>, () => string][]> | null)[]> = only<Lasting<
  [Bytes, Pinned<PackageJSON>, Pinned<Path>, () => string][]
> | null>(null);

const MAP: Lasting<(Pinned<StringHashMap<Pinned<FallbackModule>, Vec<Pinned<FallbackModule>>, typeof OfBytes3>> | null)[]> = only<Pinned<
  StringHashMap<Pinned<FallbackModule>, Vec<Pinned<FallbackModule>>, typeof OfBytes3>
> | null>(null);

function initMap(): StringHashMap<Pinned<FallbackModule>, Vec<Pinned<FallbackModule>>, typeof OfBytes3> {
  "use cold";
  // main_fields/browser_map are never read on this code path;
  // Default::default() fills them safely.
  const all: Pinned<Vec<[Bytes, Pinned<PackageJSON>, Pinned<Path>, () => string]>> = new Vec<
    [Bytes, Pinned<PackageJSON>, Pinned<Path>, () => string]
  >();
  all.reserve(23);
  for (const item of SPECS) {
    const pair: [[u32, u32], [u32, u32]] = [
      [0, 0],
      [0, 0],
    ];
    all.push([
      item.name,
      new PackageJSON(
        kept(item.name),
        Source.initPathString(item.pkgjsonPath, NOTHING),
        /* jsonTape */ null,
        /* mainFields */ StringArrayHashMap.default2(),
        ModuleType.Esm,
        /* version */ letters("0.0.0-polyfill"),
        /* scripts */ null,
        /* config */ null,
        /* packageManagerPackageId */ INVALID_PACKAGE_ID,
        /* dependencies */ DependencyMap.default(),
        /* installedDependencyRows */ [pair[0], pair[1]],
        { kind: SideEffectsKind.False },
        /* browserMap */ StringArrayHashMap.default2(),
        /* exports */ null,
        /* imports */ null,
      ),
      Path.initWithNamespaceVirtual(item.indexPath, letters("node"), item.pretty),
      item.code,
    ]);
  }
  const modules: Lasting<[Bytes, Pinned<PackageJSON>, Pinned<Path>, () => string][]> = all.all();
  const m = pinned(StringHashMap.default2<Pinned<FallbackModule>, typeof OfBytes3>(OfBytes3));
  makeOnce(MODULES, 0, () => modules);
  catchUp();
  const bytess: Lasting<[Bytes, Pinned<PackageJSON>, Pinned<Path>, () => string][]> = MODULES[0]!;
  for (const [name, pkg, path, code] of bytess) m.putAssumeCapacityVec(name, pinned(new FallbackModule(path.copy(), pkg, code)));
  return m.moved();
}

export function map(): Pinned<StringHashMap<Pinned<FallbackModule>, Vec<Pinned<FallbackModule>>, typeof OfBytes3>> {
  "use noinline";
  makeOnce(MAP, 0, () => pinned(initMap()));
  return MAP[0]!;
}

export function contentsFromPath(path: Bytes): Bytes | null {
  "use alone";
  "use among threads";
  const moduleName = path.subarray(IMPORT_PATH.length);
  const moduleName2 = moduleName.subarray(0, indexOfCharUsize(moduleName, ch("/")) ?? moduleName.length);
  const module = map().inner.get(moduleName2);
  if (module !== null) return bytesNear(module.code());
  return null;
}

const GET10_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET11_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET12_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET13_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET14_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET15_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET16_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET17_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET18_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET19_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET1_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET20_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET21_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET22_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET2_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET3_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET4_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET5_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET6_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET7_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET8_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET9_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
const GET_CELL: Lasting<(string | null)[]> = only<string | null>(newOnce<string>());
