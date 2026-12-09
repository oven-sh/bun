"use on demand";
import { type Bytes, cut, kept } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { at2, with2 } from "../../rust/lists.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, int, letters, subarray, u64 } from "dough";
import { indexOfAny, indexOfCharUsize } from "../bun-core/string/immutable.ts";
import { arrayBitSetHas } from "../collections/bit-set.ts";
import { isListItemMark } from "./autolinks.ts";
import {
  parserContainerEnd,
  parserContainersUpToQuote,
  parserEnterChildContainers,
  parserIsContainerCompatible,
  parserLeaveChildContainers,
  parserProcessAllBlocks,
  parserPushContainer,
  parserPushContainerBlock,
  parserSetContainerEnds,
} from "./containers.ts";
import { isBlank, isNewline, lineIndentation } from "./helpers.ts";
import type { Parser } from "./inlines.ts";
import {
  parserCountTableRowColumns,
  parserEndsDirective,
  parserIsAtxHeaderLine,
  parserIsClosingCodeFence,
  parserIsContainerMark,
  parserIsHrLine,
  parserIsHtmlBlockEndCondition,
  parserIsHtmlBlockStartCondition,
  parserIsOpeningCodeFence,
  parserIsSetextUnderline,
  parserIsTableUnderline,
  parserStartsContainerInParagraph,
} from "./line-analysis.ts";
import { BlockHeader, ThrownParserParserError, parserAppendBlockHeader, parserCh, parserCurrentBlockLines } from "./parser.ts";
import { RefDef, parserBuildRefDefHashtable, parserNormalizeLabel, parserParseRefDef } from "./ref-defs.ts";
import { parserEnterBlock, parserLeaveBlock } from "./render-blocks.ts";
import {
  BLOCK_CLOSED,
  BLOCK_CONTAINER_CLOSER,
  BLOCK_CONTAINER_OPENER,
  BLOCK_EXTENSION,
  BLOCK_FENCED_CODE,
  BLOCK_HTML_UNTIL_TEXT,
  BLOCK_REF_DEF_ONLY,
  BLOCK_SETEXT_HEADER,
  BlockType,
  Container,
  Definition,
  LeafStart,
  Line,
  LineType,
  VerbatimLine,
} from "./types.ts";

const START_NEW_BLOCK_TABLE: Inline<Lasting<BlockType[]>, 10> = [9, 5, 6, 9, 7, 7, 8, 9, 10, 10];

export function parserProcessDoc(self: Pinned<Parser>): true | ThrownParserParserError {
  const dummyBlank = new Line(LineType.Blank, /* beg */ 0, /* end */ 0, /* indent */ 0, /* data */ 0, /* enforceNewBlock */ false);
  let pivotLine = dummyBlank;
  let lineBuf: [Line, Line] = [Line.default(), Line.default()];
  let lineIdx: usize = 0;
  let off: u32 = 0;
  const result = parserEnterBlock(self, BlockType.Doc, 0, 0);
  if (result instanceof ThrownParserParserError) return result;
  while (off < self.size) {
    const ref = new Ref<u32>(off);
    const ref2 = new Ref<Line>(at2(lineBuf, lineIdx));
    const line = parserAnalyzeLine(self, off, ref, pivotLine, ref2);
    off = ref.value;
    lineBuf = with2(lineBuf, lineIdx, ref2.value);
    if (line instanceof ThrownParserParserError) return line;
    // Pass the whole buf + idx so process_line can swap lines.
    const ref3 = new Ref<Line>(pivotLine);
    const ref4 = new Ref<[Line, Line]>(lineBuf);
    const ref5 = new Ref<usize>(lineIdx);
    const processLine2 = parserProcessLine(self, ref3, lineIdx, ref4, ref5);
    pivotLine = ref3.value;
    lineBuf = ref4.value;
    lineIdx = ref5.value;
    if (processLine2 instanceof ThrownParserParserError) return processLine2;
  }
  const currentBlock = parserEndCurrentBlock(self);
  if (currentBlock instanceof ThrownParserParserError) return currentBlock;
  if (self.track) self.renderer.ptr.lineStarts(self.lineStarts.all());
  // Build ref def hashtable
  parserBuildRefDefHashtable(self);
  // Process all blocks
  self.lineBeg = 0xffffffff;
  const childContainers = parserLeaveChildContainers(self, 0);
  if (childContainers instanceof ThrownParserParserError) return childContainers;
  const allBlocks = parserProcessAllBlocks(self);
  if (allBlocks instanceof ThrownParserParserError) return allBlocks;
  return parserLeaveBlock(self, BlockType.Doc, 0);
}

