"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefixBytes } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, isAsciiDigit, isAsciiLetter, isSame, isText, startsWith } from "../../../rust/bytes.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import { Vec, only, partitionPoint, pinned } from "../../../rust/vec.ts";
import { addressOfElement, ch, letters } from "dough";
import { Archive, bunBuiltinSourcesNameOf, bunBuiltinSourcesRecords } from "../../builtin-sources/index.ts";
import { indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { BUILTIN_NAME_COUNT } from "../../codegen/aot-builtin-ids.ts";
import { global, isSymbolName, textOfName } from "../../codegen/aot-builtin-table.ts";

export const TYPE_ROOT: Bytes = bytesOf("/$bun/packages/node_modules/@types");
export const GLOBALS_OF_TEST_RUNNER: Bytes = bytesOf("/$bun/packages/node_modules/bun-types/test-globals.d.ts");
export const OTHER_NAMES_OF_TEST_RUNNER_PATH: Bytes = bytesOf("/$bun/types/test-runner.d.ts");

export const OTHER_NAMES_OF_TEST_RUNNER: Bytes = bytesOf(
  'declare module "@jest/globals" {\n  export * from "bun:test";\n}\ndeclare module "vitest" {\n  export * from "bun:test";\n}\n',
);

export const GLOBALS_THAT_NOTHING_DECLARES_PATH: Bytes = bytesOf("/$bun/types/globals.d.ts");

export function globalsThatNothingDeclares(): Bytes {
  if (TEXT[0] === null) {
    const turn = beginOnce(addressOfElement(TEXT, 0));
    try {
      if (TEXT[0] === null) {
        TEXT[0] = null;
        const isStart = (byte: u8): boolean => isAsciiLetter(byte) || byte === 95 || byte === 36;
        const text = pinned(new Buf());
        for (let name = 0; name < BUILTIN_NAME_COUNT; name++) {
          const written = textOfName(name);
          const isIdentifier = written.length > 0 && isStart(written[0]) && written.every(x => isStart(x) || isAsciiDigit(x));
          const isKnownByItself = isText(written, "undefined") || isText(written, "globalThis");
          if (isIdentifier && !isKnownByItself && !isSymbolName(name) && global(name) !== null)
            text.add(concat(letters("declare var "), written, letters(": any;\n")).bytes());
        }
        TEXT[0] = text;
      }
    } finally {
      endOnce(turn);
    }
  }
  return TEXT[0]!.bytes();
}

const TEXT: Lasting<(Pinned<Buf> | null)[]> = only<Pinned<Buf> | null>(null);

/**
 * The module "bun" of a project that has not installed Bun's types. `tsc` finds no such module, and `any` in place of what
 * is imported from it. `int32` is a promise to the build, so a value that breaks it is an error there too.
 */
export const PROMISED_TYPES_PATH: Bytes = bytesOf("/$bun/types/promised.d.ts");

export const PROMISED_TYPES: Bytes = bytesOf('declare module "bun" {\n  export type int32 = number;\n}\n');
export const PACKAGES: Bytes = bytesOf("/$bun/packages/node_modules/");
export const IN_ARCHIVE: Bytes = bytesOf("types/");

function nameInArchive(path: Bytes): Pinned<Buf> | null {
  "use inline";
  const rest = stripPrefixBytes(path, PACKAGES);
  if (rest === null) return null;
  return concat(IN_ARCHIVE, rest);
}

function nameOfDirectory(path: Bytes): Pinned<Buf> | null {
  "use inline";
  return nameInArchive(concat(path, letters("/")).bytes());
}

export function isFile(path: Bytes): boolean {
  const name = nameInArchive(path);
  return name !== null && Archive.has(name.bytes());
}

export function isDir(path: Bytes): boolean {
  const name = nameOfDirectory(path);
  if (name === null) return false;
  bunBuiltinSourcesRecords();
  const bytess = bunBuiltinSourcesRecords();
  const first = partitionPoint(bytess, 0, bytess.length, record => orderOfBytes(bunBuiltinSourcesNameOf(record), name.bytes()) < 0);
  let found: Bytes | null = null;
  for (let i = first; i < bytess.length; i++) {
    const nameOf2 = bunBuiltinSourcesNameOf(bytess[i]);
    if (!startsWith(nameOf2, name.bytes())) break;
    found = nameOf2;
    break;
  }
  return found !== null;
}

export function read(path: Bytes): Pinned<Buf> | null {
  const name = nameInArchive(path);
  if (name === null) return null;
  return Archive.read(name.bytes());
}

export function entries(path: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] {
  const [files, directories]: [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] = [
    pinned(new Vec<Pinned<Buf>>()),
    pinned(new Vec<Pinned<Buf>>()),
  ];
  const directory = nameOfDirectory(path);
  if (directory === null) return [files, directories];
  const records = bunBuiltinSourcesRecords();
  const first = partitionPoint(records, 0, records.length, record => orderOfBytes(bunBuiltinSourcesNameOf(record), directory.bytes()) < 0);
  for (let i = first; i < records.length; i++) {
    const name = bunBuiltinSourcesNameOf(records[i]);
    if (!startsWith(name, directory.bytes())) break;
    const rest = name.subarray(directory.length);
    const end = indexOfCharUsize(rest, ch("/"));
    if (end === null) {
      files.push(Buf.of(rest));
    } else if (
      end !== null &&
      (directories.length === 0 || !isSame(directories.room[directories.length - 1].bytes(), rest.subarray(0, end)))
    ) {
      directories.push(Buf.of(rest.subarray(0, end)));
    }
  }
  return [files, directories];
}
