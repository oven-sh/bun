"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, cut } from "../../../rust/bytes.ts";
import { RangeLeft, Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { Group, GroupMode, type Interned, OfElementInterned, TagKind, textWidthIsMultiline, textWidthIsOneString } from "../ir/element.ts";
import { type FormatElement, FormatElementKind, type IrFormatterFormatter } from "../ir/formatter.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";

function mapStringsTextOf(element: FormatElement, source: Bytes, owned: Bytes): Bytes | null {
  switch (element.kind) {
    case FormatElementKind.Token:
      return element.value.asBytes();
    case FormatElementKind.SourceText: {
      const text = element.value;
      const [from, to]: [usize, usize] = text.range();
      return from <= to && to <= source.length ? cut(source, from, to) : null;
    }
    case FormatElementKind.OwnedText: {
      const text = element.value;
      const [from, to]: [usize, usize] = text.range();
      return from <= to && to <= owned.length ? cut(owned, from, to) : null;
    }
    default:
      return null;
  }
}

/**
 * Writes the captured `content` with its strings transformed by `map`. Adjacent strings are treated as one string,
 * because the document that Prettier maps has been through `cleanDoc`.
 */
export function writeMapped<
  U extends { changes(text: Bytes): boolean; write(text: Bytes, isOneString: boolean, f: Pinned<IrFormatterFormatter>): void },
>(content: Interned, map: U, f: Pinned<IrFormatterFormatter>): void {
  const source = f.sourceText();
  // Nested captures are stored inside `content`'s own range, so this scan covers them too.
  const changes = f.storage.interned(content).some(x => {
    const text = mapStringsTextOf(x, source, f.storage.text.bytes());
    return text !== null && map.changes(text);
  });
  if (!changes) {
    f.writeElement({ kind: FormatElementKind.Interned, value: content });
    return;
  }
  const mapper = pinned(
    new Mapper<U>(
      map,
      /* mapped */ HashMap.default2(OfElementInterned),
      /* strings */ new Vec<FormatElement>(160),
      /* text */ new Buf(),
      LineBreaks.None,
    ),
  );
  mapper.write(content, f);
}

/** True if a line-suffix comment in the captured `content` is still pending where `content` ends. */
export function endsWithLineSuffix(content: Interned, f: Pinned<IrFormatterFormatter>): boolean {
  let depth: u32 = 0;
  let isWaiting: boolean = false;
  for (const element of f.storage.interned(content)) {
    switch (element.kind) {
      case FormatElementKind.Tag:
        switch (element.value.kind) {
          case TagKind.StartLineSuffix:
            depth = (depth + 1) >>> 0;
            isWaiting = true;
            continue;
          case TagKind.EndLineSuffix:
            depth = Math.max(depth - 1, 0);
            continue;
          case TagKind.StartIndentWithLine:
          case TagKind.EndIndentWithLine:
            if (depth === 0) {
              isWaiting = false;
              continue;
            }
            break;
        }
        break;
      case FormatElementKind.Line:
        if (depth === 0) {
          isWaiting = false;
          continue;
        }
        break;
      case FormatElementKind.IndentedLineGroup:
        if (depth === 0) {
          isWaiting = false;
          continue;
        }
        break;
      case FormatElementKind.LineSuffixBoundary:
        if (depth === 0) {
          isWaiting = false;
          continue;
        }
        break;
    }
  }
  return isWaiting;
}

/** How the line breaks in strings are printed. */
const enum LineBreaks {
  /** The strings have none. */
  None,
  /** As plain characters. See `TextWidth.multiline_string`. */
  Characters,
  /** Each as a `literalline`. */
  LiteralLines,
}

/** Writes elements again, so that the facts recorded about the groups around them are right for the new texts. */
class Mapper<
  M extends { changes(text: Bytes): boolean; write(text: Bytes, isOneString: boolean, f: Pinned<IrFormatterFormatter>): void },
> implements Value {
  constructor(
    readonly map: M,
    /** Maps each capture to its copy with the new texts. */
    readonly mapped: Inline<Pinned<HashMap<Interned, Interned, typeof OfElementInterned>>>,
    /** The strings since the last non-string element. They haven't been written yet. */
    readonly strings: Inline<Pinned<Vec<FormatElement>>>,
    /** The same strings, concatenated. */
    readonly text: Inline<Pinned<Buf>>,
    public lineBreaks: LineBreaks,
  ) {}

  capture(this: Pinned<Mapper<M>>, content: Interned, f: Pinned<IrFormatterFormatter>): Interned {
    const equals = this.mapped.lookUp(content);
    if (equals !== undefined) {
      const mapped = equals;
      return mapped;
    }
    if (!f.context.hasStackLeft()) return content;
    const slot = f.startCapture();
    this.write(content, f);
    const mapped = f.endCapture(slot);
    this.mapped.insert(content, mapped);
    return mapped;
  }

  /** Writes the pending strings. */
  flush(this: Pinned<Mapper<M>>, f: Pinned<IrFormatterFormatter>): void {
    if (this.strings.length === 0) return;
    if (this.map.changes(this.text.bytes())) {
      this.map.write(this.text.bytes(), this.lineBreaks === LineBreaks.Characters, f);
    } else {
      for (const string2 of this.strings.all()) f.writeElement(string2);
    }
    this.strings.length = 0;
    this.text.length = 0;
    this.lineBreaks = LineBreaks.None;
  }

  write(this: Pinned<Mapper<M>>, content: Interned, f: Pinned<IrFormatterFormatter>): void {
    const source = f.sourceText();
    const [from, end]: [usize, usize] = content.range();
    const indices = pinned(new RangeLeft(from, end));
    for (;;) {
      const x = indices.has() ? indices.take() : null;
      const element = x !== null ? (x < f.storage.pool.length ? f.storage.pool.room[x] : null) : null;
      if (element === null) break;
      let lineBreaks: LineBreaks;
      if (element.kind === FormatElementKind.SourceText || element.kind === FormatElementKind.OwnedText) {
        const text = element.value;
        const oneString = textWidthIsOneString(text.width);
        const multiline = textWidthIsMultiline(text.width);
        if (oneString) lineBreaks = LineBreaks.Characters;
        else if (!oneString && multiline) lineBreaks = LineBreaks.LiteralLines;
        else lineBreaks = LineBreaks.None;
      } else {
        lineBreaks = LineBreaks.None;
      }
      if (lineBreaks !== LineBreaks.None) {
        // A string can only have one kind of line break.
        if (this.lineBreaks !== LineBreaks.None && this.lineBreaks !== lineBreaks) this.flush(f);
        this.lineBreaks = lineBreaks;
      }
      const text = mapStringsTextOf(element, source, f.storage.text.bytes());
      if (text !== null) {
        this.text.add(text);
        this.strings.push(element);
        continue;
      }
      if (element.kind === FormatElementKind.Skip) {
        const skip = element.value;
        if (skip.len > 0) {
          indices.skip(skip.len - 1);
          indices.has() ? indices.take() : null;
        }
        continue;
      }
      if (element.kind === FormatElementKind.Nop) continue;
      this.flush(f);
      switch (element.kind) {
        case FormatElementKind.Interned: {
          const interned = element.value;
          const mapped = this.capture(interned, f);
          if (mapped.len > 0) f.writeElement({ kind: FormatElementKind.Interned, value: mapped });
          continue;
        }
        case FormatElementKind.BestFitting: {
          const bestFitting = element.value;
          const variants = pinned(vecOf(f.storage.withVariants(bestFitting).slice()));
          const interneds = variants.all();
          const variants2 = pinned(new Vec<Interned>(64));
          variants2.reserve(interneds.length);
          for (const interned of interneds) variants2.push(this.capture(interned, f));
          const mapped = f.bestFittingWith(variants2.all(), bestFitting.fallback);
          f.writeElement(mapped);
          continue;
        }
        case FormatElementKind.Tag:
          if (element.value.kind === TagKind.StartGroup) {
            const group = element.value.value;
            // Its contents are measured again.
            const groupMode = group.mode;
            const mode = groupMode === GroupMode.Propagated ? GroupMode.Flat : groupMode;
            f.writeElement({
              kind: FormatElementKind.Tag,
              value: { kind: TagKind.StartGroup, value: Group.new().withWithId(group.getId()).withWithMode(mode) },
            });
            continue;
          }
          break;
      }
      f.writeElement(element);
    }
    this.flush(f);
  }
}