function parserAnalyzeLine(
  self: Pinned<Parser>,
  offStart: u32,
  pEnd: Ref<u32>,
  pivotLine: Line,
  line: Ref<Line>,
): true | ThrownParserParserError {
  let off: u32 = offStart;
  self.lineBeg = offStart;
  if (self.track) self.lineStarts.push(offStart);
  let totalIndent: u32 = 0;
  let nParents: u32 = 0;
  let nBrothers: u32 = 0;
  let nChildren: u32 = 0;
  let container: Pinned<Container> = Container.default();
  const prevLineHasListLooseningEffect = self.lastLineHasListLooseningEffect;
  // The line before is the marker of a list item and nothing else.
  const followsEmptyItem = self.lastHeaderOpensListItem && self.currentBlock === null && !self.lastListItemStartsWithTwoBlankLines;
  const followsTaskMark = self.lastLineIsOnlyATaskMark;
  self.lastLineIsOnlyATaskMark = false;
  // Nothing is on the line but the markers of containers that were open before it.
  let isEmpty: boolean = false;
  line.value = Line.default();
  line.value = line.value.withEnforceNewBlock(false);
  // Eat indentation and match containers
  const indentResult = lineIndentation(self.text, totalIndent, off);
  line.value = line.value.withIndent(indentResult.indent);
  totalIndent = (totalIndent + line.value.indent) >>> 0;
  off = indentResult.off;
  line.value = line.value.withBeg(off);
  // Match existing containers
  // remaining_indent tracks the indent left after subtracting each matched
  // container's contents_indent. This ensures nested containers compare
  // against the correct relative indentation rather than the absolute column.
  let remainingIndent: u32 = totalIndent;
  self.isDirectiveEnd = false;
  while (nParents < self.nContainers) {
    const c = self.containers.room[nParents];
    if (c.ch_ === ch(":")) {
      // Its end comes before anything that is open in it sees the line
      if (remainingIndent < self.codeIndentOffset && parserEndsDirective(self, off, c.start)) {
        self.isDirectiveEnd = true;
        break;
      }
      remainingIndent = (remainingIndent - Math.min(remainingIndent, c.contentsIndent)) >>> 0;
      line.value = line.value.withIndent(remainingIndent);
      nParents = (nParents + 1) >>> 0;
      continue;
    }
    if (c.ch_ === ch(">")) {
      // Blockquote continuation
      if (off < self.size && self.text[off] === ch(">") && line.value.indent < self.codeIndentOffset) {
        off = (off + 1) >>> 0;
        totalIndent = (totalIndent + 1) >>> 0;
        const r = lineIndentation(self.text, totalIndent, off);
        line.value = line.value.withIndent(r.indent);
        totalIndent = (totalIndent + line.value.indent) >>> 0;
        off = r.off;
        // The optional 1st space after '>' is part of the blockquote mark
        if (line.value.indent > 0) line.value = line.value.withIndent((line.value.indent - 1) >>> 0);
        // Use local indent (after optional-space adjustment) for subsequent
        // list container matching, matching md4c's use of line->indent.
        remainingIndent = line.value.indent;
        line.value = line.value.withBeg(off);
        nParents = (nParents + 1) >>> 0;
        continue;
      }
      break;
    }
    // List continuation - check indentation against remaining indent
    if (remainingIndent >= c.contentsIndent) {
      remainingIndent = (remainingIndent - c.contentsIndent) >>> 0;
      line.value = line.value.withIndent(remainingIndent);
      nParents = (nParents + 1) >>> 0;
      continue;
    }
    break;
  }
  self.lastLineHasListLooseningEffect = false;
  // Blank line lazy-matches list containers BEFORE the main detection loop
  // (md4c does this outside while(TRUE) to ensure n_parents is correct for
  // fenced code and HTML block container-boundary checks)
  if (off >= self.size || isNewline(self.text[off])) {
    if ((nBrothers + nChildren) >>> 0 === 0) {
      while (nParents < self.nContainers && self.containers.room[nParents].ch_ !== ch(">")) {
        nParents = (nParents + 1) >>> 0;
        line.value = line.value.withIndent(0);
      }
    }
  }
  // Track effective pivot type — brother/child containers reset this to .blank
  let effectivePivotType = pivotLine.type;
  const interruptsForMicromark =
    self.flags.micromarkToTheLetter &&
    nParents === self.nContainers &&
    (pivotLine.type === LineType.Text || pivotLine.type === LineType.Indentedcode);
  // Determine line type
  for (;;) {
    if (self.isDirectiveEnd) {
      line.value = line.value.withType(LineType.Blank);
      self.htmlBlockType = 0;
      break;
    }
    // Check for fenced code continuation/closing (BEFORE blank line check, like md4c)
    // If containers don't match, fenced code is implicitly ended.
    // Fall through to other checks.
    if (effectivePivotType === LineType.Fencedcode) {
      line.value = line.value.withBeg(off);
      // Check for closing fence
      if (line.value.indent < self.codeIndentOffset && nParents === self.nContainers) {
        if (parserIsClosingCodeFence(self, off, pivotLine.data)) {
          // ending fence treated as blank
          line.value = line.value.withType(LineType.Blank);
          self.lastLineHasListLooseningEffect = false;
          const block = self.currentBlock;
          if (block !== null) self.currentBlock = self.currentBlock!.withFlags((self.currentBlock!.flags | BLOCK_CLOSED) >>> 0);
          break;
        }
      }
      // Fenced code continuation only if all containers matched (md4c: n_parents == n_containers)
      if (nParents === self.nContainers) {
        if (line.value.indent > self.fenceIndent) line.value = line.value.withIndent((line.value.indent - self.fenceIndent) >>> 0);
        else line.value = line.value.withIndent(0);
        line.value = line.value.withType(LineType.Fencedcode);
        break;
      }
    }
    // Check for HTML block continuation (BEFORE blank line check, like md4c)
    if (effectivePivotType === LineType.Html && self.htmlBlockType > 0) {
      if (nParents < self.nContainers) {
        // HTML block is implicitly ended when enclosing container closes
        self.htmlBlockType = 0;
      } else {
        if (
          parserIsHtmlBlockEndCondition(self, off, self.htmlBlockType) &&
          !(line.value.indent > 0 && self.htmlBlockType >= 6 && self.flags.mdx)
        ) {
          // Save type before clearing (md4c uses a local variable)
          const endedType = self.htmlBlockType;
          self.htmlBlockType = 0;
          // Types 6 and 7 end conditions also serve as blank lines
          if (endedType === 6 || endedType === 7) {
            line.value = line.value.withType(LineType.Blank);
            line.value = line.value.withIndent(0);
            isEmpty = true;
            break;
          }
          const block = self.currentBlock;
          if (block !== null) self.currentBlock = self.currentBlock!.withFlags((self.currentBlock!.flags | BLOCK_CLOSED) >>> 0);
        }
        line.value = line.value.withType(LineType.Html);
        // Lazy continuation
        nParents = self.nContainers;
        break;
      }
    }
    // Check for blank line
    if (off >= self.size || isNewline(self.text[off])) {
      isEmpty = (nBrothers + nChildren) >>> 0 === 0;
      // Indented code continuation through blank lines
      if (effectivePivotType === LineType.Indentedcode && nParents === self.nContainers) {
        line.value = line.value.withType(LineType.Indentedcode);
        if (line.value.indent > self.codeIndentOffset) {
          line.value = line.value.withIndent((line.value.indent - self.codeIndentOffset) >>> 0);
        } else {
          line.value = line.value.withIndent(0);
        }
        self.lastLineHasListLooseningEffect = false;
      } else {
        line.value = line.value.withType(LineType.Blank);
        self.lastLineHasListLooseningEffect =
          nParents > 0 && (nBrothers + nChildren) >>> 0 === 0 && self.containers.room[(nParents - 1) >>> 0].ch_ !== ch(">");
        // HTML block types 6 and 7 end on a blank line
        if (self.htmlBlockType >= 6) self.htmlBlockType = 0;
        // md4c issue #6: Track empty list items that start with 2+ blank lines.
        // A list item can begin with at most one blank line.
        if (
          nParents > 0 &&
          self.containers.room[(nParents - 1) >>> 0].ch_ !== ch(">") &&
          !self.containers.room[(nParents - 1) >>> 0].isTask &&
          (nBrothers + nChildren) >>> 0 === 0 &&
          self.currentBlock === null &&
          self.lastHeaderOpensListItem
        )
          self.lastListItemStartsWithTwoBlankLines = true;
      }
      break;
    }
    // Non-blank line: check if we need to force-close an empty list item
    // (second half of md4c issue #6 hack)
    if (self.lastListItemStartsWithTwoBlankLines) {
      if (
        nParents > 0 &&
        nParents === self.nContainers &&
        self.containers.room[(nParents - 1) >>> 0].ch_ !== ch(">") &&
        (nBrothers + nChildren) >>> 0 === 0 &&
        self.currentBlock === null &&
        self.lastHeaderOpensListItem
      ) {
        // The line leaves the list item, so it gets back the indentation that the item consumed.
        nParents = (nParents - 1) >>> 0;
        line.value = line.value.withIndent((remainingIndent + self.containers.room[nParents].contentsIndent) >>> 0);
      }
      self.lastListItemStartsWithTwoBlankLines = false;
    }
    self.lastLineHasListLooseningEffect = false;
    // Indented code continuation
    if (effectivePivotType === LineType.Indentedcode) {
      if (line.value.indent >= self.codeIndentOffset) {
        line.value = line.value.withType(LineType.Indentedcode);
        line.value = line.value.withIndent((line.value.indent - self.codeIndentOffset) >>> 0);
        line.value = line.value.withData(0);
        break;
      }
    }
    // Check for Setext underline
    if (
      line.value.indent < self.codeIndentOffset &&
      effectivePivotType === LineType.Text &&
      off < self.size &&
      (self.text[off] === ch("=") || self.text[off] === ch("-")) &&
      nParents === self.nContainers
    ) {
      const setextResult = parserIsSetextUnderline(self, off);
      if (setextResult.isSetext && !parserCurrentBlockIsOnlyRefDefs(self)) {
        line.value = line.value.withType(LineType.Setextunderline);
        line.value = line.value.withData(setextResult.level);
        break;
      }
    }
    // Check for thematic break
    if (
      line.value.indent < self.codeIndentOffset &&
      off < self.size &&
      (self.text[off] === ch("-") || self.text[off] === ch("_") || self.text[off] === ch("*"))
    ) {
      if (parserIsHrLine(self, off)) {
        line.value = line.value.withType(LineType.Hr);
        break;
      }
    }
    // Check for brother container (another list item in same list)
    if (nParents < self.nContainers && (nBrothers + nChildren) >>> 0 === 0) {
      const contResult = pinned(parserIsContainerMark(self, line.value.indent, off));
      if (contResult.isContainer) {
        if (parserIsContainerCompatible(self, self.containers.room[nParents], contResult.container)) {
          effectivePivotType = LineType.Blank;
          container = contResult.container.copy();
          container.markBeg = off;
          container.markEnd = contResult.off;
          off = contResult.off;
          totalIndent = (totalIndent + ((container.contentsIndent - container.markIndent) >>> 0)) >>> 0;
          const r = lineIndentation(self.text, totalIndent, off);
          line.value = line.value.withIndent(r.indent);
          totalIndent = (totalIndent + line.value.indent) >>> 0;
          off = r.off;
          line.value = line.value.withBeg(off);
          // Adjust whitespace belonging to mark
          if (off >= self.size || isNewline(self.text[off])) {
            container.contentsIndent = (container.contentsIndent + 1) >>> 0;
          } else if (line.value.indent <= self.codeIndentOffset) {
            container.contentsIndent = (container.contentsIndent + line.value.indent) >>> 0;
            line.value = line.value.withIndent(0);
          } else {
            container.contentsIndent = (container.contentsIndent + 1) >>> 0;
            line.value = line.value.withIndent((line.value.indent - 1) >>> 0);
          }
          self.containers.room[nParents].markIndent = container.markIndent;
          self.containers.room[nParents].contentsIndent = container.contentsIndent;
          self.containers.room[nParents].markBeg = container.markBeg;
          self.containers.room[nParents].markEnd = container.markEnd;
          // HTML block ends when a new sibling container starts
          self.htmlBlockType = 0;
          nBrothers = (nBrothers + 1) >>> 0;
          continue;
        }
      }
    }
    // Check for indented code
    if (line.value.indent >= self.codeIndentOffset && effectivePivotType !== LineType.Text) {
      line.value = line.value.withType(LineType.Indentedcode);
      line.value = line.value.withIndent((line.value.indent - self.codeIndentOffset) >>> 0);
      line.value = line.value.withData(0);
      break;
    }
    // Check for new container block
    if (line.value.indent < self.codeIndentOffset) {
      const contResult = pinned(parserIsContainerMark(self, line.value.indent, off));
      if (contResult.isContainer) {
        container = contResult.container.copy();
        container.markBeg = off;
        container.markEnd = contResult.off;
        // List mark can't interrupt paragraph unless it's > or ordered starting at 1
        if ((effectivePivotType === LineType.Text && nParents === self.nContainers) || interruptsForMicromark) {
          const afterMark = lineIndentation(self.text, 0, contResult.off).off;
          if (!(
            (afterMark >= self.size || isNewline(parserCh(self, afterMark))) &&
            container.ch_ !== ch(">") &&
            container.ch_ !== ch("^") &&
            container.ch_ !== ch(":")
          )) {
            if (!((container.ch_ === ch(".") || container.ch_ === ch(")")) && container.start !== 1)) {
              // Blank after list mark can't interrupt paragraph
              // Ordered list with start != 1 can't interrupt paragraph
              off = contResult.off;
              totalIndent = (totalIndent + ((container.contentsIndent - container.markIndent) >>> 0)) >>> 0;
              const r = lineIndentation(self.text, totalIndent, off);
              line.value = line.value.withIndent(r.indent);
              totalIndent = (totalIndent + line.value.indent) >>> 0;
              off = r.off;
              line.value = line.value.withBeg(off);
              line.value = line.value.withData(container.ch_);
              if (off >= self.size || isNewline(self.text[off])) {
                container.contentsIndent = (container.contentsIndent + 1) >>> 0;
              } else if (container.ch_ === ch(">")) {
                // Only the 1st space after '>' is part of the mark
                line.value = line.value.withIndent(Math.max(line.value.indent - 1, 0));
              } else if (line.value.indent <= self.codeIndentOffset) {
                container.contentsIndent = (container.contentsIndent + line.value.indent) >>> 0;
                line.value = line.value.withIndent(0);
              } else {
                container.contentsIndent = (container.contentsIndent + 1) >>> 0;
                line.value = line.value.withIndent((line.value.indent - 1) >>> 0);
              }
              if (container.ch_ === ch("^")) {
                container.contentsIndent = 4;
                line.value = line.value.withIndent(0);
              }
              if (container.ch_ === ch(":")) container.contentsIndent = container.markIndent;
              if ((nBrothers + nChildren) >>> 0 === 0) effectivePivotType = LineType.Blank as LineType;
              if (nChildren === 0) {
                const result = parserEndCurrentBlock(self);
                if (result instanceof ThrownParserParserError) return result;
                const result2 = parserLeaveChildContainers(self, (nParents + nBrothers) >>> 0);
                if (result2 instanceof ThrownParserParserError) return result2;
              }
              nChildren = (nChildren + 1) >>> 0;
              parserPushContainer(self, container);
              continue;
            }
          }
        } else {
          off = contResult.off;
          totalIndent = (totalIndent + ((container.contentsIndent - container.markIndent) >>> 0)) >>> 0;
          const r = lineIndentation(self.text, totalIndent, off);
          line.value = line.value.withIndent(r.indent);
          totalIndent = (totalIndent + line.value.indent) >>> 0;
          off = r.off;
          line.value = line.value.withBeg(off);
          line.value = line.value.withData(container.ch_);
          if (off >= self.size || isNewline(self.text[off])) {
            container.contentsIndent = (container.contentsIndent + 1) >>> 0;
          } else if (container.ch_ === ch(">")) {
            // Only the 1st space after '>' is part of the mark
            line.value = line.value.withIndent(Math.max(line.value.indent - 1, 0));
          } else if (line.value.indent <= self.codeIndentOffset) {
            container.contentsIndent = (container.contentsIndent + line.value.indent) >>> 0;
            line.value = line.value.withIndent(0);
          } else {
            container.contentsIndent = (container.contentsIndent + 1) >>> 0;
            line.value = line.value.withIndent((line.value.indent - 1) >>> 0);
          }
          if (container.ch_ === ch("^")) {
            container.contentsIndent = 4;
            line.value = line.value.withIndent(0);
          }
          if (container.ch_ === ch(":")) container.contentsIndent = container.markIndent;
          if ((nBrothers + nChildren) >>> 0 === 0) effectivePivotType = LineType.Blank as LineType;
          if (nChildren === 0) {
            const result = parserEndCurrentBlock(self);
            if (result instanceof ThrownParserParserError) return result;
            const result2 = parserLeaveChildContainers(self, (nParents + nBrothers) >>> 0);
            if (result2 instanceof ThrownParserParserError) return result2;
          }
          nChildren = (nChildren + 1) >>> 0;
          parserPushContainer(self, container);
          continue;
        }
      }
    }
    // Check for ATX header
    if (line.value.indent < self.codeIndentOffset && off < self.size && self.text[off] === ch("#")) {
      const atxResult = parserIsAtxHeaderLine(self, off);
      if (atxResult.isAtx) {
        line.value = line.value.withType(LineType.Atxheader);
        line.value = line.value.withData(atxResult.level);
        line.value = line.value.withBeg(atxResult.contentBeg);
        // Trim trailing whitespace
        while (
          line.value.end > line.value.beg &&
          (isBlank(self.text[(line.value.end - 1) >>> 0]) || self.text[(line.value.end - 1) >>> 0] === 9)
        ) {
          line.value = line.value.withEnd((line.value.end - 1) >>> 0);
        }
        // Trim optional closing # sequence
        if (line.value.end > line.value.beg && self.text[(line.value.end - 1) >>> 0] === ch("#")) {
          let tmp: u32 = line.value.end;
          while (tmp > line.value.beg && self.text[(tmp - 1) >>> 0] === ch("#")) tmp = (tmp - 1) >>> 0;
          // The closing # must be preceded by space (or be the entire content)
          if (tmp === line.value.beg || isBlank(self.text[(tmp - 1) >>> 0])) {
            line.value = line.value.withEnd(tmp);
            // Trim trailing whitespace again
            while (line.value.end > line.value.beg && isBlank(self.text[(line.value.end - 1) >>> 0])) {
              line.value = line.value.withEnd((line.value.end - 1) >>> 0);
            }
          }
        }
        break;
      }
    }
    // Check for opening code fence
    if (
      line.value.indent < self.codeIndentOffset &&
      off < self.size &&
      (self.text[off] === ch("`") || self.text[off] === ch("~") || (self.text[off] === ch("$") && self.flags.mathBlocks))
    ) {
      const fenceResult = parserIsOpeningCodeFence(self, off);
      if (fenceResult.isFence) {
        line.value = line.value.withType(LineType.Fencedcode);
        line.value = line.value.withData(fenceResult.fenceData);
        line.value = line.value.withEnforceNewBlock(true);
        break;
      }
    }
    // Check for HTML block start
    if (line.value.indent < self.codeIndentOffset && off < self.size && self.text[off] === ch("<") && !self.flags.noHtmlBlocks) {
      self.htmlBlockType = parserIsHtmlBlockStartCondition(self, off);
      // Type 7 can't interrupt paragraph
      if (self.htmlBlockType === 7 && effectivePivotType === LineType.Text) {
        if (nParents < self.nContainers && (nBrothers + nChildren) >>> 0 === 0 && self.flags.micromark) {
          nParents = self.nContainers;
        } else {
          self.htmlBlockType = 0;
        }
      }
      if (
        self.htmlBlockType > 0 &&
        effectivePivotType === LineType.Text &&
        (nBrothers + nChildren) >>> 0 === 0 &&
        self.flags.mdx &&
        parserContainersUpToQuote(self) <= nParents
      )
        nParents = self.nContainers;
      if (self.htmlBlockType > 0) {
        line.value = line.value.withData(self.htmlBlockType <= 5 ? BLOCK_HTML_UNTIL_TEXT : 0);
        if (parserIsHtmlBlockEndCondition(self, off, self.htmlBlockType)) {
          self.htmlBlockType = 0;
          line.value = line.value.withData((line.value.data | BLOCK_CLOSED) >>> 0);
        }
        line.value = line.value.withEnforceNewBlock(true);
        line.value = line.value.withType(LineType.Html);
        break;
      }
    }
    // Check for a leaf block of the consumer's own
    const extensions = self.extensions;
    if (
      extensions !== null &&
      line.value.indent < self.codeIndentOffset &&
      off < self.size &&
      arrayBitSetHas(self.startsExtensionLeaf, self.text[off])
    ) {
      const interruptsParagraph = effectivePivotType === LineType.Text;
      const end: u32 | null = extensions.leaf(
        new LeafStart(
          self.text,
          off,
          line.value.indent,
          /* isInContainer */ interruptsParagraph && (nBrothers + nChildren) >>> 0 === 0
            ? self.nContainers > 0
            : (((nParents + nBrothers) >>> 0) + nChildren) >>> 0 > 0,
          interruptsParagraph,
          (lineBeg: u32): boolean => parserStartsContainerInParagraph(self, lineBeg),
        ),
      );
      if (end !== null) {
        self.htmlBlockType = 0;
        line.value = line.value.withData(BLOCK_EXTENSION | BLOCK_CLOSED);
        line.value = line.value.withEnforceNewBlock(true);
        line.value = line.value.withType(LineType.Html);
        const end2 = Math.min(Math.max(end, off), self.size);
        while (self.track) {
          const len: usize | null = indexOfCharUsize(cut(self.text, off, end2), 10);
          if (len === null) break;
          off = (off + (((len >>> 0) + 1) >>> 0)) >>> 0;
          self.lineStarts.push(off);
        }
        off = end2;
        break;
      }
    }
    // Check for table continuation
    if (effectivePivotType === LineType.Table && nParents === self.nContainers) {
      line.value = line.value.withType(LineType.Table);
      break;
    }
    // Check for table underline
    if (
      self.flags.tables &&
      line.value.indent < self.codeIndentOffset &&
      effectivePivotType === LineType.Text &&
      off < self.size &&
      (self.text[off] === ch("|") || self.text[off] === ch("-") || self.text[off] === ch(":")) &&
      nParents === self.nContainers
    ) {
      const tblResult = parserIsTableUnderline(self, off);
      if (tblResult.isUnderline && self.currentBlock !== null) {
        const blockLines: Lasting<VerbatimLine[]> = parserCurrentBlockLines(self);
        if (blockLines.length >= 1) {
          const headerLine = blockLines[blockLines.length - 1];
          const linesBefore: Lasting<VerbatimLine[]> = subarray(blockLines, 0, blockLines.length - 1);
          // GFM: validate that header row column count matches delimiter row column count.
          const headerCols = parserCountTableRowColumns(self, headerLine.beg, headerLine.end);
          const isHeaderTooFarIn = headerLine.indent >= self.codeIndentOffset && self.flags.micromark;
          const interruptsParagraph = linesBefore.length !== 0 && self.flags.mdx;
          if ((headerCols === tblResult.colCount || self.flags.mdx) && !isHeaderTooFarIn && !interruptsParagraph) {
            line.value = line.value.withData(tblResult.colCount);
            line.value = line.value.withType(LineType.Tableunderline);
            break;
          }
        }
      }
    }
    // Default: normal text line
    line.value = line.value.withType(LineType.Text);
    if (
      (effectivePivotType === LineType.Text || (followsEmptyItem && (followsTaskMark || self.flags.mdx))) &&
      (nBrothers + nChildren) >>> 0 === 0 &&
      (!(self.directives.length > 0) || self.directives.room[self.directives.length - 1] < nParents)
    )
      nParents = self.nContainers;
    // Check for task mark
    if (
      self.flags.tasklists &&
      (nBrothers + nChildren) >>> 0 > 0 &&
      self.nContainers > 0 &&
      isListItemMark(self.containers.room[(self.nContainers - 1) >>> 0].ch_)
    ) {
      let tmp: u32 = off;
      while (tmp < self.size && tmp < (off + 3) >>> 0 && isBlank(self.text[tmp])) {
        tmp = (tmp + 1) >>> 0;
      }
      if (
        (tmp + 2) >>> 0 < self.size &&
        self.text[tmp] === ch("[") &&
        (self.text[(tmp + 1) >>> 0] === ch("x") || self.text[(tmp + 1) >>> 0] === ch("X") || self.text[(tmp + 1) >>> 0] === ch(" ")) &&
        self.text[(tmp + 2) >>> 0] === ch("]") &&
        ((tmp + 3) >>> 0 === self.size || isBlank(self.text[(tmp + 3) >>> 0]) || isNewline(self.text[(tmp + 3) >>> 0]))
      ) {
        const taskContainer = nChildren > 0 ? self.containers.room[(self.nContainers - 1) >>> 0] : container;
        taskContainer.isTask = true;
        taskContainer.taskMarkOff = (tmp + 1) >>> 0;
        off = (tmp + 3) >>> 0;
        while (off < self.size && isBlank(self.text[off])) {
          off = (off + 1) >>> 0;
        }
        line.value = line.value.withBeg(off);
        // Nothing else is on the line
        if (off >= self.size || isNewline(self.text[off])) {
          line.value = line.value.withType(LineType.Blank);
          self.lastLineIsOnlyATaskMark = true;
        }
      }
    }
    break;
  }
  // Scan for end of line
  const rest: Bytes = cut(self.text, off);
  const len: usize | null = self.hasCarriageReturn ? indexOfAny(rest, letters("\r\n")) : indexOfCharUsize(rest, 10);
  off = len !== null ? (off + (len >>> 0)) >>> 0 : self.size;
  line.value = line.value.withEnd(off);
  const rawEnd = off;
  // Trim trailing closing marks for ATX header
  if (line.value.type === LineType.Atxheader) {
    let tmp: u32 = line.value.end;
    while (tmp > line.value.beg && isBlank(self.text[(tmp - 1) >>> 0])) {
      tmp = (tmp - 1) >>> 0;
    }
    while (tmp > line.value.beg && self.text[(tmp - 1) >>> 0] === ch("#")) {
      tmp = (tmp - 1) >>> 0;
    }
    if (tmp === line.value.beg || isBlank(self.text[(tmp - 1) >>> 0]) || self.flags.permissiveAtxHeaders)
      line.value = line.value.withEnd(tmp);
  }
  // Trim trailing spaces (except for code/HTML/text)
  // Text lines keep trailing spaces for hard line break detection
  if (
    line.value.type !== LineType.Indentedcode &&
    line.value.type !== LineType.Fencedcode &&
    line.value.type !== LineType.Html &&
    line.value.type !== LineType.Text
  ) {
    while (line.value.end > line.value.beg && isBlank(self.text[(line.value.end - 1) >>> 0])) {
      line.value = line.value.withEnd((line.value.end - 1) >>> 0);
    }
  }
  // Eat newline
  if (off < self.size && self.text[off] === 13) off = (off + 1) >>> 0;
  if (off < self.size && self.text[off] === 10) off = (off + 1) >>> 0;
  pEnd.value = off;
  // Loose list detection
  if (prevLineHasListLooseningEffect && line.value.type !== LineType.Blank && (nParents + nBrothers) >>> 0 > 0) {
    const ci = (((nParents + nBrothers) >>> 0) - 1) >>> 0;
    if (ci < self.containers.length && self.containers.room[ci].ch_ !== ch(">")) self.containers.room[ci].isLoose = true;
  }
  // Flush current leaf block before any container transitions
  if ((nChildren === 0 && (nParents + nBrothers) >>> 0 < self.nContainers) || nBrothers > 0 || nChildren > 0) {
    const result = parserEndCurrentBlock(self);
    if (result instanceof ThrownParserParserError) return result;
  }
  // Leave containers we're no longer part of
  if (nChildren === 0 && (nParents + nBrothers) >>> 0 < self.nContainers) {
    const result = parserLeaveChildContainers(self, (nParents + nBrothers) >>> 0);
    if (result instanceof ThrownParserParserError) return result;
  }
  self.isDirectiveEnd = false;
  // Enter brother containers
  if (nBrothers > 0) {
    // Close old LI, open new LI
    const result = parserPushContainerBlock(
      self,
      BlockType.Li,
      self.containers.room[nParents].isTask ? self.text[self.containers.room[nParents].taskMarkOff] : 0,
      BLOCK_CONTAINER_CLOSER,
      [self.lineBeg, parserContainerEnd(self, nParents), 0],
    );
    if (result instanceof ThrownParserParserError) return result;
    const result2 = parserPushContainerBlock(
      self,
      BlockType.Li,
      container.isTask ? self.text[container.taskMarkOff] : 0,
      BLOCK_CONTAINER_OPENER,
      [self.containers.room[nParents].markBeg, self.containers.room[nParents].markEnd, self.containers.room[nParents].markIndent],
    );
    if (result2 instanceof ThrownParserParserError) return result2;
    self.containers.room[nParents].isTask = container.isTask;
    self.containers.room[nParents].taskMarkOff = container.taskMarkOff;
  }
  if (nChildren > 0) {
    const result = parserEnterChildContainers(self, nChildren);
    if (result instanceof ThrownParserParserError) return result;
  }
  if (self.track) {
    const count = isEmpty ? parserContainersUpToQuote(self) : self.nContainers;
    parserSetContainerEnds(self, count, rawEnd);
  }
  return true;
}

