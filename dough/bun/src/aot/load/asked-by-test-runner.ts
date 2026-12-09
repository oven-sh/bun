"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { Vec, pinned, sortPart } from "../../../rust/vec.ts";
import { letters } from "dough";
import { Mutability, Scope } from "../builtins/table/entries.ts";
import { createApplicationFoldInputs } from "./fold-inputs.ts";
import { hostPlatform } from "./index.ts";
import type { BuiltinId, BuiltinName } from "../../codegen/aot-builtin-ids.ts";
import {
  MemberLookupKind,
  canonicalId,
  findName,
  global as aotBuiltinTableGlobal,
  lookupEntry,
  member as aotBuiltinTableMember,
} from "../../codegen/aot-builtin-table.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { basename } from "../../paths/index.ts";
import { Interner, atomIsSome, vitest } from "../../sema/atom.ts";
import { BindOptions } from "../../sema/bind/index.ts";
import { RuntimeBindOptions } from "../../sema/bind/runtime.ts";
import { FileInputs, analyzeFile } from "../../sema/file-analysis.ts";
import { FoldOptions } from "../../sema/fold/inputs.ts";
import { FileKind, importSpecIdFrom } from "../../sema/hir.ts";
import { fileInOnlyDeclares, findTranspiledMark } from "../../sema/hir/runtime-syntax.ts";
import { ImportSpecifierKind, equalsImportSpecifier } from "../../sema/import-sites.ts";
import { JsxModeKind } from "../../sema/import-sites/jsx.ts";
import { DeclaredModuleType } from "../../sema/module-format.ts";
import type { FileInInArena } from "../../sema/node.ts";
import { CompileParseOptions, parseForCompile } from "../../sema/parser/summarize/compile.ts";
import { ScriptKind, isDeclarationFileName } from "../../sema/resolve.ts";
import { Session } from "../../sema/session.ts";

function writesImportOfValuesFromVitest(hir: Pinned<FileInInArena>): boolean {
  const all = hir.imports;
  let found: boolean = false;
  for (const item of all) {
    if (item.spec === vitest && !item.typeOnly) {
      let holds: boolean = atomIsSome(item.default_) || atomIsSome(item.namespace);
      if (!holds) {
        const from = item.named.start;
        const end = (item.named.start + item.named.len) >>> 0;
        holds = anyFrom(from, end, i => !hir.importSpecs[importSpecIdFrom(i)].typeOnly);
      }
      if (holds) {
        found = true;
        break;
      }
    }
  }
  return found;
}

export function importsVitest(path: Bytes, text: Bytes): boolean {
  "use tool";
  if (findTranspiledMark(text) !== null) return false;
  const session = pinned(Session.new());
  try {
    const atoms = Interner.newIn(session);
    const hasDeclarationFileName = isDeclarationFileName(path);
    const parseOptions = pinned(
      new CompileParseOptions(
        path,
        hasDeclarationFileName ? ScriptKind.Ts : null,
        /* experimentalDecorators */ false,
        /* everyFileIsAModule */ false,
        /* readsJsdoc */ false,
        /* acceptsLegacyOctal */ true,
        /* ignoresPureComments */ false,
      ),
    );
    const hir = parseForCompile(parseOptions, text, atoms);
    if (hir.hasErrors || hir.ranOutOfStack || hir.kind === FileKind.Json || hir.kind === FileKind.Declaration) return false;
    if (hasDeclarationFileName) {
      const [from2, to]: [usize, usize] = hir.body.range();
      if (to - from2 === 0 || fileInOnlyDeclares(hir)) return false;
    }
    hir.text = { kind: CowKind.Borrowed, value: text } as Cow<Bytes, Pinned<Buf>>;
    const fold = createApplicationFoldInputs(FoldOptions.default(), atoms, hostPlatform(), true);
    const bindOptions = new BindOptions(
      /* emitStandardClassFields */ false,
      /* beforeEs2020 */ false,
      /* beforeEs2017 */ false,
      RuntimeBindOptions.default(),
    );
    const file = pinned(
      new FileInputs(
        DeclaredModuleType.Unknown,
        /* importMetaMain */ null,
        /* isLibrary */ false,
        /* hostValues */ [],
        { kind: JsxModeKind.Classic },
        /* ownName */ allocSliceCopy2(basename(path)),
      ),
    );
    const analysis = analyzeFile(hir, bindOptions, fold, file, atoms)[1];
    return (
      analysis.importSites.some(x => equalsImportSpecifier(x.specifier, { kind: ImportSpecifierKind.Constant, value: vitest })) ||
      writesImportOfValuesFromVitest(hir)
    );
  } finally {
    session.drop();
  }
}

function findLockedMemberOf(holder: BuiltinId, name: BuiltinName): BuiltinId | null {
  const memberLookup = aotBuiltinTableMember(holder, name);
  if (memberLookup.kind !== MemberLookupKind.Found) return null;
  const member = memberLookup.value;
  const entry = lookupEntry(member);
  const id = entry.holder;
  const isOwn = id !== null && canonicalId(id) === holder;
  return isOwn && entry.mutability !== Mutability.ChangesOnItsOwn && entry.scope === Scope.Realm ? member : null;
}

function findLockedMemberOfGlobal(global: Bytes, name: Bytes): BuiltinId | null {
  const builtinName = findName(global);
  if (builtinName === null) return null;
  const holder = aotBuiltinTableGlobal(builtinName);
  if (holder === null) return null;
  const name2 = findName(name);
  if (name2 === null) return null;
  return findLockedMemberOf(canonicalId(holder), name2);
}

export function listsLaidAnewBetweenTestFiles(): Vec<u32> {
  const lists = pinned(new Vec<u32>());
  for (const item of [letters("process"), letters("Bun")] as const) {
    const lockedMemberOfGlobal = findLockedMemberOfGlobal(item, letters("argv"));
    if (lockedMemberOfGlobal === null) continue;
    lists.push(lockedMemberOfGlobal);
  }
  sortPart(lists.room, 0, lists.length, (x, y) => orderOf(x, y));
  return lists.moved();
}
