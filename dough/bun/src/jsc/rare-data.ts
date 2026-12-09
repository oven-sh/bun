"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { letters } from "dough";
import type { EnvLoaderMap } from "../dotenv/env-loader.ts";
import type { Store } from "./webcore-types.ts";
import type { RefPtr } from "../ptr/index.ts";

export class RareData implements Value {
  constructor(
    /** Indexed by `Stdio`. */
    readonly stdio: Inline<Lasting<(StdioStore | null)[]>, 3>,
  ) {}
}

/**
 * Uppercase first: on Windows the case-insensitive compare in `slot` matches
 * the uppercase entry for either input case.
 */
export const PROXY_ENV_KEYS: Lasting<Bytes[]> = [
  letters("HTTP_PROXY"),
  letters("http_proxy"),
  letters("HTTPS_PROXY"),
  letters("https_proxy"),
  letters("ALL_PROXY"),
  letters("all_proxy"),
  letters("NO_PROXY"),
  letters("no_proxy"),
];

/**
 * The proxy keys as the env map held them when the test runner started.
 * `process.env` writes to these keys go through `Bun__setEnvValue` into the
 * per-VM env map, which seeds every later global's `process.env`, so
 * `--isolate` restores them from this between files.
 */
export class ProxyEnvSnapshot implements Value {
  unused: u8 = 0;

  static capture(map: Pinned<EnvLoaderMap>): Pinned<ProxyEnvSnapshot> {
    const key = PROXY_ENV_KEYS[0];
    map.get(key);
    const key2 = PROXY_ENV_KEYS[1];
    map.get(key2);
    const key3 = PROXY_ENV_KEYS[2];
    map.get(key3);
    const key4 = PROXY_ENV_KEYS[3];
    map.get(key4);
    const key5 = PROXY_ENV_KEYS[4];
    map.get(key5);
    const key6 = PROXY_ENV_KEYS[5];
    map.get(key6);
    const key7 = PROXY_ENV_KEYS[6];
    map.get(key7);
    const key8 = PROXY_ENV_KEYS[7];
    map.get(key8);
    return new ProxyEnvSnapshot();
  }
}

export class StdioStore implements Value {
  constructor(readonly store: Pinned<RefPtr<Pinned<Store>>>) {}
}

export class ThrownProxyEnvSnapshot {
  constructor(readonly error: Pinned<ProxyEnvSnapshot>) {}
}
