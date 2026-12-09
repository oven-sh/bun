"use on demand";
import { dropLocated, dropStringOrBuffer } from "../../common/members.ts";
import { type Operation, OperationKind } from "./archive.ts";
import type { StringOrBuffer } from "../node/types.ts";

export function dropArchiveOperation(operation: Operation): void {
  if (operation.kind === OperationKind.WriteToBlob) dropLocated(operation.destination);
}

export function dropThreadIsolatedStringOrBuffer(stringOrBuffer: StringOrBuffer): void {
  dropStringOrBuffer(stringOrBuffer);
}
