"use on demand";
"use among threads";
import type { Bytes } from "../../rust/bytes.ts";
import { caught } from "../../rust/core.ts";
import { allFrom } from "../../rust/lists.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { ch, letters } from "dough";
import { CSSWideKeyword, InsetSpec, MarginSpec, PaddingSpec, ScrollMarginSpec, SizeHandler as PropertiesSizeHandler } from "../ahead.ts";
import { type AstRef, Data } from "../ast/index.ts";
import { ThrownPrintErr } from "../common/records.ts";
import type { PropertyHandlerContext } from "./context.ts";
import {
  type ComposesState,
  ComposesStateKind,
  DELIMITERS_BANG,
  DELIMITERS_CURLY_BRACKET,
  type Delimiters,
  type NestedComposesCtx,
  NoComposesCtx,
  type Parser,
  type ParserOptions,
  RuleBodyParser,
  type SourceLocation,
  parserOptsCssModules,
} from "./css-parser.ts";
import { ThrownParseErrorParserError, spareParseErrorParserError } from "./error.ts";
import type { Printer } from "./printer.ts";
import { AlignHandler } from "./properties/align.ts";
import { BackgroundHandler } from "./properties/background.ts";
import { BorderHandler } from "./properties/border.ts";
import { BoxShadowHandler } from "./properties/box-shadow.ts";
import { CustomPropertyNameKind } from "./properties/custom.ts";
import { FlexHandler } from "./properties/flex.ts";
import { FontHandler } from "./properties/font.ts";
import { FallbackHandler } from "./properties/prefix-handler.ts";
import {
  PropertyIdKind,
  type PropertyTableProperty,
  PropertyTablePropertyKind,
  propertyEql,
  propertyIdFromString,
  propertyIsAll,
  propertyParse,
  propertyResetsAll,
  propertyToCss,
} from "./properties/property-table.ts";
import { SizeHandler as PropertiesSizeSizeHandler } from "./properties/size.ts";
import type { Direction } from "./properties/text.ts";
import { TransformHandler } from "./properties/transform.ts";
import { TransitionHandler } from "./properties/transition.ts";
import { colorSchemeHandlerHandleProperty } from "./properties/ui.ts";
import { CowKind } from "../model/alloc/borrow.ts";

const THE_PARENT_SELECTOR: Bytes = letters("The parent selector is not a single class selector because of the syntax here:");

/**
 * A CSS declaration block.
 *
 * Properties are separated into a list of `!important` declararations,
 * and a list of normal declarations. This reduces memory usage compared
 * with storing a boolean along with each property.
 *
 * TODO: multiarraylist will probably be faster here, as it makes one allocation
 * instead of two.
 */
export class DeclarationBlock implements Value {
  constructor(
    /** A list of `!important` declarations in the block. */
    readonly importantDeclarations: Inline<Pinned<Vec<PropertyTableProperty>>>,
    /** A list of normal declarations in the block. */
    readonly declarations: Inline<Pinned<Vec<PropertyTableProperty>>>,
  ) {}

  moved(): DeclarationBlock {
    return new DeclarationBlock(this.importantDeclarations.moved(), this.declarations.moved());
  }

  become(this: Pinned<DeclarationBlock>, other: DeclarationBlock): void {
    this.importantDeclarations.become(other.importantDeclarations);
    this.declarations.become(other.declarations);
  }

  isEmpty(this: Pinned<DeclarationBlock>): boolean {
    "use inline";
    return this.declarations.length === 0 && this.importantDeclarations.length === 0;
  }

  len(this: Pinned<DeclarationBlock>): usize {
    return this.declarations.length + this.importantDeclarations.length;
  }

  append(this: Pinned<DeclarationBlock>, other: Pinned<DeclarationBlock>): void {
    "use inline";
    this.declarations.add(other.declarations.all());
    other.declarations.length = 0;
    this.importantDeclarations.add(other.importantDeclarations.all());
    other.importantDeclarations.length = 0;
  }

  static newIn(): DeclarationBlock {
    "use inline";
    return new DeclarationBlock(new Vec<PropertyTableProperty>(), new Vec<PropertyTableProperty>());
  }

  minify(
    this: Pinned<DeclarationBlock>,
    handler: DeclarationHandler,
    importantHandler: DeclarationHandler,
    context: Pinned<PropertyHandlerContext>,
  ): void {
    // Two calls over a shared inner fn; iterate via &mut, move prop out
    // and overwrite the slot.
    handle(this.importantDeclarations, context, importantHandler, true);
    handle(this.declarations, context, handler, false);
    handler.finalize(context);
    // A flush stages rules too.
    context.isImportant = true;
    importantHandler.finalize(context);
    // The old bumpalo Vecs drop implicitly on overwrite (arena reclaims
    // on reset).
    const x = pinned(importantHandler.decls.taken());
    this.importantDeclarations.become(x);
    const handlerX = pinned(handler.decls.taken());
    this.declarations.become(handlerX);
    context.stageSupportsRules(this);
    handler.fallback.removeOverridden(this.declarations);
    importantHandler.fallback.removeOverridden(this.importantDeclarations);
  }

