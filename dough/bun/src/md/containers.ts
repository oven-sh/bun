"use on demand";
import { cut } from "../../rust/bytes.ts";
import { pinned } from "../../rust/vec.ts";
import { bitOf, ch, subarray } from "dough";
import { isListBullet } from "./autolinks.ts";
import type { Parser } from "./inlines.ts";
import { BlockHeader, ThrownParserParserError, parserAppendBlockHeader } from "./parser.ts";
import { parserNormalizeLabel } from "./ref-defs.ts";
import {
  parserEnterBlock,
  parserLeaveBlock,
  parserProcessCodeBlock,
  parserProcessHtmlBlock,
  parserProcessTableBlock,
} from "./render-blocks.ts";
import {
  BLOCK_CONTAINER_CLOSER,
  BLOCK_CONTAINER_OPENER,
  BLOCK_DIRECTIVE,
  BLOCK_FOOTNOTE,
  BLOCK_LOOSE_LIST,
  BLOCK_REF_DEF_ONLY,
  BlockType,
  type Container,
  ContainerEnds,
} from "./types.ts";
import { Iter } from "../model/alloc/collections/vec-deque/iter.ts";

function parserKeepsQuotes(self: Pinned<Parser>): boolean {
  return self.track || self.flags.mdx;
}

/** How many containers are open up to the innermost `>`, with it. */
export function parserContainersUpToQuote(self: Pinned<Parser>): u32 {
  "use inline";
  return self.quotes.length > 0 ? (self.quotes.room[self.quotes.length - 1] + 1) >>> 0 : 0;
}

/** A line ends at `end` that is in the first `count` of the open containers. Their counts fall from the front to the back. */
export function parserSetContainerEnds(self: Pinned<Parser>, count: u32, end: u32): void {
  "use inline";
  while (self.containerEnds.popBackIfContainerEnds(it => it.value.count <= count) !== null) {}
  if (count > 0) self.containerEnds.all.push(new ContainerEnds(count, end));
}

/** Where the last line ends that is in the container at `index`. See `RendererImpl.containerSource`. */
export function parserContainerEnd(self: Pinned<Parser>, index: u32): u32 {
  let iterator: Iter<ContainerEnds> = new Iter<ContainerEnds>(self.containerEnds.all.all(), self.containerEnds.head);
  let sum: ContainerEnds | null = null;
  for (;;) {
    iterator = iterator.withAt(iterator.at + 1);
    const at = iterator.at - 1;
    if (at >= iterator.all.length) break;
    const item = iterator.all[at];
    if (item.count <= index) break;
    sum = item;
  }
  return sum !== null ? sum.end : 0;
}

/** The same for the innermost container, which is left. */
function parserTakeContainerEnd(self: Pinned<Parser>, index: u32): u32 {
  let end: u32 | null = null;
  for (;;) {
    const said = self.containerEnds.popFrontIf(it => it.value.count > index);
    if (said === null) break;
    end = said.end;
  }
  // It still holds for those further out of which nothing later is said.
  if (end !== null) {
    const at = self.containerEnds.head;
    if ((at >= self.containerEnds.all.length || self.containerEnds.all.room[at].count < index) && index > 0)
      self.containerEnds.all.insert(self.containerEnds.head, new ContainerEnds(index, end));
  }
  return end ?? 0;
}

export function parserPushContainer(self: Pinned<Parser>, c: Pinned<Container>): void {
  if (self.nContainers >= self.containers.length) self.containers.push(c.copy());
  else self.containers.room[self.nContainers].become(c);
  if (c.ch_ === ch(":")) self.directives.push(self.nContainers);
  if (c.ch_ === ch(">") && parserKeepsQuotes(self)) self.quotes.push(self.nContainers);
  self.nContainers = (self.nContainers + 1) >>> 0;
}

export function parserPushContainerBlock(
  self: Pinned<Parser>,
  blockType: BlockType,
  data: u32,
  flags: u32,
  source: [u32, u32, u32],
): true | ThrownParserParserError {
  if (self.track) self.containerSources.push(source);
  return parserAppendBlockHeader(self, new BlockHeader(blockType, flags, data, /* nLines */ 0));
}

