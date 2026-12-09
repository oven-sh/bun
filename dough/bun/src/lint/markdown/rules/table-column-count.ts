"use on demand";
"use among threads";
import { type Bytes, bytesNear } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { subarray, wrapI64 } from "dough";
import { metaForGfm } from "../../../ahead.ts";
import { Kind } from "../../../format/markdown/ast.ts";
import type { Cx } from "../../context.ts";
import { Document, Loc, type Node, type ThrownOutOfRange } from "../document.ts";
import { type Context, Listener, kindsOf, walk } from "../listen.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow data rows in a GitHub Flavored Markdown table from having more cells than the header row */
export class TableColumnCount implements Value {
  constructor(readonly checkMissingCells: boolean) {}

  static get LISTENERS(): Lasting<Listener[]> {
    return TABLE_COLUMN_COUNT_LISTENERS;
  }

  static get META(): Pinned<Meta> {
    return metaForGfm("table-column-count").recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): TableColumnCount {
    "use inline";
    return new TableColumnCount(objectBoolOr(optionsObject(options, 0), "checkMissingCells", false));
  }

  on(given: usize, node: Node, given2: true, cx: Pinned<Context>): true | ThrownOutOfRange {
    const document = node.document;
    const iterator = pinned(document.mdast.tree.children(node.id));
    const all = pinned(new Vec<Node>());
    for (let next: u32 | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) all.push(document.node(next));
    let rows = all.all();
    const left = rows;
    if (left.length > 0) rows = subarray(left, 1);
    if (left.length === 0) return true;
    const header = left[0];
    const children = pinned(header.document.mdast.tree.children(header.id));
    let count = 0;
    while (children.iteratorNext() !== null) count++;
    for (const row of rows) {
      const iterator = pinned(row.document.mdast.tree.children(row.id));
      let count2 = 0;
      while (iterator.iteratorNext() !== null) count2++;
      const last = row.lastChild();
      if (last === null) continue;
      let locs: [Loc, Loc];
      let message: Message;
      if (count2 > count) {
        const iterator = row.document.mdast.tree.children(row.id);
        const document = row.document;
        const children = pinned(document.mdast.tree.children(row.id));
        let found: Node | null = null;
        let count3 = 0;
        for (let next: u32 | null = children.iteratorNext(); next !== null; next = children.iteratorNext()) {
          const node = document.node(next);
          if (!(count3++ >= count)) continue;
          found = node;
          break;
        }
        const firstExtra = found ?? last;
        locs = [firstExtra.start(), last.end()];
        message = EXTRA_CELLS;
      } else if (this.checkMissingCells && count2 < count) {
        const start: Loc = new Loc(last.end().line, wrapI64(last.end().column - 1n));
        locs = [start, row.end()];
        message = MISSING_CELLS;
      } else {
        continue;
      }
      const actual = String(count2);
      const expected = String(count);
      const data: [[string, Bytes], [string, Bytes]] = [
        ["actualCells", bytesNear(actual)],
        ["expectedCells", bytesNear(expected)],
      ];
      cx.report(locs, message, [data[0], data[1]]);
    }
    return true;
  }

  start(file: File): Pinned<Document> | null {
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<TableColumnCount, Pinned<Document>>>): void {
    walk(this, cx, TableColumnCount);
  }
}

const EXTRA_CELLS: Message = Message.new(
  "extraCells",
  "Table column count mismatch (Expected: {{expectedCells}}, Actual: {{actualCells}}), extra data starting here will be ignored.",
);

const MISSING_CELLS: Message = Message.new(
  "missingCells",
  "Table column count mismatch (Expected: {{expectedCells}}, Actual: {{actualCells}}), row might be missing data.",
);

const TABLE_COLUMN_COUNT_LISTENERS: Lasting<Listener[]> = [Listener.new("table", kindsOf([Kind.Table]))];