  toCss(this: Pinned<DeclarationBlock>, dest: Pinned<Printer>): true | ThrownPrintErr {
    const length = this.len();
    let i: usize = 0;
    for (const decl of this.declarations.all()) {
      const result = propertyToCss(decl, dest, false);
      if (result instanceof ThrownPrintErr) return result;
      if (i !== length - 1) {
        const writeChar = dest.writeChar(ch(";"));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
        const whitespace = dest.whitespace();
        if (whitespace instanceof ThrownPrintErr) return whitespace;
      }
      i++;
    }
    for (const decl of this.importantDeclarations.all()) {
      const result = propertyToCss(decl, dest, true);
      if (result instanceof ThrownPrintErr) return result;
      if (i !== length - 1) {
        const writeChar = dest.writeChar(ch(";"));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
        const whitespace = dest.whitespace();
        if (whitespace instanceof ThrownPrintErr) return whitespace;
      }
      i++;
    }
    return true;
  }

  static parse(input: Pinned<Parser>, options: Pinned<ParserOptions>): DeclarationBlock {
    const importantDeclarations = pinned(new Vec<PropertyTableProperty>());
    const declarations = pinned(new Vec<PropertyTableProperty>());
    const declParser = pinned(new PropertyDeclarationParser(importantDeclarations, declarations, options));
    const parser = pinned(RuleBodyParser.new(input, declParser));
    for (
      let res: true | ThrownParseErrorParserError | null = parser.next_2(PropertyDeclarationParser);
      res !== null;
      res = parser.next_2(PropertyDeclarationParser)
    ) {
      if (res instanceof ThrownParseErrorParserError) {
        const e = res.error;
        if (options.errorRecovery) {
          options.warn(e);
          continue;
        }
        // `declarations`/`importantDeclarations` are bumpalo Vec<Property> and
        // drop on this early return; freeing them is implicit via Drop.
        throw new ThrownParseErrorParserError(e);
      }
    }
    return new DeclarationBlock(importantDeclarations.moved(), declarations.moved());
  }

  eql(this: Pinned<DeclarationBlock>, other: Pinned<DeclarationBlock>): boolean {
    if (this.declarations.length !== other.declarations.length || this.importantDeclarations.length !== other.importantDeclarations.length)
      return false;
    const all = this.declarations.all();
    const propertys = other.declarations.all();
    const count = Math.min(all.length, propertys.length);
    if (!allFrom(0, count, i => propertyEql(all[i], propertys[i]))) return false;
    const propertys2 = this.importantDeclarations.all();
    const otherPropertys = other.importantDeclarations.all();
    const count2 = Math.min(propertys2.length, otherPropertys.length);
    return allFrom(0, count2, i => propertyEql(propertys2[i], otherPropertys[i]));
  }
}

function handle(
  decls: Pinned<Vec<PropertyTableProperty>>,
  ctx: Pinned<PropertyHandlerContext>,
  hndlr: DeclarationHandler,
  important: boolean,
): void {
  const all = decls.all();
  for (let i = 0; i < all.length; i++) {
    ctx.isImportant = important;
    const handled = hndlr.handleProperty(all[i], ctx);
    if (!handled) {
      if (propertyIsAll(all[i])) {
        hndlr.finalize(ctx);
        if (propertyResetsAll(all[i])) ctx.removeLogicalRules();
      }
      // Move the value out and overwrite the slot with a
      // non-allocating placeholder so the source list's drop is a
      // no-op.
      const old = all[i];
      all[i] = placeholderProperty();
      hndlr.decls.push(old);
    }
  }
}

/** Non-allocating placeholder used by `minify()` to overwrite moved-out slots. */
function placeholderProperty(): PropertyTableProperty {
  return { kind: PropertyTablePropertyKind.All, value: CSSWideKeyword.RevertLayer };
}

class PropertyDeclarationParser implements Value {
  constructor(
    public importantDeclarations: Pinned<Vec<PropertyTableProperty>>,
    readonly declarations: Pinned<Vec<PropertyTableProperty>>,
    readonly options: Pinned<ParserOptions>,
  ) {}

  static parseValue(this_: Pinned<PropertyDeclarationParser>, name: Bytes, input: Pinned<Parser>): void {
    parseDeclaration(name, input, this_.declarations, this_.importantDeclarations, this_.options);
  }

  static parseQualified(this_: Pinned<PropertyDeclarationParser>): boolean {
    return false;
  }

