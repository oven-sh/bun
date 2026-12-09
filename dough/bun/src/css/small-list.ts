"use on demand";
"use among threads";
import { Records } from "../../rust/records.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { internalBitFlagsDefault as eInternalBitFlagsDefault } from "../ast/e.ts";
import {
  smallListAppend,
  smallListAppendAssumeCapacity,
  smallListAt,
  smallListDefault,
  smallListInitCapacity,
  smallListInitCapacity_Background1,
  smallListIsEmpty,
  smallListLen,
  smallListMut,
  smallListSlice,
  smallListSliceMut,
} from "../collections/index.ts";
import { VENDOR_PREFIX_NONE, VENDOR_PREFIX_WEBKIT, type VendorPrefix, vendorPrefixFromNameStr } from "./index.ts";
import { featureIsWebkitGradient } from "./prefixes.ts";
import type { Background } from "./properties/background.ts";
import type { TextShadow } from "./properties/text.ts";
import type { Targets } from "./targets.ts";
import {
  COLOR_FALLBACK_KIND_LAB,
  COLOR_FALLBACK_KIND_P3,
  COLOR_FALLBACK_KIND_RGB,
  type ColorFallbackKind,
  CssColorKind,
  cssColorDeepClone,
  cssColorGetNecessaryFallbacks,
  cssColorToLab,
  cssColorToP3,
  cssColorToRgb,
  internalBitFlagsDefault as valuesColorInternalBitFlagsDefault,
} from "./values/color.ts";
import {
  type Image,
  imageGetLegacyWebkit,
  imageGetNecessaryPrefixes,
  imageGetPrefixed,
  imageImageFallbackGetFallback,
  imageImageFallbackGetNecessaryFallbacks,
  imageImageFallbackWithImage,
} from "./values/image.ts";

