"use on demand";
import { Buf } from "../../rust/buf.ts";
import { cut } from "../../rust/bytes.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, letters } from "dough";
import { indexOf } from "../bun-core/string/immutable.ts";
import { isBlank } from "./helpers.ts";
import type { Parser } from "./inlines.ts";
import { parserIsTableUnderline } from "./line-analysis.ts";
import { ThrownParserParserError } from "./parser.ts";
import { BLOCK_FENCED_CODE, BlockType, TABLE_MAXCOLCOUNT, TextType, type VerbatimLine } from "./types.ts";

export function parserEnterBlock(self: Pinned<Parser>, blockType: BlockType, data: u32, flags: u32): true | ThrownParserParserError {
  if (self.imageNestingLevel > 0) return true;
  return self.renderer.enterBlock(blockType, data, flags);
}

export function parserLeaveBlock(self: Pinned<Parser>, blockType: BlockType, data: u32): true | ThrownParserParserError {
  if (self.imageNestingLevel > 0) return true;
  return self.renderer.leaveBlock(blockType, data);
}

export function parserProcessCodeBlock(
  self: Pinned<Parser>,
  blockLines: Lasting<VerbatimLine[]>,
  data: u32,
  flags: u32,
): true | ThrownParserParserError {
  let count: usize = blockLines.length;
  // Trim trailing blank lines from indented code blocks (not fenced)
  if ((flags & BLOCK_FENCED_CODE) === 0) {
    while (count > 0 && blockLines[count - 1].beg >= blockLines[count - 1].end) count--;
  }
  for (let i = 0; i < count; i++) {
    const vline = blockLines[i];
    // Output indented content
    const end = vline.indent;
    for (let i2 = 0; i2 < end; i2++) {
      const result = self.emitText(TextType.Normal, letters(" "));
      if (result instanceof ThrownParserParserError) return result;
    }
    const content = cut(self.text, vline.beg, vline.end);
    const result = self.emitText(TextType.Normal, content);
    if (result instanceof ThrownParserParserError) return result;
    const emitText = self.emitText(TextType.Normal, letters("\n"));
    if (emitText instanceof ThrownParserParserError) return emitText;
  }
  return true;
}

export function parserProcessHtmlBlock(self: Pinned<Parser>, blockLines: Lasting<VerbatimLine[]>): true | ThrownParserParserError {
  for (let i = 0; i < blockLines.length; i++) {
    const vline = blockLines[i];
    if (i > 0) {
      const result = self.emitText(TextType.Html, letters("\n"));
      if (result instanceof ThrownParserParserError) return result;
    }
    const end = vline.indent;
    for (let i2 = 0; i2 < end; i2++) {
      const result = self.emitText(TextType.Html, letters(" "));
      if (result instanceof ThrownParserParserError) return result;
    }
    const result = self.emitText(TextType.Html, cut(self.text, vline.beg, vline.end));
    if (result instanceof ThrownParserParserError) return result;
  }
  return self.emitText(TextType.Html, letters("\n"));
}

export function parserProcessTableBlock(
  self: Pinned<Parser>,
  blockLines: Lasting<VerbatimLine[]>,
  colCount: u32,
): true | ThrownParserParserError {
  if (blockLines.length < 2) return true;
  // The alignments are those of the table that was analyzed last.
  parserIsTableUnderline(self, blockLines[1].beg);
  // First line is header, second is underline, rest are body
  const result = parserEnterBlock(self, BlockType.Thead, 0, 0);
  if (result instanceof ThrownParserParserError) return result;
  parserTellSource(self, blockLines[0].beg, blockLines[0].end);
  const block = parserEnterBlock(self, BlockType.Tr, 0, 0);
  if (block instanceof ThrownParserParserError) return block;
  const tableRow = parserProcessTableRow(self, blockLines[0], true, colCount);
  if (tableRow instanceof ThrownParserParserError) return tableRow;
  const leaveBlock2 = parserLeaveBlock(self, BlockType.Tr, 0);
  if (leaveBlock2 instanceof ThrownParserParserError) return leaveBlock2;
  const leaveBlock3 = parserLeaveBlock(self, BlockType.Thead, 0);
  if (leaveBlock3 instanceof ThrownParserParserError) return leaveBlock3;
  if (blockLines.length > 2) {
    const block = parserEnterBlock(self, BlockType.Tbody, 0, 0);
    if (block instanceof ThrownParserParserError) return block;
    for (let i = 2; i < blockLines.length; i++) {
      const vline = blockLines[i];
      parserTellSource(self, vline.beg, vline.end);
      const block = parserEnterBlock(self, BlockType.Tr, 0, 0);
      if (block instanceof ThrownParserParserError) return block;
      const tableRow = parserProcessTableRow(self, vline, false, colCount);
      if (tableRow instanceof ThrownParserParserError) return tableRow;
      const leaveBlock2 = parserLeaveBlock(self, BlockType.Tr, 0);
      if (leaveBlock2 instanceof ThrownParserParserError) return leaveBlock2;
    }
    const leaveBlock2 = parserLeaveBlock(self, BlockType.Tbody, 0);
    if (leaveBlock2 instanceof ThrownParserParserError) return leaveBlock2;
  }
  return true;
}