  static parseDeclarations(this_: Pinned<PropertyDeclarationParser>): boolean {
    return true;
  }
}

export function parseDeclaration(
  name: Bytes,
  input: Pinned<Parser>,
  declarations: Pinned<Vec<PropertyTableProperty>>,
  importantDeclarations: Pinned<Vec<PropertyTableProperty>>,
  options: Pinned<ParserOptions>,
): void {
  "use inline";
  parseDeclarationImpl_NoComposesCtx(name, input, declarations, importantDeclarations, options, pinned(new NoComposesCtx()));
}

/** The class a `composes` declaration composes into. Warns and returns `null` where it is not allowed. */
function composingClassOrWarn(state: ComposesState, sourceLocation: SourceLocation, options: Pinned<ParserOptions>): AstRef | null {
  switch (state.kind) {
    case ComposesStateKind.Allow:
      return state.class_;
    case ComposesStateKind.DisallowEntirely:
      options.warnFmt('"composes" is not valid here', sourceLocation.line, sourceLocation.column);
      break;
    case ComposesStateKind.DisallowNested: {
      const info = state.value;
      options.warnFmt('"composes" is not allowed inside nested selectors', info.line, info.column);
      break;
    }
    case ComposesStateKind.DisallowNotSingleClass: {
      const info = state.value;
      options.warnFmtWithNotes('"composes" only works inside single class selectors', sourceLocation.line, sourceLocation.column, [
        new Data({ kind: CowKind.Borrowed, value: THE_PARENT_SELECTOR }, info.toLoggerLocation(options.filename)),
      ]);
      break;
    }
  }
  return null;
}

