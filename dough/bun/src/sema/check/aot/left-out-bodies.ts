"use on demand";
"use among threads";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { Vec, partitionPoint, pinned, searchBy } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { FnOwnerKind } from "../../bind/index.ts";
import { FunctionRef, functionRefCmp } from "./answers.ts";
import type { Checker } from "../flow.ts";
import { checkerBound, checkerHir } from "../index.ts";
import { endOfNode } from "../spans.ts";
import { type FnId, FnKind, typeParamIdFrom } from "../../hir.ts";
import { fnIdToNode } from "../../node.ts";
import { type FileId, fileIdCmp } from "../../program.ts";
import { sharedSortUnstable3 } from "../../util.ts";

export class LeftOutBodies implements Value {
  constructor(
    readonly functions: Lasting<FunctionRef[]>,
    readonly files: Lasting<FileId[]>,
  ) {}

  isEmpty(): boolean {
    "use inline";
    return this.functions.length === 0 && this.files.length === 0;
  }

  containsFile(file: FileId): boolean {
    "use inline";
    return !(searchBy(this.files, x => fileIdCmp(x, file)) instanceof ThrownUsize);
  }

  contains(function_: FunctionRef): boolean {
    return !(searchBy(this.functions, x => functionRefCmp(x, function_)) instanceof ThrownUsize);
  }

  ofFile(file: FileId): Lasting<FunctionRef[]> {
    const first = partitionPoint(this.functions, 0, this.functions.length, function_ => fileIdCmp(function_.file, file) < 0);
    const count = partitionPoint(this.functions, first, this.functions.length, function_ => function_.file === file);
    return subarray(this.functions, first, first + count);
  }
}

export class LeftOutOfCheck implements Value {
  constructor(
    public bodies: LeftOutBodies | null,
    readonly ranges: Inline<Pinned<Vec<[u32, u32]>>>,
    public filesOfLoader: Lasting<FileId[]>,
  ) {}

  static default(): LeftOutOfCheck {
    return new LeftOutOfCheck(null, new Vec<[u32, u32]>(), []);
  }
}

export function setLeftOutBodies(self: Checker, bodies: LeftOutBodies | null): void {
  "use inline";
  self.leftOut.bodies = bodies !== null && !bodies.isEmpty() ? bodies : null;
}

export function setFilesLeftToLoader(self: Checker, files: Lasting<FileId[]>): void {
  self.leftOut.filesOfLoader = files;
}

/** Leaves out what `other` does. */
export function copyLeftOutFrom(self: Checker, other: Checker): void {
  "use inline";
  self.leftOut.bodies = other.leftOut.bodies;
  self.leftOut.filesOfLoader = other.leftOut.filesOfLoader;
}

export function isLeftToLoader(self: Checker, file: FileId): boolean {
  "use inline";
  return !(searchBy(self.leftOut.filesOfLoader, x => fileIdCmp(x, file)) instanceof ThrownUsize);
}

export function isLeftOut(self: Checker, file: FileId, function_: FnId): boolean {
  "use inline";
  const bodies = self.leftOut.bodies;
  return (
    bodies !== null && bodies.contains(new FunctionRef(file, function_)) && !mayHaveParametersEvaluatedWithClass(self, file, function_)
  );
}

function mayHaveParametersEvaluatedWithClass(self: Checker, file: FileId, function_: FnId): boolean {
  const list = checkerHir(self, file).decorators;
  return (list !== null ? list.all() : []).length !== 0 && checkerBound(self, file).fns[function_].owner.kind === FnOwnerKind.Member;
}

function leftOutRange(self: Checker, file: FileId, function_: FnId): [u32, u32] {
  const hir = checkerHir(self, file);
  const written = hir.fns[function_];
  const fromStart = written.typeParams.start;
  const end = (written.typeParams.start + written.typeParams.len) >>> 0;
  const kind = written.kind;
  let start: u32;
  if (kind === FnKind.Arrow) {
    start = written.start;
  } else if (fromStart < end) {
    const first = typeParamIdFrom(fromStart);
    start = hir.typeParams[first].start;
  } else {
    start = written.anchor;
  }
  return [start, endOfNode(self, file, hir.node<FnId>(function_, fnIdToNode))];
}

function pushLeftOutFunctionsOf(self: Checker, file: FileId, ranges: Pinned<Vec<[u32, u32]>>): void {
  const bodies = self.leftOut.bodies;
  const functions: Lasting<FunctionRef[]> = bodies !== null ? bodies.ofFile(file) : [];
  for (const function2 of functions) {
    if (mayHaveParametersEvaluatedWithClass(self, file, function2.function_)) continue;
    ranges.push(leftOutRange(self, file, function2.function_));
  }
}

export function findLeftOutRanges(self: Checker, file: FileId): void {
  const ranges = pinned(self.leftOut.ranges.taken());
  ranges.length = 0;
  pushLeftOutFunctionsOf(self, file, ranges);
  sharedSortUnstable3<u32, u32>(ranges.all());
  let endOfOutermost: u32 = 0;
  ranges.retain(([, end]) => {
    const isOutermost = end > endOfOutermost;
    endOfOutermost = Math.max(endOfOutermost, end);
    return isOutermost;
  });
  self.leftOut.ranges.become(ranges);
}

export function hasLeftOutFunctions(self: Checker): boolean {
  return self.leftOut.ranges.length !== 0;
}

export function isInLeftOutFunction(self: Checker, position: u32): boolean {
  const ranges = self.leftOut.ranges;
  const after = partitionPoint(ranges.room, 0, ranges.length, ([start]) => {
    return start <= position;
  });
  return after !== 0 && position < ranges.room[after - 1][1];
}

export function pushLeftOutFunctions(self: Checker, ranges: Pinned<Vec<[u32, u32]>>): void {
  ranges.add(self.leftOut.ranges.all());
}
