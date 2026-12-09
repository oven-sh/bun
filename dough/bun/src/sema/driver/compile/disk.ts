"use on demand";
"use among threads";
import { type DataModule, DataModuleKind, DataValueKind } from "../../hir-from-data.ts";

export const MODULE_WITHOUT_DATA: DataModule = { kind: DataModuleKind.Value, default_: { kind: DataValueKind.Null }, exportsKeys: false };
