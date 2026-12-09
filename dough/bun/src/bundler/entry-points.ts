"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, bytesNear } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { Formatter, displayed } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { usizeOf } from "../../rust/integers.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, int, u64 } from "dough";
import type { Source } from "../ast/index.ts";
import { hexIntLower } from "../bun-core/fmt.ts";
import { Encoding, QuoteEscapeFormatFlags, formatEscapes } from "../bun-core/string/immutable.ts";
import { NAMESPACE_WITH_COLON } from "../js-parser/index.ts";
import { Cursor } from "../model/core/io/cursor.ts";
import { update } from "../model/wyhash.ts";
import { Wyhash11, hash } from "../wyhash/index.ts";

export class ClientEntryPoint implements Value {
  constructor(readonly source: Inline<Pinned<Source>>) {}
}

export class ServerEntryPoint implements Value {
  unused: u8 = 0;

  moved(): ServerEntryPoint {
    return new ServerEntryPoint();
  }

  become(this: Pinned<ServerEntryPoint>, other: ServerEntryPoint): void {}

  static default(): Pinned<ServerEntryPoint> {
    return ServerEntryPoint.default2();
  }

  static default2(): ServerEntryPoint {
    return new ServerEntryPoint();
  }

  generate(this: Pinned<ServerEntryPoint>, isHotReloadEnabled: boolean, pathToUse: Bytes): void {
    // Use the global arena so this buffer's lifetime is decoupled
    // from whichever arena the caller's VM happens to be using; the
    // slice is read later from `getHardcodedModule` which outlives any
    // per-transpile arena.
    let code: Pinned<Buf>;
    if (isHotReloadEnabled) {
      const v = pinned(new Buf());
      //${{server.hostname}}:${{server.port}}`);\n\
      //${{server.hostname}}:${{server.port}}`);\n\
      //${{server.hostname}}:${{server.port}}`);\n\
      //${{server.hostname}}:${{server.port}}`);\n\
      const formatter = new Formatter();
      formatEscapes(pathToUse, new QuoteEscapeFormatFlags(ch("'"), false, Encoding.Utf8)).fmt(formatter);
      v.addText("// @bun\nimport * as start from '");
      v.addText(formatter.text);
      v.addText(
        "';\nvar hmrSymbol = Symbol(\"BunServerHMR\");\nvar entryNamespace = start;\nfunction isServerConfig(def) {\n   return def && def !== globalThis && (typeof def.fetch === 'function' || def.app != undefined) && typeof def.stop !== 'function';\n}\nif (typeof entryNamespace?.then === 'function') {\n   entryNamespace = entryNamespace.then((entryNamespace) => {\n      var def = entryNamespace?.default;\n      if (isServerConfig(def))  {\n        var server = globalThis[hmrSymbol];\n        if (server) {\n           server.reload(def);\n           console.debug(`Reloaded ${server.development ? 'development ' : ''}server: ${server.protocol}://${server.hostname}:${server.port}`);\n        } else {\n           server = globalThis[hmrSymbol] = Bun.serve(def);\n           console.debug(`Started ${server.development ? 'development ' : ''}server: ${server.protocol}://${server.hostname}:${server.port}`);\n        }\n      }\n   }, reportError);\n} else if (isServerConfig(entryNamespace?.default)) {\n   var server = globalThis[hmrSymbol];\n   if (server) {\n      server.reload(entryNamespace.default);\n      console.debug(`Reloaded ${server.development ? 'development ' : ''}server: ${server.protocol}://${server.hostname}:${server.port}`);\n   } else {\n      server = globalThis[hmrSymbol] = Bun.serve(entryNamespace.default);\n      console.debug(`Started ${server.development ? 'development ' : ''}server: ${server.protocol}://${server.hostname}:${server.port}`);\n   }\n}\n",
      );
      code = v;
    } else {
      const v = pinned(new Buf());
      //${{server.hostname}}:${{server.port}}`);\n\
      //${{server.hostname}}:${{server.port}}`);\n\
      const formatter = new Formatter();
      formatEscapes(pathToUse, new QuoteEscapeFormatFlags(ch('"'), false, Encoding.Utf8)).fmt(formatter);
      v.addText('// @bun\nimport * as start from "');
      v.addText(formatter.text);
      v.addText(
        "\";\nvar entryNamespace = start;\nfunction isServerConfig(def) {\n   return def && def !== globalThis && (typeof def.fetch === 'function' || def.app != undefined) && typeof def.stop !== 'function';\n}\nif (typeof entryNamespace?.then === 'function') {\n   entryNamespace = entryNamespace.then((entryNamespace) => {\n      if (isServerConfig(entryNamespace?.default))  {\n        const server = Bun.serve(entryNamespace.default);\n        console.debug(`Started ${server.development ? 'development ' : ''}server: ${server.protocol}://${server.hostname}:${server.port}`);\n      }\n   }, reportError);\n} else if (isServerConfig(entryNamespace?.default)) {\n   const server = Bun.serve(entryNamespace.default);\n   console.debug(`Started ${server.development ? 'development ' : ''}server: ${server.protocol}://${server.hostname}:${server.port}`);\n}\n",
      );
      // Free the previous buffer on regenerate (hot reload) instead of
      // leaking it. `contents` is either "" or a previously generated buffer.
      // (Handled implicitly: assigning to `Box<[u8]>` drops the old one.)
      code = v;
    }
  }
}

export function macroEntryPointGenerateId(entryPath: Bytes, functionName: Bytes, buf: Bytes, len: Ref<u32>): i32 {
  const hasher = Wyhash11.init(0n);
  update(hasher, NAMESPACE_WITH_COLON);
  update(hasher, entryPath);
  update(hasher, functionName);
  const hash = hasher.final();
  const fmt = hexIntLower(hash);
  const cursor = pinned(new Cursor(buf, 0));
  cursor.writeAll(bytesNear(`${asUtf8(NAMESPACE_WITH_COLON)}//${displayed(fmt)}.js`))!;
  const n = usizeOf(u64(cursor.at));
  const specifier = buf.subarray(0, n);
  len.value = specifier.length >>> 0;
  return macroEntryPointGenerateIdFromSpecifier(specifier);
}

function macroEntryPointGenerateIdFromSpecifier(specifier: Bytes): i32 {
  "use inline";
  // Same-size bitcast u32 → i32.
  return int(hash(specifier) & 0xffffffffn) | 0;
}
