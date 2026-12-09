"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, isText } from "../../../rust/bytes.ts";
import { displayed } from "../../../rust/formatting.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { formatJsonStringUtf8, hexByteLower, jsonFormatterUTF8OptionsDefault } from "../../bun-core/fmt.ts";
import { contains, indexOfAny, indexOfCharUsize, split } from "../../bun-core/string/immutable.ts";
import "../../common/answers.ts";
import { basename } from "../../sema/resolve.ts";
import { ShardedMapOfBytes } from "../../sema/util.ts";

const START_OF_QUERY: Bytes = bytesOf("%3f");

export class ModuleWithQuery implements Value {
  constructor(
    readonly file: Pinned<Buf>,
    readonly query: Pinned<Buf>,
    readonly wrapper: Pinned<Buf> | null,
  ) {}
}

export class ModulesWithQueries implements Value {
  constructor(readonly modules: ShardedMapOfBytes<ModuleWithQuery>) {}

  static default(): ModulesWithQueries {
    return new ModulesWithQueries(new ShardedMapOfBytes<ModuleWithQuery>());
  }

  add(file: Bytes, query: Bytes): Buf {
    const path = pinned(createPath(file, query));
    const constructor_ = findWorkerConstructor(query);
    if (constructor_ !== null) path.addShort(0x736a6d2en, 4);
    if (this.modules.get(path.bytes()) === null) {
      const module = new ModuleWithQuery(
        Buf.of(file),
        Buf.of(query),
        constructor_ !== null ? writeWorkerWrapper(file, constructor_) : null,
      );
      this.modules.insert(path.bytes(), module);
    }
    return path.moved();
  }

  addText(file: Bytes, specifier: Bytes, text: Pinned<Buf>): void {
    const [query, path]: [Pinned<Buf>, Pinned<Buf>] = createPathOfText(file, specifier);
    if (this.modules.get(path.bytes()) === null) {
      const module = new ModuleWithQuery(Buf.of(file), query, text);
      this.modules.insert(path.bytes(), module);
    }
  }

  findText(file: Bytes, specifier: Bytes): Pinned<Buf> | null {
    const path = createPathOfText(file, specifier)[1];
    const isMade = this.modules.get(path.bytes()) !== null;
    return isMade ? path : null;
  }

  find(path: Bytes): ModuleWithQuery | null {
    "use inline";
    const pathContains = contains(path, START_OF_QUERY);
    if (pathContains) return this.modules.get(path);
    return null;
  }

  textInPlaceOfFile(path: Bytes): Bytes | null {
    const moduleWithQuery = this.find(path);
    if (moduleWithQuery === null) return null;
    const wrapper = moduleWithQuery.wrapper;
    return wrapper !== null ? wrapper.bytes() : null;
  }

  fileBehind(path: Bytes): Bytes {
    const moduleWithQuery = this.find(path);
    return moduleWithQuery !== null ? moduleWithQuery.file.bytes() : path;
  }
}

export function hasViteSuffix(query: Bytes): boolean {
  const parameters = stripPrefix(query, "?") ?? query;
  const iterator = split(parameters, letters("&"));
  let found: boolean = false;
  for (let it = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
    if (isText(it, "raw") || isText(it, "url") || isText(it, "worker") || isText(it, "sharedworker")) {
      found = true;
      break;
    }
  }
  return found;
}

export function findWorkerConstructor(query: Bytes): string | null {
  const parameters = stripPrefix(query, "?") ?? query;
  const left = split(parameters, letters("&"));
  const iterator = split(parameters, letters("&"));
  let found: boolean = false;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (isText(next, "url")) {
      found = true;
      break;
    }
  }
  let result: string | null = null;
  for (let it = left.iteratorNext(); it !== null; it = left.iteratorNext()) {
    const item: string | null = isText(it, "worker") ? "Worker" : isText(it, "sharedworker") ? "SharedWorker" : null;
    if (item === null) continue;
    result = item;
    break;
  }
  return result !== null && !found ? result : null;
}

function writeWorkerWrapper(file: Bytes, constructor_: string): Buf {
  const name = basename(file);
  const quote = (text: Pinned<Buf>): string => {
    return displayed(formatJsonStringUtf8(text.bytes(), jsonFormatterUTF8OptionsDefault()));
  };
  const index = indexOfAny(name, letters("#%\\")) !== null;
  const named = index
    ? `import.meta.dir + ${quote(pinned(concat(letters("/"), name)))}`
    : `new URL(${quote(pinned(concat(letters("./"), name)))}, import.meta.url)`;
  return Buf.ofText(
    `export default function WorkerWrapper(options) {\n  return new ${constructor_}(${named}, { type: "module", name: options?.name });\n}\n`,
  );
}

function createPathOfText(file: Bytes, specifier: Bytes): [Pinned<Buf>, Pinned<Buf>] {
  "use inline";
  const query = pinned(concat(letters("?"), specifier));
  const buffer = pinned(createPath(file, query.bytes()));
  const path = pinned(concat(buffer.bytes(), letters(".mjs")));
  return [query, path];
}

function createPath(file: Bytes, query: Bytes): Buf {
  const nameStart = file.length - basename(file).length;
  const name = file.subarray(nameStart);
  const stemEnd = nameStart + (indexOfCharUsize(name, ch(".")) ?? name.length);
  const path = pinned(new Buf(file.length + 3 * query.length));
  path.add(file.subarray(0, stemEnd));
  for (const byte of query) {
    let holds: boolean;
    switch (byte) {
      case 97:
      case 98:
      case 99:
      case 100:
      case 101:
      case 102:
      case 103:
      case 104:
      case 105:
      case 106:
      case 107:
      case 108:
      case 109:
      case 110:
      case 111:
      case 112:
      case 113:
      case 114:
      case 115:
      case 116:
      case 117:
      case 118:
      case 119:
      case 120:
      case 121:
      case 122:
      case 48:
      case 49:
      case 50:
      case 51:
      case 52:
      case 53:
      case 54:
      case 55:
      case 56:
      case 57:
      case 95:
      case 45:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (holds) {
      path.push(byte);
    } else {
      const [highDigit, lowDigit]: Bytes = hexByteLower(byte);
      path.pushAll(ch("%"), highDigit, lowDigit);
    }
  }
  path.add(file.subarray(stemEnd));
  return path.moved();
}