function parserProcessLine(
  self: Pinned<Parser>,
  pivotLine: Ref<Line>,
  curLineIdx: usize,
  lineBuf: Ref<[Line, Line]>,
  lineIdx: Ref<usize>,
): true | ThrownParserParserError {
  // Index into line_buf via cur_line_idx instead of taking a `&mut Line`
  // parameter, which would alias line_buf.
  // Blank line ends current leaf block.
  // Note: blank lines inside fenced code blocks are typed .fencedcode by analyzeLine,
  // and blank lines inside HTML blocks type 1-5 are typed .html by analyzeLine.
  // Only closing fences and actual block-ending blank lines reach here as .blank.
  if (at2(lineBuf.value, curLineIdx).type === LineType.Blank) {
    const result = parserEndCurrentBlock(self);
    if (result instanceof ThrownParserParserError) return result;
    pivotLine.value = new Line(LineType.Blank, /* beg */ 0, /* end */ 0, /* indent */ 0, /* data */ 0, /* enforceNewBlock */ false);
    return true;
  }
  // Opening code fence: start block but don't include fence line as content
  if (at2(lineBuf.value, curLineIdx).type === LineType.Fencedcode && at2(lineBuf.value, curLineIdx).enforceNewBlock) {
    const result = parserEndCurrentBlock(self);
    if (result instanceof ThrownParserParserError) return result;
    parserStartNewBlock(self, at2(lineBuf.value, curLineIdx));
    self.fenceIndent = at2(lineBuf.value, curLineIdx).indent;
    // Extract info string position and store in block data
    const hdr = self.currentBlock;
    if (hdr !== null) {
      const fenceCount = at2(lineBuf.value, curLineIdx).data >>> 8;
      let infoBeg: u32 = (at2(lineBuf.value, curLineIdx).beg + fenceCount) >>> 0;
      // Skip whitespace before info string
      while (infoBeg < at2(lineBuf.value, curLineIdx).end && isBlank(self.text[infoBeg])) {
        infoBeg = (infoBeg + 1) >>> 0;
      }
      self.currentBlock = self.currentBlock!.withData(infoBeg);
      self.currentBlock = self.currentBlock.withFlags((self.currentBlock.flags | BLOCK_FENCED_CODE) >>> 0);
    }
    pivotLine.value = at2(lineBuf.value, curLineIdx);
    return true;
  }
  if (at2(lineBuf.value, curLineIdx).enforceNewBlock) {
    const result = parserEndCurrentBlock(self);
    if (result instanceof ThrownParserParserError) return result;
  }
  // Single-line blocks
  if (at2(lineBuf.value, curLineIdx).type === LineType.Hr || at2(lineBuf.value, curLineIdx).type === LineType.Atxheader) {
    const result = parserEndCurrentBlock(self);
    if (result instanceof ThrownParserParserError) return result;
    parserStartNewBlock(self, at2(lineBuf.value, curLineIdx));
    parserAddLineToCurrentBlock(self, at2(lineBuf.value, curLineIdx));
    const currentBlock = parserEndCurrentBlock(self);
    if (currentBlock instanceof ThrownParserParserError) return currentBlock;
    pivotLine.value = new Line(LineType.Blank, /* beg */ 0, /* end */ 0, /* indent */ 0, /* data */ 0, /* enforceNewBlock */ false);
    return true;
  }
  // Setext underline changes current block to header
  if (at2(lineBuf.value, curLineIdx).type === LineType.Setextunderline) {
    const blk = self.currentBlock;
    if (blk !== null) {
      self.currentBlock = self.currentBlock!.withBlockType(BlockType.H);
      self.currentBlock = self.currentBlock.withData(at2(lineBuf.value, curLineIdx).data);
      self.currentBlock = self.currentBlock.withFlags((self.currentBlock.flags | BLOCK_SETEXT_HEADER) >>> 0);
    }
    // The underline is not a line of the block: a reference definition
    // at the end of it does not go on with the underline.
    const result = parserEndCurrentBlock(self);
    if (result instanceof ThrownParserParserError) return result;
    pivotLine.value = new Line(LineType.Blank, /* beg */ 0, /* end */ 0, /* indent */ 0, /* data */ 0, /* enforceNewBlock */ false);
    return true;
  }
  // Table underline
  if (at2(lineBuf.value, curLineIdx).type === LineType.Tableunderline) {
    const blk = self.currentBlock;
    if (blk !== null) {
      const from = self.currentBlockFirstLine;
      if (self.blockLines.length - from >= 2) {
        const lastLine = self.blockLines.room[self.blockLines.length - 1];
        // GFM: table interrupts paragraph. Split: lines 0..N-2 stay as paragraph,
        // last line becomes table header.
        // Remove the last line from current paragraph block
        if (self.blockLines.length > 0) self.blockLines.pop();
        // End the paragraph
        const result = parserEndCurrentBlock(self);
        if (result instanceof ThrownParserParserError) return result;
        // Start a new table block with the saved header line
        const headerAsLine = new Line(
          LineType.Table,
          lastLine.beg,
          lastLine.end,
          lastLine.indent,
          at2(lineBuf.value, curLineIdx).data,
          /* enforceNewBlock */ false,
        );
        parserStartNewBlock(self, headerAsLine);
        parserAddLineToCurrentBlock(self, headerAsLine);
      } else {
        // Single line paragraph: convert directly to table
        self.currentBlock = self.currentBlock!.withBlockType(BlockType.Table);
        self.currentBlock = self.currentBlock.withData(at2(lineBuf.value, curLineIdx).data);
      }
    }
    // Change pivot to table
    pivotLine.value = pivotLine.value.withType(LineType.Table);
    parserAddLineToCurrentBlock(self, at2(lineBuf.value, curLineIdx));
    return true;
  }
  // Different line type ends current block
  if (at2(lineBuf.value, curLineIdx).type !== pivotLine.value.type) {
    const result = parserEndCurrentBlock(self);
    if (result instanceof ThrownParserParserError) return result;
  }
  // Start new block if needed
  if (self.currentBlock === null) {
    parserStartNewBlock(self, at2(lineBuf.value, curLineIdx));
    pivotLine.value = at2(lineBuf.value, curLineIdx);
  }
  // Add line to current block
  parserAddLineToCurrentBlock(self, at2(lineBuf.value, curLineIdx));
  // Ensure we alternate line buffers to avoid aliasing
  lineIdx.value = int(u64(lineIdx.value) ^ 1n);
  return true;
}

