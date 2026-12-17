// How a step that reads the sources hands what it found to the step that makes the table. The same value is always the
// same text, so that the table is only made again when something else was found.
import type { SourcedDeclaration } from "./declarations.ts";

/** JSON has these as they are. Anything else is an array: a row's index, or what JSON has no spelling for. */
type Cell = string | number | boolean | null | [row: number] | ["undefined"] | ["number" | "bigint", string];
type Row = ["array" | "set", Cell[]] | ["map", [Cell, Cell][]] | ["object", Record<string, Cell>];

/** An object that is reached twice is one object again in `deserialize()`: the engine's generator tells them by identity. */
export function serialize(value: object): string {
  const rows: Row[] = [];
  const indices = new Map<object, number>();
  const cellOf = (value: unknown): Cell => {
    switch (typeof value) {
      case "string":
      case "boolean":
        return value;
      case "number":
        if (Object.is(value, -0)) return ["number", "-0"];
        return Number.isFinite(value) ? value : ["number", String(value)];
      case "bigint":
        return ["bigint", String(value)];
      case "undefined":
        return ["undefined"];
      case "object": {
        if (value === null) return null;
        let index = indices.get(value);
        if (index === undefined) {
          const row = rowOf(value);
          indices.set(value, (index = rows.length));
          rows.push(row);
        }
        return [index];
      }
      default:
        throw new TypeError(`a ${typeof value} cannot be handed over`);
    }
  };
  const rowOf = (value: object): Row => {
    const prototype = Object.getPrototypeOf(value);
    if (prototype === Array.prototype) return ["array", Array.from(value as unknown[], cellOf)];
    if (prototype === Set.prototype) return ["set", Array.from(value as Set<unknown>, cellOf)];
    if (prototype === Map.prototype) {
      return ["map", Array.from(value as Map<unknown, unknown>, ([key, item]) => [cellOf(key), cellOf(item)])];
    }
    if (prototype !== Object.prototype || Object.getOwnPropertySymbols(value).length > 0) {
      throw new TypeError(`a ${prototype?.constructor?.name ?? "bare object"} like this one cannot be handed over`);
    }
    return ["object", Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cellOf(item)]))];
  };
  cellOf(value);
  return `[\n${rows.map(row => JSON.stringify(row)).join(",\n")}\n]`;
}

export function deserialize(text: string): unknown {
  const objects: object[] = [];
  const valueOf = (cell: Cell): unknown => {
    if (!Array.isArray(cell)) return cell;
    if (cell[0] === "undefined") return undefined;
    if (cell[0] === "number") return Number(cell[1]);
    if (cell[0] === "bigint") return BigInt(cell[1]);
    return objects[cell[0]];
  };
  // A row comes after the rows that it names.
  for (const row of JSON.parse(text) as Row[]) {
    if (row[0] === "object") {
      objects.push(Object.fromEntries(Object.entries(row[1]).map(([key, cell]) => [key, valueOf(cell)])));
    } else if (row[0] === "map") objects.push(new Map(row[1].map(([key, cell]) => [valueOf(key), valueOf(cell)])));
    else if (row[0] === "set") objects.push(new Set(row[1].map(valueOf)));
    else objects.push(row[1].map(valueOf));
  }
  return objects.at(-1);
}

/** The table goes by the order of the lines of a file, which stays when code moves up or down. */
export function withLinesCounted(declarations: readonly SourcedDeclaration[]): SourcedDeclaration[] {
  const counts = new Map<string, Map<number, number>>();
  for (const [file, ofFile] of Map.groupBy(declarations, ({ source }) => source.file)) {
    const lines = [...new Set(ofFile.flatMap(({ source }) => source.line ?? []))].sort((a, b) => a - b);
    counts.set(file, new Map(lines.map((line, index) => [line, index + 1])));
  }
  return declarations.map(found => {
    const { file, line } = found.source;
    return line === null ? found : { ...found, source: { ...found.source, line: counts.get(file)!.get(line)! } };
  });
}