function parserTellSource(self: Pinned<Parser>, beg: u32, end: u32): void {
  "use inline";
  if (self.track) self.renderer.ptr.inlineSource(beg, end);
}

function parserProcessTableRow(
  self: Pinned<Parser>,
  vline: VerbatimLine,
  isHeader: boolean,
  colCount: u32,
): true | ThrownParserParserError {
  const rowText = cut(self.text, vline.beg, vline.end);
  let count = 0;
  for (let i = rowText.length - 1; i >= 0; i--) {
    if (!isBlank(rowText[i])) break;
    count++;
  }
  const rowText2 = cut(rowText, 0, rowText.length - count);
  // Who wants to know what is written gets the cells that are written.
  const colCount2 = self.track ? 0xffffffff : colCount;
  let start: usize = 0;
  let cellIndex: u32 = 0;
  // Skip leading pipe
  if (start < rowText2.length && rowText2[start] === ch("|")) start++;
  while (start < rowText2.length && cellIndex < colCount2) {
    // Find cell end, skipping escaped chars and code spans
    let end: usize = start;
    while (end < rowText2.length && rowText2[end] !== ch("|")) {
      if (rowText2[end] === ch("\\") && end + 1 < rowText2.length) end += 2;
      else end++;
    }
    // Skip trailing pipe cell
    if (end === rowText2.length && start === end) break;
    // Trim cell content
    let cellBeg: usize = start;
    let cellEnd: usize = end;
    while (cellBeg < cellEnd && isBlank(rowText2[cellBeg])) cellBeg++;
    while (cellEnd > cellBeg && isBlank(rowText2[cellEnd - 1])) cellEnd--;
    const cellType = isHeader ? BlockType.Th : BlockType.Td;
    const alignData = cellIndex < TABLE_MAXCOLCOUNT ? self.tableAlignments[cellIndex] : 0;
    parserTellSource(self, (vline.beg + (start >>> 0)) >>> 0, (vline.beg + (end >>> 0)) >>> 0);
    const result = parserEnterBlock(self, cellType, alignData, 0);
    if (result instanceof ThrownParserParserError) return result;
    if (cellBeg < cellEnd) {
      const cellContent = cut(rowText2, cellBeg, cellEnd);
      if (self.track) {
        self.inlineLines.length = 0;
        self.inlineLine = 0;
        self.inlineLines.push([0, (vline.beg + (cellBeg >>> 0)) >>> 0]);
      }
      // GFM: \| in table cells should be consumed at the table level,
      // replacing \| with | before inline processing. This matters for
      // code spans where backslash escapes don't apply.
      if (!self.track && indexOf(cellContent, letters("\\|")) !== null) {
        const buf = pinned(new Buf());
        buf.reserve(cellContent.length);
        let ci: usize = 0;
        while (ci < cellContent.length) {
          if (cellContent[ci] === ch("\\") && ci + 1 < cellContent.length && cellContent[ci + 1] === ch("|")) {
            buf.push(ch("|"));
            ci += 2;
          } else {
            buf.push(cellContent[ci]);
            ci++;
          }
        }
        const unescaped = buf.bytes();
        const processInlineContent = self.processInlineContent(unescaped);
        if (processInlineContent instanceof ThrownParserParserError) return processInlineContent;
      } else {
        const processInlineContent = self.processInlineContent(cellContent);
        if (processInlineContent instanceof ThrownParserParserError) return processInlineContent;
      }
    }
    const block = parserLeaveBlock(self, cellType, 0);
    if (block instanceof ThrownParserParserError) return block;
    cellIndex = (cellIndex + 1) >>> 0;
    if (end < rowText2.length) {
      // skip |
      start = end + 1;
    } else {
      break;
    }
  }
  // Pad short rows with empty cells
  const cellType = isHeader ? BlockType.Th : BlockType.Td;
  while (!self.track && cellIndex < colCount2) {
    const alignData = cellIndex < TABLE_MAXCOLCOUNT ? self.tableAlignments[cellIndex] : 0;
    const result = parserEnterBlock(self, cellType, alignData, 0);
    if (result instanceof ThrownParserParserError) return result;
    const block = parserLeaveBlock(self, cellType, 0);
    if (block instanceof ThrownParserParserError) return block;
    cellIndex = (cellIndex + 1) >>> 0;
  }
  return true;
}