function parserStartNewBlock(self: Pinned<Parser>, line: Line): void {
  const blockType = START_NEW_BLOCK_TABLE[line.type];
  // Of a line of HTML, `data` are flags.
  let flags: u32;
  let data: u32;
  if (blockType === BlockType.Html) {
    flags = line.data;
    data = 0;
  } else {
    flags = 0;
    data = line.data;
  }
  self.currentBlock = new BlockHeader(blockType, flags, data, /* nLines */ 0);
  self.currentBlockFirstLine = self.blockLines.length;
}

function parserAddLineToCurrentBlock(self: Pinned<Parser>, line: Line): void {
  if (self.currentBlock !== null) {
    self.blockLines.push(new VerbatimLine(line.beg, line.end, line.indent));
  }
}

function parserEndCurrentBlock(self: Pinned<Parser>): true | ThrownParserParserError {
  const old = self.currentBlock;
  self.currentBlock = null as BlockHeader | null;
  if (old === null) return true;
  let hdr = old;
  const isSetext = hdr.blockType === BlockType.H && (hdr.flags & BLOCK_SETEXT_HEADER) !== 0;
  if (isSetext) {
    const all = parserCurrentBlockLines(self);
    if (all.length > 0) {
      const first = all[0];
      if (parserCh(self, first.beg) === ch("[")) parserConsumeRefDefsFromCurrentBlock(self);
    }
  }
  // Every line has at least one byte of the input, whose size is an `OFF`.
  hdr = hdr.withNLines(self.blockLines.length - self.currentBlockFirstLine);
  // All lines consumed (`current_block_is_only_ref_defs` keeps that from being a heading)
  if (isSetext && hdr.nLines === 0) hdr = hdr.withFlags((hdr.flags | BLOCK_REF_DEF_ONLY) >>> 0);
  return parserAppendBlockHeader(self, hdr);
}

