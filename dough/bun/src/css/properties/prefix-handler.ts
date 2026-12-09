"use on demand";
"use among threads";
import { Ref, orderOf } from "../../../rust/core.ts";
import { Vec, pinned, sortPart, vecOf } from "../../../rust/vec.ts";
import { smallListToOwnedSlice } from "../../collections/index.ts";
import { ownDeepCloneDeepClone, ownIsCompatibleBrowsers } from "../../common/traits.ts";
import type { PropertyHandlerContext } from "../context.ts";
import { smallListDeepClone, smallListIsCompatible } from "../generics.ts";
import type { UnparsedProperty } from "./custom.ts";
import { PropertyIdTag, type PropertyTableProperty, PropertyTablePropertyKind, propertyEql, propertyIdTag } from "./property-table.ts";
import { getFallbacksTextShadow } from "../small-list.ts";
import { type CssColor, cssColorDeepClone, cssColorGetFallbacks, cssColorIsCompatible } from "../values/color.ts";
import type { TextShadow } from "./text.ts";

/** *NOTE* The struct field names must match their corresponding variants in `Property`! */
export class FallbackHandler implements Value {
  constructor(
    readonly color: Inline<Pinned<Written>>,
    readonly textShadow: Inline<Pinned<Written>>,
    readonly overridden: Inline<Pinned<Vec<usize>>>,
  ) {}

  static default(): FallbackHandler {
    "use inline";
    return new FallbackHandler(Written.default(), Written.default(), new Vec<usize>());
  }