export function getFallbacksImage(this_: Pinned<Records<Background>>, targets: Pinned<Targets>): Vec<Pinned<Records<Background>>> {
  // Determine what vendor prefixes and color fallbacks are needed.
  let prefixes: VendorPrefix = eInternalBitFlagsDefault();
  let fallbacks: ColorFallbackKind = eInternalBitFlagsDefault();
  const res = pinned(new Vec<Pinned<Records<Background>>>());
  for (const item of smallListSlice<Records<Background>, Background>(this_)) {
    const other = imageGetNecessaryPrefixes(item.getImage(), targets);
    prefixes |= other;
    const other2 = item.getNecessaryFallbacksTargets(targets);
    fallbacks |= other2;
  }
  // Get RGB fallbacks if needed.
  let rgb: Pinned<Records<Background>> | null;
  if ((fallbacks & COLOR_FALLBACK_KIND_RGB) === COLOR_FALLBACK_KIND_RGB) {
    const len = smallListLen(this_);
    const shallowClone = pinned(smallListInitCapacity_Background1(len));
    for (let i = 0; i < len; i++) {
      const outVal: Pinned<Background> = smallListMut(this_, i).getFallbackColorFallbackKind(COLOR_FALLBACK_KIND_RGB);
      smallListAppend(shallowClone, outVal);
    }
    rgb = shallowClone;
  } else {
    rgb = null;
  }
  // Prefixed properties only support RGB.
  const prefixImages: Pinned<Records<Background>> = rgb !== null ? rgb : this_;
  // Legacy -webkit-gradient()
  if (
    (prefixes & VENDOR_PREFIX_WEBKIT) === VENDOR_PREFIX_WEBKIT &&
    targets.browsers !== null &&
    featureIsWebkitGradient(targets.browsers)
  ) {
    const images = pinned(new Records<Background>(280));
    for (const prefixImage of smallListSlice<Records<Background>, Background>(prefixImages)) {
      const img = imageGetLegacyWebkit(prefixImage.getImage());
      if (img !== null) smallListAppend(images, pinned(prefixImage.withImageImage(img)));
    }
    if (!smallListIsEmpty(images)) res.push(images);
  }
  prefixHelper("webkit", prefixes, prefixImages, res);
  prefixHelper("moz", prefixes, prefixImages, res);
  prefixHelper("o", prefixes, prefixImages, res);
  if ((prefixes & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE) {
    if (rgb !== null) res.push(rgb);
    if ((fallbacks & COLOR_FALLBACK_KIND_P3) === COLOR_FALLBACK_KIND_P3) {
      const len = smallListLen(this_);
      const p3Images = pinned(smallListInitCapacity_Background1(len));
      for (let i = 0; i < len; i++) {
        const outVal: Pinned<Background> = smallListMut(this_, i).getFallbackColorFallbackKind(COLOR_FALLBACK_KIND_P3);
        smallListAppend(p3Images, outVal);
      }
      res.push(p3Images);
    }
    // Convert to lab if needed (e.g. if oklab is not supported but lab is).
    if ((fallbacks & COLOR_FALLBACK_KIND_LAB) === COLOR_FALLBACK_KIND_LAB) {
      for (const item of smallListSliceMut<Records<Background>, Background>(this_)) {
        const new_ = item.getFallbackColorFallbackKind(COLOR_FALLBACK_KIND_LAB);
        item.swapWith(new_);
      }
    }
  } else {
    const theLast = res.length > 0 ? res.pop() : null;
    if (theLast !== null) {
      // Prefixed property with no unprefixed version.
      // Replace self with the last prefixed version so that it doesn't
      // get duplicated when the caller pushes the original value.
      const old = pinned(this_.moved());
      this_.become(theLast);
    }
  }
  return res.moved();
}

export function getFallbacksImage_Image(this_: Pinned<Vec<Image>>, targets: Pinned<Targets>): Vec<Pinned<Vec<Image>>> {
  // Determine what vendor prefixes and color fallbacks are needed.
  let prefixes: VendorPrefix = eInternalBitFlagsDefault();
  let fallbacks: ColorFallbackKind = eInternalBitFlagsDefault();
  const res = pinned(new Vec<Pinned<Vec<Image>>>());
  for (const item of smallListSlice<Vec<Image>, Image>(this_)) {
    const other = imageGetNecessaryPrefixes(item, targets);
    prefixes |= other;
    const other2 = imageImageFallbackGetNecessaryFallbacks(item, targets);
    fallbacks |= other2;
  }
  // Get RGB fallbacks if needed.
  let rgb: Pinned<Vec<Image>> | null;
  if ((fallbacks & COLOR_FALLBACK_KIND_RGB) === COLOR_FALLBACK_KIND_RGB) {
    const len = smallListLen(this_);
    const shallowClone = pinned(smallListInitCapacity<Image>(len));
    for (let i = 0; i < len; i++) {
      const outVal = imageImageFallbackGetFallback(this_.room[i], COLOR_FALLBACK_KIND_RGB);
      smallListAppend(shallowClone, outVal);
    }
    rgb = shallowClone;
  } else {
    rgb = null;
  }
  // Prefixed properties only support RGB.
  const prefixImages: Pinned<Vec<Image>> = rgb !== null ? rgb : this_;
  // Legacy -webkit-gradient()
  if (
    (prefixes & VENDOR_PREFIX_WEBKIT) === VENDOR_PREFIX_WEBKIT &&
    targets.browsers !== null &&
    featureIsWebkitGradient(targets.browsers)
  ) {
    const images = pinned(smallListDefault<Image>());
    for (const prefixImage of smallListSlice<Vec<Image>, Image>(prefixImages)) {
      const img = imageGetLegacyWebkit(prefixImage);
      if (img !== null) smallListAppend(images, imageImageFallbackWithImage(prefixImage, img));
    }
    if (!smallListIsEmpty(images)) res.push(images);
  }
  prefixHelper_Image("webkit", prefixes, prefixImages, res);
  prefixHelper_Image("moz", prefixes, prefixImages, res);
  prefixHelper_Image("o", prefixes, prefixImages, res);
  if ((prefixes & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE) {
    if (rgb !== null) res.push(rgb);
    if ((fallbacks & COLOR_FALLBACK_KIND_P3) === COLOR_FALLBACK_KIND_P3) {
      const len = smallListLen(this_);
      const p3Images = pinned(smallListInitCapacity<Image>(len));
      for (let i = 0; i < len; i++) {
        const outVal = imageImageFallbackGetFallback(this_.room[i], COLOR_FALLBACK_KIND_P3);
        smallListAppend(p3Images, outVal);
      }
      res.push(p3Images);
    }
    // Convert to lab if needed (e.g. if oklab is not supported but lab is).
    if ((fallbacks & COLOR_FALLBACK_KIND_LAB) === COLOR_FALLBACK_KIND_LAB) {
      const mut = smallListSliceMut<Vec<Image>, Image>(this_);
      for (let i = 0; i < mut.length; i++) {
        // Prefixed property with no unprefixed version.
        // Replace self with the last prefixed version so that it doesn't
        // get duplicated when the caller pushes the original value.
        const new_ = imageImageFallbackGetFallback(mut[i], COLOR_FALLBACK_KIND_LAB);
        mut[i] = new_;
      }
    }
  } else {
    const theLast = res.length > 0 ? res.pop() : null;
    if (theLast !== null) this_.become(theLast);
  }
  return res.moved();
}

function prefixHelper(
  prefix: string,
  pfs: VendorPrefix,
  pfi: Pinned<Records<Background>>,
  r: Pinned<Vec<Pinned<Records<Background>>>>,
): void {
  const other = vendorPrefixFromNameStr(prefix);
  if ((pfs & other) === other) {
    const images = pinned(smallListInitCapacity_Background1(smallListLen(pfi)));
    const end = smallListLen(pfi);
    for (let i = 0; i < end; i++) {
      const in_ = smallListAt<Pinned<Background>, Records<Background>>(pfi, i);
      const image = imageGetPrefixed(in_.getImage(), vendorPrefixFromNameStr(prefix));
      smallListAppend(images, pinned(in_.withImageImage(image)));
    }
    r.push(images);
  }
}

function prefixHelper_Image(prefix: string, pfs: VendorPrefix, pfi: Pinned<Vec<Image>>, r: Pinned<Vec<Pinned<Vec<Image>>>>): void {
  const other = vendorPrefixFromNameStr(prefix);
  if ((pfs & other) === other) {
    const images = pinned(smallListInitCapacity<Image>(smallListLen(pfi)));
    const end = smallListLen(pfi);
    for (let i = 0; i < end; i++) {
      const in_ = smallListAt<Image>(pfi, i);
      const image = imageGetPrefixed(in_, vendorPrefixFromNameStr(prefix));
      smallListAppend(images, imageImageFallbackWithImage(in_, image));
    }
    r.push(images);
  }
}

export function getFallbacksTextShadow(this_: Pinned<Vec<TextShadow>>, targets: Pinned<Targets>): Vec<Pinned<Vec<TextShadow>>> {
  let fallbacks: ColorFallbackKind = valuesColorInternalBitFlagsDefault();
  for (const shadow of smallListSlice<Vec<TextShadow>, TextShadow>(this_)) {
    const other = cssColorGetNecessaryFallbacks(shadow.color, targets);
    fallbacks |= other;
  }
  const res = pinned(smallListDefault<Pinned<Vec<TextShadow>>>());
  if ((fallbacks & COLOR_FALLBACK_KIND_RGB) === COLOR_FALLBACK_KIND_RGB) {
    const rgb = pinned(smallListInitCapacity<TextShadow>(smallListLen(this_)));
    for (const shadow of smallListSlice<Vec<TextShadow>, TextShadow>(this_)) {
      let newShadow = shadow.clone();
      // dummy non-alloced color to avoid deep cloning the real one since we will replace it
      newShadow = newShadow.withColor({ kind: CssColorKind.CurrentColor });
      newShadow = newShadow.deepClone();
      const cssColor = cssColorToRgb(shadow.color);
      newShadow = newShadow.withColor(cssColor ?? cssColorDeepClone(shadow.color));
      smallListAppendAssumeCapacity(rgb, newShadow);
    }
    smallListAppend(res, rgb);
  }
  if ((fallbacks & COLOR_FALLBACK_KIND_P3) === COLOR_FALLBACK_KIND_P3) {
    const p = pinned(smallListInitCapacity<TextShadow>(smallListLen(this_)));
    for (const shadow of smallListSlice<Vec<TextShadow>, TextShadow>(this_)) {
      let newShadow = shadow.clone();
      // dummy non-alloced color to avoid deep cloning the real one since we will replace it
      newShadow = newShadow.withColor({ kind: CssColorKind.CurrentColor });
      newShadow = newShadow.deepClone();
      const p3 = cssColorToP3(shadow.color);
      newShadow = newShadow.withColor(p3 ?? cssColorDeepClone(shadow.color));
      smallListAppendAssumeCapacity(p, newShadow);
    }
    smallListAppend(res, p);
  }
  if ((fallbacks & COLOR_FALLBACK_KIND_LAB) === COLOR_FALLBACK_KIND_LAB) {
    const mut = smallListSliceMut<Vec<TextShadow>, TextShadow>(this_);
    for (let i = 0; i < mut.length; i++) {
      // old color dropped via replace
      const out = cssColorToLab(mut[i].color);
      if (out === null) continue;
      mut[i] = mut[i].withColor(out);
    }
  }
  return res.moved();
}

// From src/css/small_list.rs:
// The previous bespoke `Data`/`HeapData` union, `triple_mut`, `try_grow`,
// `grow_capacity`, manual `Drop`, and `SmallListIntoIter` (~800 lines of
// `unsafe`) were a direct port of servo/rust-smallvec; that loop is now closed
// back onto the upstream crate.