export function parserEnterChildContainers(self: Pinned<Parser>, count: u32): true | ThrownParserParserError {
  let i: u32 = (self.nContainers - count) >>> 0;
  while (i < self.nContainers) {
    // Capture the container fields before calling &mut self methods.
    const ch_ = self.containers.room[i].ch_;
    const isTask = self.containers.room[i].isTask;
    const taskMarkOff = self.containers.room[i].taskMarkOff;
    const start = self.containers.room[i].start;
    const mark = self.containers.room[i].markBeg;
    const mark2 = self.containers.room[i].markEnd;
    const mark3 = self.containers.room[i].markIndent;
    // Emit container opener blocks
    if (ch_ === ch(">")) {
      const result = parserPushContainerBlock(self, BlockType.Quote, 0, BLOCK_CONTAINER_OPENER, [mark, mark2, mark3]);
      if (result instanceof ThrownParserParserError) return result;
    } else if (ch_ === ch("^")) {
      const label = pinned(parserNormalizeLabel(self, cut(self.text, mark + 2, Math.max(mark2 - 2, 0))));
      self.footnoteLabels.insert(label.bytes());
      const result = parserPushContainerBlock(self, BlockType.Quote, 0, BLOCK_CONTAINER_OPENER | BLOCK_FOOTNOTE, [mark, mark2, mark3]);
      if (result instanceof ThrownParserParserError) return result;
    } else if (ch_ === ch(":")) {
      const result = parserPushContainerBlock(self, BlockType.Quote, 0, BLOCK_CONTAINER_OPENER | BLOCK_DIRECTIVE, [mark, mark2, mark3]);
      if (result instanceof ThrownParserParserError) return result;
    } else if (ch_ === ch("-") || ch_ === ch("+") || ch_ === ch("*")) {
      // Save opener position for later loose-list patching
      self.containers.room[i].openerIndex = self.blocks.length;
      // Unordered list + list item
      const result = parserPushContainerBlock(self, BlockType.Ul, 0, BLOCK_CONTAINER_OPENER, [mark, mark2, mark3]);
      if (result instanceof ThrownParserParserError) return result;
      const result2 = parserPushContainerBlock(self, BlockType.Li, isTask ? self.text[taskMarkOff] : 0, BLOCK_CONTAINER_OPENER, [
        mark,
        mark2,
        mark3,
      ]);
      if (result2 instanceof ThrownParserParserError) return result2;
    } else if (ch_ === ch(".") || ch_ === ch(")")) {
      // Save opener position for later loose-list patching
      self.containers.room[i].openerIndex = self.blocks.length;
      // Ordered list + list item
      const result = parserPushContainerBlock(self, BlockType.Ol, start, BLOCK_CONTAINER_OPENER, [mark, mark2, mark3]);
      if (result instanceof ThrownParserParserError) return result;
      const result2 = parserPushContainerBlock(self, BlockType.Li, isTask ? self.text[taskMarkOff] : 0, BLOCK_CONTAINER_OPENER, [
        mark,
        mark2,
        mark3,
      ]);
      if (result2 instanceof ThrownParserParserError) return result2;
    }
    i = (i + 1) >>> 0;
  }
  return true;
}

