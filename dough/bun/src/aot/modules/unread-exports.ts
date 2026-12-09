"use on demand";
"use among threads";
import { orderOf, unreachable } from "../../../rust/core.ts";
import { Vec, filled, pinned, sortPart, vecOf } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { ExportBindingKind, type ImportBinding, ImportBindingKind, type ModuleExport } from "./bindings.ts";
import { type FileRow, type StoredSiteAnswer, StoredSiteAnswerKind } from "./graph.ts";
import { NamedMemberKind } from "./imports.ts";
import type { Interop } from "./interop.ts";
import { type ModuleRef, ModuleRefKind } from "./plan.ts";
import { ImportPhase, ModuleKind, RequireResult } from "../../codegen/aot-schema.ts";
import { KNOWN_default, KNOWN_then, esModule } from "../../sema/atom.ts";
import { type SymbolId, symbolIdCmp } from "../../sema/bind/index.ts";
import { type ImportSiteKind, ImportSiteKindTag } from "../../sema/import-sites.ts";
import type { FileId, Sym } from "../../sema/program.ts";

class DataModule implements Value {
  constructor(
    public row: usize,
    readonly marks: [usize, usize],
    public keepsEveryName: boolean,
  ) {}
}

class ExportReads implements Value {
  constructor(
    readonly placeByFile: Inline<Pinned<Vec<u32 | null>>>,
    readonly modules: Inline<Pinned<Vec<Pinned<DataModule>>>>,
    readonly isRead: Inline<Pinned<Vec<boolean>>>,
    public everyModuleKeepsEveryName: boolean,
  ) {}

  static new(rows: Lasting<Pinned<FileRow>[]>): Pinned<ExportReads> {
    let best: usize | null = null;
    let top: usize | null = null;
    for (const row of rows) {
      const item = row.file + 1;
      if (top === null || orderOf(item, top) >= 0) {
        best = item;
        top = item;
      }
    }
    const fileCount = best ?? 0;
    const reads = pinned(
      new ExportReads(
        /* placeByFile */ vecOf<u32 | null>(filled<u32 | null>(fileCount, null)),
        /* modules */ new Vec<Pinned<DataModule>>(),
        /* isRead */ new Vec<boolean>(),
        /* everyModuleKeepsEveryName */ false,
      ),
    );
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      if (row.interop.kind !== ModuleKind.Data || row.exports.length === 0) continue;
      const all = row.exports.all();
      let best: usize | null = null;
      let top: usize | null = null;
      for (const item of all) {
        const variable = ownVariable(row.file, item);
        if (variable === null) continue;
        const item2 = variable + 1;
        if (top === null || orderOf(item2, top) >= 0) {
          best = item2;
          top = item2;
        }
      }
      const markCount = best ?? 0;
      const firstMark = reads.isRead.length;
      reads.isRead.resize(firstMark + markCount, false);
      reads.placeByFile.room[row.file] = reads.modules.length;
      reads.modules.push(
        new DataModule(
          index,
          [firstMark, firstMark + markCount],
          row.isLibrary || row.isLeftToLoader || row.hasDynamicNames || row.reachesMock || answersRequireWithNamespace(row.interop),
        ),
      );
    }
    return reads;
  }

  find(this: Pinned<ExportReads>, file: FileId): usize | null {
    "use inline";
    const place = file < this.placeByFile.length ? this.placeByFile.room[file] : null;
    return place;
  }

  readVariable(this: Pinned<ExportReads>, variable: Sym): void {
    const place = this.find(variable.file);
    if (place === null) return;
    const [from, to] = this.modules.room[place].marks;
    const at = variable.id;
    if (at < to - from) this.isRead.room[from + at] = true;
  }

  keepEveryName(this: Pinned<ExportReads>, file: FileId): void {
    const place = this.find(file);
    if (place !== null) this.modules.room[place].keepsEveryName = true;
  }

  askForEveryName(this: Pinned<ExportReads>, module: ModuleRef): void {
    switch (module.kind) {
      case ModuleRefKind.File: {
        const file = module.value;
        this.keepEveryName(file);
        return;
      }
      case ModuleRefKind.Inner:
      case ModuleRefKind.Facade:
      case ModuleRefKind.Check:
      case ModuleRefKind.Runtime:
      case ModuleRefKind.External:
        return;
    }
  }

  addBinding(this: Pinned<ExportReads>, binding: ImportBinding): void {
    switch (binding.kind) {
      case ImportBindingKind.Variable: {
        const variable = binding.value;
        this.readVariable(variable);
        return;
      }
      case ImportBindingKind.Namespace:
        if (binding.phase === ImportPhase.Defer) {
          this.askForEveryName(binding.module);
          return;
        }
        if (binding.phase === ImportPhase.Evaluation) return;
        unreachable();
      case ImportBindingKind.NamespaceRead:
        this.askForEveryName(binding.module);
        return;
      case ImportBindingKind.Exports:
        this.askForEveryName(binding.module);
        return;
      case ImportBindingKind.Local:
      case ImportBindingKind.Unused:
      case ImportBindingKind.Unbound:
      case ImportBindingKind.Builtin:
      case ImportBindingKind.CapturedBuiltin:
      case ImportBindingKind.BuiltinMember:
      case ImportBindingKind.Synthetic:
        return;
    }
  }

  addExport(this: Pinned<ExportReads>, exporter: FileId, export_: Pinned<ModuleExport>): void {
    const binding = export_.binding;
    switch (binding.kind) {
      case ExportBindingKind.Variable: {
        const variable = binding.value;
        if (variable.file !== exporter) {
          this.readVariable(variable);
          return;
        }
        return;
      }
      case ExportBindingKind.Synthetic:
        return;
      case ExportBindingKind.Namespace:
        this.askForEveryName(binding.module);
        return;
      case ExportBindingKind.Indirect:
        this.askForEveryName(binding.module);
        return;
    }
  }

  addSite(this: Pinned<ExportReads>, site: ImportSiteKind, answer: StoredSiteAnswer): void {
    switch (site.kind) {
      case ImportSiteKindTag.ExportStar:
        if (answer.kind === StoredSiteAnswerKind.Module) {
          const module = answer.value;
          this.askForEveryName(module);
          return;
        }
        return;
      case ImportSiteKindTag.ImportCall:
      case ImportSiteKindTag.MockModule:
      case ImportSiteKindTag.ImportByTestRunner:
      case ImportSiteKindTag.RequireByTestRunner:
        switch (answer.kind) {
          case StoredSiteAnswerKind.Module: {
            const module = answer.value;
            this.askForEveryName(module);
            return;
          }
          case StoredSiteAnswerKind.AllModules:
          case StoredSiteAnswerKind.Candidates:
            this.everyModuleKeepsEveryName = true;
            return;
          case StoredSiteAnswerKind.Failed:
          case StoredSiteAnswerKind.Erased:
            return;
        }
        unreachable();
      case ImportSiteKindTag.JsxRuntime:
      case ImportSiteKindTag.JsxPackage:
      case ImportSiteKindTag.Import:
      case ImportSiteKindTag.ExportFrom:
      case ImportSiteKindTag.ImportEquals:
      case ImportSiteKindTag.Require:
      case ImportSiteKindTag.RequireResolve:
      case ImportSiteKindTag.ImportMetaRequire:
      case ImportSiteKindTag.ImportMetaResolve:
      case ImportSiteKindTag.GetBuiltinModule:
        return;
    }
  }

  addRow(this: Pinned<ExportReads>, row: Pinned<FileRow>): void {
    const all = row.imports.all();
    for (const [, binding] of all) this.addBinding(binding);
    const importBindings = row.members.all();
    for (const [, binding] of importBindings) this.addBinding(binding);
    const moduleRefs = row.namedMembers.all();
    for (const [, member] of moduleRefs) {
      if (member.kind === NamedMemberKind.Binding) {
        const binding = member.value;
        this.addBinding(binding);
      }
    }
    const jsxImports = row.jsx.all();
    for (const [, binding] of jsxImports) {
      this.addBinding(binding);
      if (binding.kind === ImportBindingKind.Namespace) this.askForEveryName(binding.module);
    }
    for (const module of row.namespaceValues.all()) this.askForEveryName(module);
    for (const required of row.requiredNames.all()) this.askForEveryName(required.module);
    const rowAll = row.namesSearchedBehindStars.all();
    for (const [file] of rowAll) this.keepEveryName(file);
    for (const export_ of row.exports.all()) this.addExport(row.file, export_);
    const importSiteKinds = row.sites.all();
    for (const [site, answer] of importSiteKinds) this.addSite(site, answer);
  }
}

