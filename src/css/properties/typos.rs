/// The known property that `name` is, but for one missing, wrong or misplaced character.
pub(crate) fn maybe_correct_declaration_typo(name: &[u8]) -> Option<&'static str> {
    let name = name.to_ascii_lowercase();
    let is_known = |name: &[u8]| {
        (KNOWN_DECLARATIONS.binary_search_by(|known| known.as_bytes().cmp(name))).is_ok()
    };
    if name.starts_with(b"-") || is_known(&name) {
        return None;
    }
    (KNOWN_DECLARATIONS.iter().copied())
        .filter(|known| known.len() == name.len() || known.len() == name.len() + 1)
        .find(|known| known.len() > 3 && is_typo_of(&name, known.as_bytes()))
}

fn is_typo_of(mut typo: &[u8], mut correct: &[u8]) -> bool {
    while let ([a, typo_rest @ ..], [b, rest @ ..]) = (typo, correct)
        && a == b
    {
        (typo, correct) = (typo_rest, rest);
    }
    while let ([typo_rest @ .., a], [rest @ .., b]) = (typo, correct)
        && a == b
    {
        (typo, correct) = (typo_rest, rest);
    }
    let is_shifted = |a: &[u8], b: &[u8]| matches!((a, b), ([_, a @ ..], [b @ .., _]) if a == b);
    matches!((typo, correct), ([], [_])) || is_shifted(typo, correct) || is_shifted(correct, typo)
}

/// Sorted. From esbuild's `css_decl_table.go`: `PropertyId` only has the properties with a type.
#[rustfmt::skip]
static KNOWN_DECLARATIONS: &[&str] = &[
    "align-content", "align-items", "align-self", "alignment-baseline", "all", "animation",
    "animation-delay", "animation-direction", "animation-duration", "animation-fill-mode",
    "animation-iteration-count", "animation-name", "animation-play-state",
    "animation-timing-function", "appearance", "backdrop-filter", "backface-visibility",
    "background", "background-attachment", "background-clip", "background-color",
    "background-image", "background-origin", "background-position", "background-position-x",
    "background-position-y", "background-repeat", "background-size", "baseline-shift", "block-size",
    "border", "border-block-end", "border-block-end-color", "border-block-end-style",
    "border-block-end-width", "border-block-start", "border-block-start-color",
    "border-block-start-style", "border-block-start-width", "border-bottom", "border-bottom-color",
    "border-bottom-left-radius", "border-bottom-right-radius", "border-bottom-style",
    "border-bottom-width", "border-collapse", "border-color", "border-image", "border-image-outset",
    "border-image-repeat", "border-image-slice", "border-image-source", "border-image-width",
    "border-inline-end", "border-inline-end-color", "border-inline-end-style",
    "border-inline-end-width", "border-inline-start", "border-inline-start-color",
    "border-inline-start-style", "border-inline-start-width", "border-left", "border-left-color",
    "border-left-style", "border-left-width", "border-radius", "border-right", "border-right-color",
    "border-right-style", "border-right-width", "border-spacing", "border-style", "border-top",
    "border-top-color", "border-top-left-radius", "border-top-right-radius", "border-top-style",
    "border-top-width", "border-width", "bottom", "box-decoration-break", "box-shadow",
    "box-sizing", "break-after", "break-before", "break-inside", "caption-side", "caret-color",
    "clear", "clip", "clip-path", "clip-rule", "color", "color-interpolation",
    "color-interpolation-filters", "column-count", "column-fill", "column-gap", "column-rule",
    "column-rule-color", "column-rule-style", "column-rule-width", "column-span", "column-width",
    "columns", "composes", "container", "container-name", "container-type", "content",
    "counter-increment", "counter-reset", "css-float", "css-text", "cursor", "direction", "display",
    "dominant-baseline", "empty-cells", "fill", "fill-opacity", "fill-rule", "filter", "flex",
    "flex-basis", "flex-direction", "flex-flow", "flex-grow", "flex-shrink", "flex-wrap", "float",
    "flood-color", "flood-opacity", "font", "font-family", "font-feature-settings", "font-kerning",
    "font-size", "font-size-adjust", "font-stretch", "font-style", "font-synthesis", "font-variant",
    "font-variant-caps", "font-variant-east-asian", "font-variant-ligatures",
    "font-variant-numeric", "font-variant-position", "font-weight", "gap",
    "glyph-orientation-vertical", "grid", "grid-area", "grid-auto-columns", "grid-auto-flow",
    "grid-auto-rows", "grid-column", "grid-column-end", "grid-column-gap", "grid-column-start",
    "grid-gap", "grid-row", "grid-row-end", "grid-row-gap", "grid-row-start", "grid-template",
    "grid-template-areas", "grid-template-columns", "grid-template-rows", "height", "hyphens",
    "image-orientation", "image-rendering", "initial-letter", "inline-size", "inset",
    "justify-content", "justify-items", "justify-self", "left", "letter-spacing", "lighting-color",
    "line-break", "line-height", "list-style", "list-style-image", "list-style-position",
    "list-style-type", "margin", "margin-block-end", "margin-block-start", "margin-bottom",
    "margin-inline-end", "margin-inline-start", "margin-left", "margin-right", "margin-top",
    "marker", "marker-end", "marker-mid", "marker-start", "mask", "mask-composite", "mask-image",
    "mask-origin", "mask-position", "mask-repeat", "mask-size", "mask-type", "max-block-size",
    "max-height", "max-inline-size", "max-width", "min-block-size", "min-height", "min-inline-size",
    "min-width", "object-fit", "object-position", "opacity", "order", "orphans", "outline",
    "outline-color", "outline-offset", "outline-style", "outline-width", "overflow",
    "overflow-anchor", "overflow-wrap", "overflow-x", "overflow-y", "overscroll-behavior",
    "overscroll-behavior-block", "overscroll-behavior-inline", "overscroll-behavior-x",
    "overscroll-behavior-y", "padding", "padding-block-end", "padding-block-start",
    "padding-bottom", "padding-inline-end", "padding-inline-start", "padding-left", "padding-right",
    "padding-top", "page-break-after", "page-break-before", "page-break-inside", "paint-order",
    "perspective", "perspective-origin", "place-content", "place-items", "place-self",
    "pointer-events", "position", "print-color-adjust", "quotes", "resize", "right", "rotate",
    "row-gap", "ruby-align", "ruby-position", "scale", "scroll-behavior", "shape-rendering",
    "stop-color", "stop-opacity", "stroke", "stroke-dasharray", "stroke-dashoffset",
    "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-opacity", "stroke-width",
    "tab-size", "table-layout", "text-align", "text-align-last", "text-anchor",
    "text-combine-upright", "text-decoration", "text-decoration-color", "text-decoration-line",
    "text-decoration-skip", "text-decoration-style", "text-emphasis", "text-emphasis-color",
    "text-emphasis-position", "text-emphasis-style", "text-indent", "text-justify",
    "text-orientation", "text-overflow", "text-rendering", "text-shadow", "text-size-adjust",
    "text-transform", "text-underline-position", "top", "touch-action", "transform",
    "transform-box", "transform-origin", "transform-style", "transition", "transition-delay",
    "transition-duration", "transition-property", "transition-timing-function", "translate",
    "unicode-bidi", "user-select", "vertical-align", "visibility", "white-space", "widows", "width",
    "will-change", "word-break", "word-spacing", "word-wrap", "writing-mode", "z-index", "zoom",
];