  handleProperty(
    this: Pinned<FallbackHandler>,
    property: PropertyTableProperty,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): boolean {
    // Each (field, Property variant, has_vendor_prefix) pair is expanded via macro.
    const overridden = this.overridden;
    // Reshaped for borrowck — pre-borrow each self.<field> as &mut so the
    // macro body can both read and assign it without re-borrowing `self`.
    const { color, textShadow } = this;
    if (property.kind === PropertyTablePropertyKind.Color) {
      const payload = property.value;
      let val: CssColor = cssColorDeepClone(payload);
      if (color.last === null) {
        const start = dest.length;
        const t = context.targets;
        // PropertyIdTag::Color has no vendor prefix.
        const ref = new Ref<CssColor>(val);
        const fbs = pinned(cssColorGetFallbacks(ref, t));
        val = ref.value;
        for (const fb of pinned(vecOf<CssColor>(smallListToOwnedSlice(fbs))).all()) {
          dest.push({ kind: PropertyTablePropertyKind.Color, value: fb });
        }
        const end = dest.length;
        for (let item = start; item < end; item++) {
          color.fallbacks.push(item);
        }
      }
      if (color.last === null || (context.targets.browsers !== null && !cssColorIsCompatible(val, context.targets.browsers!))) {
        color.push(dest.length);
        dest.push({ kind: PropertyTablePropertyKind.Color, value: val });
      } else {
        const index = color.last;
        if (index !== null) {
          overridden.add(color.fallbacks.all());
          color.fallbacks.length = 0;
          context.moveUnparsedFallbacks(dest.length, index);
          dest.room[index] = { kind: PropertyTablePropertyKind.Color, value: val } as PropertyTableProperty;
        }
      }
      return true;
    }
    // Each (field, Property variant) pair is expanded via a macro that
    // takes per-type closures for `DeepClone`/`IsCompatible`/`get_fallbacks`,
    // letting each payload type use its own inherent methods.
    if (property.kind === PropertyTablePropertyKind.TextShadow) {
      const payload = property.value;
      const val = pinned(smallListDeepClone(payload, ownDeepCloneDeepClone));
      if (textShadow.last === null) {
        const start = dest.length;
        // `has_fallbacks` is only consulted in the vendor-prefixed branch.
        for (const fb of pinned(
          vecOf<Pinned<Vec<TextShadow>>>(smallListToOwnedSlice(pinned(getFallbacksTextShadow(val, context.targets)))),
        ).all()) {
          // PropertyIdTag::TextShadow has no vendor prefix.
          dest.push({ kind: PropertyTablePropertyKind.TextShadow, value: fb });
        }
        const end = dest.length;
        for (let item = start; item < end; item++) {
          textShadow.fallbacks.push(item);
        }
      }
      // val dropped — Drop handles cleanup
      if (
        textShadow.last === null ||
        (context.targets.browsers !== null && !smallListIsCompatible(val, context.targets.browsers!, ownIsCompatibleBrowsers))
      ) {
        textShadow.push(dest.length);
        dest.push({ kind: PropertyTablePropertyKind.TextShadow, value: val });
      } else {
        const index = textShadow.last;
        if (index !== null) {
          overridden.add(textShadow.fallbacks.all());
          textShadow.fallbacks.length = 0;
          context.moveUnparsedFallbacks(dest.length, index);
          dest.room[index] = { kind: PropertyTablePropertyKind.TextShadow, value: val } as PropertyTableProperty;
        }
      }
      return true;
    }
    if (property.kind === PropertyTablePropertyKind.Unparsed) {
      const val = property.value;
      let unparsedProperty: [Pinned<UnparsedProperty>, Pinned<Written>];
      if (propertyIdTag(val.propertyId) === PropertyIdTag.Color) {
        const newval = pinned(val.deepClone());
        unparsedProperty = [newval, color];
      } else if (propertyIdTag(val.propertyId) === PropertyIdTag.TextShadow) {
        const newval = pinned(val.deepClone());
        unparsedProperty = [newval, textShadow];
      } else {
        // (no prefixed properties active yet — `match_unparsed_prefixed!` kept for
        // when filter/backdrop_filter/etc. are re-enabled in this handler.)
        return false;
      }
      const unparsed = unparsedProperty[0];
      const written = unparsedProperty[1];
      context.addUnparsedFallbacks(unparsed, dest.length);
      const isAlwaysValid = unparsed.isAlwaysValid();
      const unparsed2: PropertyTableProperty = { kind: PropertyTablePropertyKind.Unparsed, value: unparsed } as PropertyTableProperty;
      if (isAlwaysValid) {
        overridden.add(written.fallbacks.all());
        written.fallbacks.length = 0;
      }
      const i: usize | null = written.last;
      if (i !== null && (isAlwaysValid || propertyEql(dest.room[i], unparsed2))) {
        context.moveUnparsedFallbacks(dest.length, i);
        dest.room[i] = unparsed2;
      } else {
        written.push(dest.length);
        dest.push(unparsed2);
      }
      return true;
    }
    return false;
  }

  finalize(this: Pinned<FallbackHandler>, dest: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    "use inline";
    this.color.become(Written.default());
    this.textShadow.become(Written.default());
  }

  /** Runs last, because it moves the declarations to other indices. */
  removeOverridden(this: Pinned<FallbackHandler>, declarations: Pinned<Vec<PropertyTableProperty>>): void {
    if (this.overridden.length === 0) return;
    sortPart(this.overridden.room, 0, this.overridden.length, (x, y) => orderOf(x, y));
    const overridden = this.overridden.all();
    let next = 0;
    let index = 0;
    declarations.retain(() => {
      const stays = next === overridden.length || overridden[next] !== index;
      if (!stays) next++;
      index++;
      return stays;
    });
    this.overridden.length = 0;
  }
}

/** The indices of the declarations of one property. */
class Written implements Value {
  constructor(
    public last: usize | null,
    readonly fallbacks: Inline<Pinned<Vec<usize>>>,
  ) {}

  become(this: Pinned<Written>, other: Written): void {
    this.last = other.last;
    this.fallbacks.become(other.fallbacks);
  }

  static default(): Written {
    return new Written(null, new Vec<usize>());
  }

  push(this: Pinned<Written>, index: usize): void {
    "use inline";
    const old = this.last;
    this.last = index;
    if (old !== null) this.fallbacks.push(old);
  }
}
