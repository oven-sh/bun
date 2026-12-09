"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, startsWithText } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { isInNodeModules } from "./index.ts";
import { importMock, requireMock } from "../../sema/atom.ts";
import { ExprKindTag } from "../../sema/hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../sema/hir/expr-flags.ts";
import { type ImportSiteKind, ImportSiteKindTag, ImportSpecifierKind, importSiteKindCall } from "../../sema/import-sites.ts";
import { isModuleCallOfPlugin } from "../../sema/import-sites/call-sites.ts";
import { basename, join, parentDirectory } from "../../sema/resolve.ts";
import { CodeResolutionKind, ExternalKind, SiteResolutionKind } from "../../sema/resolve/code.ts";
import type { FinishedFile } from "../../sema/resolve/code-host.ts";

const EXTENSIONS: Lasting<Bytes[]> = [
  letters(".tsx"),
  letters(".ts"),
  letters(".jsx"),
  letters(".cts"),
  letters(".cjs"),
  letters(".js"),
  letters(".mjs"),
  letters(".mts"),
  letters(".json"),
];

function findFileAt(path: Pinned<Buf>, isFile: (a: Bytes) => boolean): Pinned<Buf> | null {
  if (isFile(path.bytes())) return path;
  const with_ = (middle: Bytes, extension: Bytes): Pinned<Buf> => concat(path.bytes(), middle, extension);
  let found: Pinned<Buf> | null = null;
  outer: {
    for (const item of EXTENSIONS) {
      const item2 = with_(NOTHING, item);
      if (isFile(item2.bytes())) {
        found = item2;
        break outer;
      }
    }
    for (const item of EXTENSIONS) {
      const item2 = with_(letters("/index"), item);
      if (isFile(item2.bytes())) {
        found = item2;
        break outer;
      }
    }
  }
  return found;
}

function loadsManualMock(file: Pinned<FinishedFile>, kind: ImportSiteKind): boolean {
  const exprId = importSiteKindCall(kind);
  const exprKind = exprId !== null ? file.hir.exprs[exprId].kind : null;
  if (!(exprKind !== null && exprKind.kind === ExprKindTag.Call)) return false;
  const call = exprKind.value;
  if (kind.kind === ImportSiteKindTag.MockModule) {
    const site = kind.value;
    return file.hir.calls[call].args.len === 1 && !isModuleCallOfPlugin(file.hir, file.bound, site);
  }
  if (kind.kind === ImportSiteKindTag.ImportByTestRunner || kind.kind === ImportSiteKindTag.RequireByTestRunner) {
    const callee = fileInSkipTypeAssertions(file.hir, file.hir.calls[call].callee);
    const key = fileInMemberKey(file.hir, callee);
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const name = getValueOfMemberKey(key[1]);
      if (name === importMock || name === requireMock) return true;
    }
    return false;
  }
  return false;
}

export function findManualMocks(file: Pinned<FinishedFile>, workingDirectory: Bytes, isFile: (a: Bytes) => boolean): Vec<Pinned<Buf>> {
  const found = pinned(new Vec<Pinned<Buf>>());
  const all = file.analysis.importSites;
  const resolutions = file.resolutions;
  const count = Math.min(all.length, resolutions.length);
  for (let i = 0; i < count; i++) {
    const site = all[i];
    const resolution = resolutions[i];
    const specifier = site.specifier;
    if (specifier.kind !== ImportSpecifierKind.Constant) continue;
    const written = specifier.value;
    if (!loadsManualMock(file, site.kind)) continue;
    const fileWritten = file.atoms.bytes(written);
    const beside = (path: Bytes): Pinned<Buf> => concat(parentDirectory(path), letters("/__mocks__/"), basename(path));
    let candidate: Pinned<Buf>;
    done: {
      if (resolution.kind === SiteResolutionKind.Constant && resolution.value.kind === CodeResolutionKind.File) {
        const module = resolution.value.value;
        if (module.hostModule === null && !isInNodeModules(module.path)) {
          candidate = beside(module.path);
          break done;
        }
      }
      if (
        resolution.kind === SiteResolutionKind.Constant &&
        resolution.value.kind === CodeResolutionKind.External &&
        resolution.value.specifier.length >= 1 &&
        (resolution.value.specifier[0] === ch(".") || resolution.value.specifier[0] === ch("/")) &&
        resolution.value.what === ExternalKind.UncompiledCode
      ) {
        candidate = beside(join(parentDirectory(file.path), fileWritten).bytes());
      } else if (!startsWithText(fileWritten, ".") && !startsWithText(fileWritten, "/")) {
        const name = stripPrefix(fileWritten, "node:") ?? fileWritten;
        candidate = concat(workingDirectory, letters("/__mocks__/"), name);
      } else {
        continue;
      }
    }
    const fileAt = findFileAt(candidate, isFile);
    if (fileAt !== null) found.push(fileAt);
  }
  return found.moved();
}