export function parseDeclarationImpl(
  name: Bytes,
  input: Pinned<Parser>,
  declarations: Pinned<Vec<PropertyTableProperty>>,
  importantDeclarations: Pinned<Vec<PropertyTableProperty>>,
  options: Pinned<ParserOptions>,
  composesCtx: Pinned<NestedComposesCtx>,
): void {
  const propertyId = propertyIdFromString(name);
  let delimiters: Delimiters = DELIMITERS_BANG;
  // NOT (tag == custom AND payload tag == custom).
  if (!(propertyId.kind === PropertyIdKind.Custom && propertyId.value.kind === CustomPropertyNameKind.Custom))
    delimiters |= DELIMITERS_CURLY_BRACKET;
  let composingClass: AstRef | null = null;
  if (parserOptsCssModules(input.flags) && propertyId.kind === PropertyIdKind.Composes) {
    composingClass = composingClassOrWarn(composesCtx.composesState(), input.currentSourceLocation(), options);
    if (composingClass === null) {
      // Dropped unread: its `from "<file>"` must not import the file.
      while (
        !(caught(() => input.next(), ThrownParseErrorParserError, spareParseErrorParserError) instanceof ThrownParseErrorParserError)
      ) {}
      return;
    }
  }
  const property = input.parseUntilBefore<PropertyTableProperty>(delimiters, (input: Pinned<Parser>): PropertyTableProperty =>
    propertyParse(propertyId, input, options),
  );
  let result: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(i => {
      i.expectDelim(ch("!"));
      i.expectIdentMatching(letters("important"));
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  const important = !(result instanceof ThrownParseErrorParserError);
  input.expectExhausted();
  if (composingClass !== null && property.kind === PropertyTablePropertyKind.Composes) {
    const composes = property.value;
    composesCtx.recordComposes(composingClass, composes);
  }
  if (important) importantDeclarations.push(property);
  else declarations.push(property);
}

function parseDeclarationImpl_NoComposesCtx(
  name: Bytes,
  input: Pinned<Parser>,
  declarations: Pinned<Vec<PropertyTableProperty>>,
  importantDeclarations: Pinned<Vec<PropertyTableProperty>>,
  options: Pinned<ParserOptions>,
  composesCtx: Pinned<NoComposesCtx>,
): void {
  const propertyId = propertyIdFromString(name);
  let delimiters: Delimiters = DELIMITERS_BANG;
  // NOT (tag == custom AND payload tag == custom).
  if (!(propertyId.kind === PropertyIdKind.Custom && propertyId.value.kind === CustomPropertyNameKind.Custom))
    delimiters |= DELIMITERS_CURLY_BRACKET;
  let composingClass: AstRef | null = null;
  if (parserOptsCssModules(input.flags) && propertyId.kind === PropertyIdKind.Composes) {
    composingClass = composingClassOrWarn(composesCtx.composesState(), input.currentSourceLocation(), options);
    if (composingClass === null) {
      // Dropped unread: its `from "<file>"` must not import the file.
      while (
        !(caught(() => input.next(), ThrownParseErrorParserError, spareParseErrorParserError) instanceof ThrownParseErrorParserError)
      ) {}
      return;
    }
  }
  const property = input.parseUntilBefore<PropertyTableProperty>(delimiters, input => propertyParse(propertyId, input, options));
  let result: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(i => {
      i.expectDelim(ch("!"));
      i.expectIdentMatching(letters("important"));
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  const important = !(result instanceof ThrownParseErrorParserError);
  input.expectExhausted();
  if (composingClass !== null && property.kind === PropertyTablePropertyKind.Composes) {
  }
  if (important) importantDeclarations.push(property);
  else declarations.push(property);
}

/** Per-shorthand-group handler state used by `DeclarationBlock.minify`. */
export class DeclarationHandler {
  constructor(
    readonly background: Inline<Pinned<BackgroundHandler>>,
    readonly border: BorderHandler,
    readonly flex: Inline<Pinned<FlexHandler>>,
    readonly align: Inline<Pinned<AlignHandler>>,
    readonly size: Inline<Pinned<PropertiesSizeSizeHandler>>,
    readonly margin: Inline<Pinned<PropertiesSizeHandler<MarginSpec>>>,
    readonly padding: Inline<Pinned<PropertiesSizeHandler<PaddingSpec>>>,
    readonly scrollMargin: Inline<Pinned<PropertiesSizeHandler<ScrollMarginSpec>>>,
    readonly transition: Inline<Pinned<TransitionHandler>>,
    readonly font: Inline<Pinned<FontHandler>>,
    readonly inset: Inline<Pinned<PropertiesSizeHandler<InsetSpec>>>,
    readonly transform: Inline<Pinned<TransformHandler>>,
    readonly boxShadow: Inline<Pinned<BoxShadowHandler>>,
    readonly fallback: Inline<Pinned<FallbackHandler>>,
    public direction: Direction | null,
    readonly decls: Inline<Pinned<Vec<PropertyTableProperty>>>,
  ) {}

  finalize(context: Pinned<PropertyHandlerContext>): void {
    const direction = this.direction;
    this.direction = null;
    if (direction !== null) this.decls.push({ kind: PropertyTablePropertyKind.Direction, value: direction });
    this.background.finalize(this.decls, context);
    this.border.finalize(this.decls, context);
    this.flex.finalize(this.decls, context);
    this.align.finalize(this.decls, context);
    this.size.finalize(this.decls, context);
    this.margin.finalize(this.decls, context, MarginSpec);
    this.padding.finalize(this.decls, context, PaddingSpec);
    this.scrollMargin.finalize(this.decls, context, ScrollMarginSpec);
    this.transition.finalize(this.decls, context);
    this.font.finalize(this.decls, context);
    this.inset.finalize(this.decls, context, InsetSpec);
    this.transform.finalize(this.decls, context);
    this.boxShadow.finalize(this.decls, context);
    this.fallback.finalize(this.decls, context);
  }

  handleProperty(property: PropertyTableProperty, context: Pinned<PropertyHandlerContext>): boolean {
    // return this.background.handleProperty(property, &this.decls, context);
    return (
      this.background.handleProperty(property, this.decls, context) ||
      this.border.handleProperty(property, this.decls, context) ||
      this.flex.handleProperty(property, this.decls, context) ||
      this.align.handleProperty(property, this.decls, context) ||
      this.size.handleProperty(property, this.decls, context) ||
      this.margin.handleProperty(property, this.decls, context, MarginSpec) ||
      this.padding.handleProperty(property, this.decls, context, PaddingSpec) ||
      this.scrollMargin.handleProperty(property, this.decls, context, ScrollMarginSpec) ||
      this.transition.handleProperty(property, this.decls, context) ||
      this.font.handleProperty(property, this.decls, context) ||
      this.inset.handleProperty(property, this.decls, context, InsetSpec) ||
      this.transform.handleProperty(property, this.decls, context) ||
      this.boxShadow.handleProperty(property, this.decls, context) ||
      colorSchemeHandlerHandleProperty(property, this.decls, context) ||
      this.fallback.handleProperty(property, this.decls, context)
    );
  }

  static new(): DeclarationHandler {
    return new DeclarationHandler(
      BackgroundHandler.default(),
      BorderHandler.default(),
      FlexHandler.default(),
      AlignHandler.default(),
      PropertiesSizeSizeHandler.default(),
      PropertiesSizeHandler.default(),
      PropertiesSizeHandler.default(),
      /* scrollMargin */ PropertiesSizeHandler.default(),
      TransitionHandler.default(),
      FontHandler.default(),
      PropertiesSizeHandler.default(),
      TransformHandler.default(),
      BoxShadowHandler.default(),
      FallbackHandler.default(),
      /* direction */ null,
      /* decls */ new Vec<PropertyTableProperty>(),
    );
  }
}