function ownVariable(file: FileId, export_: Pinned<ModuleExport>): SymbolId | null {
  "use inline";
  const binding = export_.binding;
  if (binding.kind === ExportBindingKind.Variable) {
    const variable = binding.value;
    if (variable.file === file) return variable.id;
  }
  return null;
}

function answersRequireWithNamespace(interop: Interop): boolean {
  return interop.requireResult !== RequireResult.DefaultExport || interop.loaderReturnsNamespace;
}

export function removeUnreadDataExports(rows: Lasting<Pinned<FileRow>[]>): void {
  const reads = ExportReads.new(rows);
  if (reads.modules.length === 0) return;
  for (const row of rows) {
    reads.addRow(row);
    if (reads.everyModuleKeepsEveryName) return;
  }
  const { modules, isRead } = reads;
  for (const module of modules.all()) {
    if (module.keepsEveryName) continue;
    const row = rows[module.row];
    const file = row.file;
    const isRead2 = subarray(isRead.room, module.marks[0], module.marks[1]);
    const moduleExports = row.exports.all();
    const askedOfEveryNamespace = KNOWN_default;
    const askedOfEveryNamespace2 = KNOWN_then;
    const askedOfEveryNamespace3 = esModule;
    for (const variable of moduleExports) {
      const name = variable.name;
      if (!(name === askedOfEveryNamespace || name === askedOfEveryNamespace2 || name === askedOfEveryNamespace3)) continue;
      const symbolId = ownVariable(file, variable);
      if (symbolId === null) continue;
      isRead2[symbolId] = true;
    }
    const unreadExports = pinned(new Vec<u32>());
    const namesLeftOut = pinned(new Vec<u32>());
    row.exports.retain(export_ => {
      const variable = ownVariable(file, export_);
      if (variable !== null && !isRead2[variable]) {
        unreadExports.push(variable);
        namesLeftOut.push(export_.name);
        return false;
      }
      return true;
    });
    row.namesLeftOut.become(namesLeftOut);
    sortPart(unreadExports.room, 0, unreadExports.length, (x, y) => symbolIdCmp(x, y));
    unreadExports.dedup((x, y) => x === y);
    row.unreadExports.become(unreadExports);
  }
}
