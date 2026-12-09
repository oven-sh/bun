"use on demand";
"use among threads";
import { stripSuffix } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isSame, kept } from "../../rust/bytes.ts";
import { caught, unreachable } from "../../rust/core.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, letters } from "dough";
import { DEFAULT_URL, jsValueIsEmptyOrUndefinedOrNull, jsValueJsBoolean, jsValueToBunString } from "../ahead.ts";
import { Log, Source } from "../ast/index.ts";
import { ThrownToJSError, ToJSError } from "../ast/nodes.ts";
import { JsError, ThrownJsError } from "../bun-core/global.ts";
import { immutableLastIndexOfChar } from "../bun-core/string/immutable.ts";
import { type CoreString, STRING_VIEW_EMPTY, stringViewFromBytes, stringViewStatic } from "../bun-core/string/index.ts";
import { StringArrayHashMap } from "../collections/array-hash-map.ts";
import { EnvLoaderMap, HashTableValue, Loader } from "../dotenv/env-loader.ts";
import { Parser, RegistryKey, loadNpmrc as iniLoadNpmrc } from "../ini/index.ts";
import { exprJscExprToJs } from "../js-parser-jsc/expr-jsc.ts";
import { stringToJs } from "../jsc/bun-string-jsc.ts";
import { errorErrNameName, errorFromToJSError } from "../jsc/error.ts";
import { jsGlobalObjectThrowError, jsGlobalObjectThrowTypeError } from "../jsc/jsglobal-object.ts";
import { jsObjectCreate } from "../jsc/jsobject.ts";
import { JSPropertyIteratorOptions } from "../jsc/jsproperty-iterator.ts";
import { bunVm } from "../model/jsc/js-global-object.ts";
import { JSPropertyIterator } from "../model/jsc/js-property-iterator.ts";
import { JSVALUE_UNDEFINED, type JSValue } from "../model/jsc/js-value.ts";
import { BunInstall, NpmRegistry, type NpmUrlAuth } from "../options-types/schema.ts";

export function loadNpmrc(contents: Bytes, env: JSValue): JSValue {
  const source = pinned(Source.initPathString(letters("<js>"), contents));
  const log = Log.init();
  // The loader is either VM-owned or built locally; keep local storage in
  // an `Option` so both arms yield the same `&Loader` type.
  let envStorage: Pinned<Loader> | null = null;
  let env2: Pinned<Loader>;
  if (jsValueIsEmptyOrUndefinedOrNull(env)) {
    env2 = bunVm().transpiler.env!;
  } else {
    const envmap = pinned(StringArrayHashMap.default2<Pinned<HashTableValue>>());
    const envobj = env.getObject();
    if (envobj === null) throw new ThrownJsError(jsGlobalObjectThrowTypeError("env must be an object"));
    const objectIter = pinned(JSPropertyIterator.init(envobj, JSPropertyIteratorOptions.new(false, true)));
    envmap.inner.ensureTotalCapacity(objectIter.len);
    for (let item = objectIter.next(); item !== null; item = objectIter.next()) {
      const [key, jsValue] = item;
      const keyslice = pinned(key.toOwnedSlice());
      if (jsValue.isUndefined()) continue;
      const slice = pinned(jsValueToBunString(jsValue).toOwnedSlice());
      envmap.put(keyslice.bytes(), new HashTableValue(slice.bytes()));
    }
    envStorage = Loader.initWithMap(new EnvLoaderMap(envmap.moved()));
    env2 = envStorage!;
  }
  const install = BunInstall.default();
  iniLoadNpmrc(install, env2, log, source);
  // The package manager applies `urlAuth` in `Options.load`; the same walk reports what the default registry would get.
  const registry = install.defaultRegistry;
  const defaultUrl = registry !== null ? kept(registry.url) : bytesNear(DEFAULT_URL);
  const self = RegistryKey.fromUrl(defaultUrl);
  let next: usize | null = self.key.length;
  let withDefaultPort: Bytes | null = null as Bytes | null;
  const next2 = (): Bytes | null => {
    const key = withDefaultPort;
    withDefaultPort = null;
    if (key !== null) return key;
    const end = next;
    next = null;
    if (end === null) return null;
    const current = cut(self.key, 0, end);
    const key2 = self.withDefaultPort;
    const bytes = key2 !== null ? cut(key2, 0, end + key2.length - self.key.length) : null;
    withDefaultPort = bytes;
    const rest = stripSuffix(current, "/");
    let shorter: usize;
    if (rest !== null) {
      shorter = rest.length;
    } else {
      const lastIndex = immutableLastIndexOfChar(current, ch("/"));
      shorter = lastIndex !== null ? lastIndex + 1 : 0;
    }
    next = shorter > 0 ? shorter : null;
    return current;
  };
  let found: NpmUrlAuth | null = null;
  for (;;) {
    const key = next2();
    if (key === null) break;
    const result = install.urlAuth.all().find(item => isSame(item.key, key)) ?? null;
    if (result !== null) {
      found = result;
      break;
    }
  }
  const npmRegistry: Pinned<NpmRegistry> | null = found !== null ? found.credentials.clone() : null;
  if (npmRegistry !== null) {
    if (install.defaultRegistry === null)
      install.defaultRegistry = new NpmRegistry(
        defaultUrl,
        /* username */ NOTHING,
        /* password */ NOTHING,
        /* token */ NOTHING,
        /* auth */ NOTHING,
        /* declaredInNpmrc */ false,
      );
    const registry = install.defaultRegistry;
    if (!registry.hasCredentials() || registry.declaredInNpmrc) {
      registry.token = npmRegistry.token;
      registry.auth = npmRegistry.auth;
      registry.username = npmRegistry.username;
      registry.password = npmRegistry.password;
    }
  }
  const defaultRegistry = install.defaultRegistry;
  let string2: [CoreString, CoreString, CoreString, CoreString, CoreString];
  if (defaultRegistry === null) {
    string2 = [stringViewStatic(DEFAULT_URL), STRING_VIEW_EMPTY(), STRING_VIEW_EMPTY(), STRING_VIEW_EMPTY(), STRING_VIEW_EMPTY()];
  } else {
    string2 = [
      stringViewFromBytes(defaultRegistry.url),
      stringViewFromBytes(defaultRegistry.token),
      stringViewFromBytes(defaultRegistry.username),
      stringViewFromBytes(defaultRegistry.password),
      stringViewFromBytes(defaultRegistry.auth),
    ];
  }
  const [defaultRegistryUrl, defaultRegistryToken, defaultRegistryUsername, defaultRegistryPassword, defaultRegistryAuth] = string2;
  // Rust has no field reflection; mirror struct-literal object creation with
  // a local `PojoFields` impl (the bun_jsc-convention until `#[derive(PojoFields)]`
  // lands) so each `bun.String → JSValue` encoding interleaves with `put()` and
  // stays on the stack for JSC's conservative scan.
  const pojo = pinned(
    new Pojo(
      defaultRegistryUrl,
      defaultRegistryToken,
      defaultRegistryUsername,
      defaultRegistryPassword,
      defaultRegistryAuth,
      install.ignoreScripts,
      install.linkWorkspacePackages,
      install.exact,
      install.hoist,
    ),
  );
  return jsObjectCreate(pojo);
}