export function parserLeaveChildContainers(self: Pinned<Parser>, keep: u32): true | ThrownParserParserError {
  while (self.nContainers > keep) {
    self.nContainers = (self.nContainers - 1) >>> 0;
    self.directives.length > 0 && self.directives.room[self.directives.length - 1] === self.nContainers
      ? (() => self.directives.pop())()
      : null;
    self.quotes.length > 0 && self.quotes.room[self.quotes.length - 1] === self.nContainers ? (() => self.quotes.pop())() : null;
    const containerEnd = parserTakeContainerEnd(self, self.nContainers);
    // Capture the container fields before calling &mut self methods.
    const idx = self.nContainers;
    const ch_ = self.containers.room[idx].ch_;
    const isLoose = self.containers.room[idx].isLoose;
    const isTask = self.containers.room[idx].isTask;
    const taskMarkOff = self.containers.room[idx].taskMarkOff;
    const start = self.containers.room[idx].start;
    const openerIndex = self.containers.room[idx].openerIndex;
    const looseFlag = isLoose ? BLOCK_LOOSE_LIST : 0;
    const isEndedByColons = self.isDirectiveEnd && self.nContainers === keep;
    const end = self.lineBeg;
    const end2 = bitOf(isEndedByColons);
    // Emit container closer blocks
    if (ch_ === ch(">") || ch_ === ch("^") || ch_ === ch(":")) {
      const result = parserPushContainerBlock(self, BlockType.Quote, 0, BLOCK_CONTAINER_CLOSER, [end, containerEnd, end2]);
      if (result instanceof ThrownParserParserError) return result;
    } else if (ch_ === ch("-") || ch_ === ch("+") || ch_ === ch("*")) {
      // Retroactively patch the opener with loose flag
      if (isLoose && openerIndex < self.blocks.length)
        self.blocks.room[openerIndex] = self.blocks.room[openerIndex].withFlags(
          (self.blocks.room[openerIndex].flags | BLOCK_LOOSE_LIST) >>> 0,
        );
      const result = parserPushContainerBlock(self, BlockType.Li, isTask ? self.text[taskMarkOff] : 0, BLOCK_CONTAINER_CLOSER, [
        end,
        containerEnd,
        end2,
      ]);
      if (result instanceof ThrownParserParserError) return result;
      const containerBlock = parserPushContainerBlock(self, BlockType.Ul, 0, BLOCK_CONTAINER_CLOSER | looseFlag, [end, containerEnd, end2]);
      if (containerBlock instanceof ThrownParserParserError) return containerBlock;
    } else if (ch_ === ch(".") || ch_ === ch(")")) {
      // Retroactively patch the opener with loose flag
      if (isLoose && openerIndex < self.blocks.length)
        self.blocks.room[openerIndex] = self.blocks.room[openerIndex].withFlags(
          (self.blocks.room[openerIndex].flags | BLOCK_LOOSE_LIST) >>> 0,
        );
      const result = parserPushContainerBlock(self, BlockType.Li, isTask ? self.text[taskMarkOff] : 0, BLOCK_CONTAINER_CLOSER, [
        end,
        containerEnd,
        end2,
      ]);
      if (result instanceof ThrownParserParserError) return result;
      const containerBlock = parserPushContainerBlock(self, BlockType.Ol, start, BLOCK_CONTAINER_CLOSER | looseFlag, [
        end,
        containerEnd,
        end2,
      ]);
      if (containerBlock instanceof ThrownParserParserError) return containerBlock;
    }
  }
  return true;
}

export function parserIsContainerCompatible(self: Pinned<Parser>, existing: Pinned<Container>, new_: Pinned<Container>): boolean {
  // Same container type
  if (existing.ch_ === ch(">") && new_.ch_ === ch(">")) return true;
  // Same list marker type
  if (existing.ch_ === new_.ch_) return existing.ch_ !== ch("^") && existing.ch_ !== ch(":");
  // Bullet lists: different bullet chars are compatible
  if (isListBullet(existing.ch_) && isListBullet(new_.ch_)) return false;
  return false;
}