/**
 * Whether nothing of the current block is left once its reference
 * definitions are taken away: then there is nothing for a line under it to
 * make a heading of.
 */
function parserCurrentBlockIsOnlyRefDefs(self: Pinned<Parser>): boolean {
  const all = parserCurrentBlockLines(self);
  if (all.length === 0) return false;
  const first = all[0];
  if (parserCh(self, first.beg) !== ch("[")) return false;
  self.buffer.length = 0;
  const from = self.currentBlockFirstLine;
  for (let i = from; i < self.blockLines.length; i++) {
    const vline = self.blockLines.room[i];
    if (self.buffer.length !== 0) self.buffer.push(10);
    self.buffer.add(cut(self.text, vline.beg, vline.end));
  }
  const merged = pinned(self.buffer.taken());
  let pos: usize = 0;
  while (pos < merged.length) {
    const result = parserParseRefDef(self, merged.bytes(), pos);
    if (result !== null && pinned(parserNormalizeLabel(self, result.label)).length !== 0) {
      pos = result.endPos;
    } else {
      break;
    }
  }
  const isOnlyRefDefs = pos >= merged.length;
  self.buffer.become(merged);
  return isOnlyRefDefs;
}

function parserConsumeRefDefsFromCurrentBlock(self: Pinned<Parser>): void {
  // Merge lines into buffer for ref def parsing
  self.buffer.length = 0;
  const from = self.currentBlockFirstLine;
  for (let i = from; i < self.blockLines.length; i++) {
    const vline = self.blockLines.room[i];
    if (vline.beg > vline.end || vline.end > self.size) continue;
    if (self.buffer.length > 0) self.buffer.push(10);
    self.buffer.add(cut(self.text, vline.beg, vline.end));
  }
  // Move the merged buffer out of self so parse_ref_def/normalize_label
  // can borrow &self/&mut self.
  const merged = pinned(self.buffer.taken());
  let pos: usize = 0;
  let linesConsumed: u32 = 0;
  while (pos < merged.length) {
    const result = parserParseRefDef(self, merged.bytes(), pos);
    if (result === null) break;
    // Capture borrowed result fields before &mut self calls.
    const rawLabel = kept(result.label);
    const destDupe = kept(result.dest);
    const titleDupe = kept(result.title);
    const endPos = result.endPos;
    const normLabel = pinned(parserNormalizeLabel(self, rawLabel));
    if (normLabel.length === 0) break;
    // First definition wins
    const label = normLabel.bytes();
    if (!self.refDefLabels.contains(label)) {
      self.refDefLabels.insert(label);
      self.refDefs.push(new RefDef(destDupe, titleDupe));
    }
    let newlines: u32 = 0;
    for (let i = pos; i < endPos; i++) {
      const mc = merged.room[i];
      if (mc === 10) newlines = (newlines + 1) >>> 0;
    }
    if (endPos >= merged.length && (endPos === pos || merged.room[endPos - 1] !== 10)) newlines = (newlines + 1) >>> 0;
    if (self.track) {
      const lines = subarray(self.blockLines.room, self.currentBlockFirstLine, self.blockLines.length);
      const first = linesConsumed < lines.length ? lines[linesConsumed] : null;
      const at2 = Math.max(((linesConsumed + newlines) >>> 0) - 1, 0);
      const last = at2 < lines.length ? lines[at2] : null;
      if (first !== null && last !== null)
        self.renderer.ptr.definition(
          new Definition(
            first.beg,
            last.end,
            result.label,
            result.dest,
            result.title,
            subarray(lines, linesConsumed, (linesConsumed + newlines) >>> 0),
          ),
        );
    }
    linesConsumed = (linesConsumed + newlines) >>> 0;
    pos = endPos;
  }
  // Restore buffer for reuse.
  self.buffer.become(merged);
  const first = self.currentBlockFirstLine;
  const end = Math.min(first + linesConsumed, self.blockLines.length);
  self.blockLines.cut(first, end);
}