export class Pojo implements Value {
  constructor(
    readonly defaultRegistryUrl: CoreString,
    readonly defaultRegistryToken: CoreString,
    readonly defaultRegistryUsername: CoreString,
    readonly defaultRegistryPassword: CoreString,
    readonly defaultRegistryAuth: CoreString,
    public ignoreScripts: boolean | null,
    readonly linkWorkspacePackages: boolean | null,
    readonly saveExact: boolean | null,
    readonly hoist: boolean | null,
  ) {}

  static get FIELD_COUNT(): 9 {
    return 9;
  }

  putFields(this: Pinned<Pojo>, put: (a: Bytes, b: JSValue) => void): void {
    put(letters("default_registry_url"), stringToJs(this.defaultRegistryUrl));
    put(letters("default_registry_token"), stringToJs(this.defaultRegistryToken));
    put(letters("default_registry_username"), stringToJs(this.defaultRegistryUsername));
    put(letters("default_registry_password"), stringToJs(this.defaultRegistryPassword));
    put(letters("default_registry_auth"), stringToJs(this.defaultRegistryAuth));
    put(letters("ignore_scripts"), optionalBool(this.ignoreScripts));
    put(letters("link_workspace_packages"), optionalBool(this.linkWorkspacePackages));
    put(letters("save_exact"), optionalBool(this.saveExact));
    put(letters("hoist"), optionalBool(this.hoist));
  }
}

function optionalBool(b: boolean | null): JSValue {
  return b !== null ? jsValueJsBoolean(b) : JSVALUE_UNDEFINED;
}

export function parse(source: Bytes): JSValue {
  const env = bunVm().transpiler.env!;
  const source2 = pinned(Source.initPathString(letters("<src>"), source));
  const parser = pinned(Parser.init(source2, env));
  parser.parse();
  const result = caught(() => exprJscExprToJs(parser.out), ThrownToJSError);
  if (!(result instanceof ThrownToJSError)) return result;
  if (result instanceof ThrownToJSError && result.error === ToJSError.OutOfMemory) throw new ThrownJsError(JsError.OutOfMemory);
  if (result instanceof ThrownToJSError && result.error === ToJSError.JSError) throw new ThrownJsError(JsError.Thrown);
  if (!(result instanceof ThrownToJSError)) unreachable();
  const e = result.error;
  throw new ThrownJsError(
    jsGlobalObjectThrowError(errorFromToJSError(e), "Failed to convert the INI document to JavaScript", errorErrNameName),
  );
}