export function parserProcessAllBlocks(self: Pinned<Parser>): true | ThrownParserParserError {
  const blocks = pinned(self.blocks.taken());
  const lines2 = pinned(self.blockLines.taken());
  let lines = lines2.all();
  // Reuse containers array for tight/loose tracking (same approach as md4c).
  // The containers are no longer needed for line analysis at this point.
  self.nContainers = 0;
  let nextContainerSource: usize = 0;
  for (const block of blocks.all()) {
    const { blockType, flags, data, nLines } = block;
    const lhs = subarray(lines, 0, nLines);
    const lhs2 = subarray(lines, nLines);
    lines = lhs2;
    if (self.track && (flags & (BLOCK_CONTAINER_OPENER | BLOCK_CONTAINER_CLOSER)) !== 0) {
      if (nextContainerSource < self.containerSources.length) {
        const beg = self.containerSources.room[nextContainerSource][0];
        const end = self.containerSources.room[nextContainerSource][1];
        const indent = self.containerSources.room[nextContainerSource][2];
        self.renderer.ptr.containerSource(beg, end, indent);
      }
      nextContainerSource++;
    }
    // Handle container openers/closers
    if ((flags & BLOCK_CONTAINER_OPENER) !== 0) {
      const result = parserEnterBlock(self, blockType, data, flags);
      if (result instanceof ThrownParserParserError) return result;
      // Track tight/loose state per container level (md4c approach)
      if (blockType === BlockType.Ul || (blockType as BlockType) === BlockType.Ol) {
        if (self.nContainers < self.containers.length) {
          self.containers.room[self.nContainers].isLoose = (flags & BLOCK_LOOSE_LIST) !== 0;
          self.nContainers = (self.nContainers + 1) >>> 0;
        }
      } else if ((blockType as BlockType) === BlockType.Quote) {
        // Blockquotes always act as "loose" — content inside blockquotes
        // always gets <p> tags even when nested inside tight lists
        if (self.nContainers < self.containers.length) {
          self.containers.room[self.nContainers].isLoose = true;
          self.nContainers = (self.nContainers + 1) >>> 0;
        }
      }
      continue;
    }
    if ((flags & BLOCK_CONTAINER_CLOSER) !== 0) {
      if ((blockType === BlockType.Ul || blockType === BlockType.Ol || blockType === BlockType.Quote) && self.nContainers > 0)
        self.nContainers = (self.nContainers - 1) >>> 0;
      const result = parserLeaveBlock(self, blockType, data);
      if (result instanceof ThrownParserParserError) return result;
      continue;
    }
    // Skip paragraph blocks consumed entirely by ref defs
    if ((flags & BLOCK_REF_DEF_ONLY) !== 0) continue;
    // Determine if we're in a tight list (md4c approach: check innermost container)
    const isInTightList = !self.track && self.nContainers > 0 && !self.containers.room[(self.nContainers - 1) >>> 0].isLoose;
    const isReadByConsumer = self.track && self.renderer.ptr.leafSource(blockType, lhs);
    // Process leaf blocks — skip <p> enter/leave in tight lists
    if (!isInTightList || blockType !== BlockType.P) {
      const result = parserEnterBlock(self, blockType, data, flags);
      if (result instanceof ThrownParserParserError) return result;
    }
    matched: {
      if (isReadByConsumer) break matched;
      switch (blockType) {
        case BlockType.Hr:
          break matched;
        case BlockType.Code: {
          const result = parserProcessCodeBlock(self, lhs, data, flags);
          if (result instanceof ThrownParserParserError) return result;
          break matched;
        }
        case BlockType.Html: {
          const result = parserProcessHtmlBlock(self, lhs);
          if (result instanceof ThrownParserParserError) return result;
          break matched;
        }
        case BlockType.Table: {
          const result = parserProcessTableBlock(self, lhs, data);
          if (result instanceof ThrownParserParserError) return result;
          break matched;
        }
        case BlockType.P: {
          const result = self.processLeafBlock(lhs, true);
          if (result instanceof ThrownParserParserError) return result;
          break matched;
        }
        case BlockType.H: {
          const result = self.processLeafBlock(lhs, true);
          if (result instanceof ThrownParserParserError) return result;
          break matched;
        }
      }
      const result = self.processLeafBlock(lhs, false);
      if (result instanceof ThrownParserParserError) return result;
    }
    if (!isInTightList || blockType !== BlockType.P) {
      const result = parserLeaveBlock(self, blockType, data);
      if (result instanceof ThrownParserParserError) return result;
    }
  }
  return true;
}
