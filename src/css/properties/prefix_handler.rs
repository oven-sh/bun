use crate as css;
use crate::css_properties::custom::{CustomProperty, CustomPropertyName, UnparsedProperty};
use crate::css_properties::{Property, PropertyIdTag};
use crate::generics::{DeepClone as _, IsCompatible as _};
use bun_alloc::ArenaVecExt as _;
use bun_sort::SortByNumber;

/// *NOTE* The struct field names must match their corresponding variants in `Property`!
#[derive(Default)]
pub struct FallbackHandler {
    color: Written,
    text_shadow: Written,
    overridden: Vec<usize>,
}

/// For a property that no handler takes. `added`: whether the call before added fallbacks.
pub(crate) fn push_with_color_fallbacks<'bump>(
    mut property: Property<'bump>,
    dest: &mut css::DeclarationList<'bump>,
    targets: &css::targets::Targets,
    added: &mut bool,
) {
    let property_id = property.property_id();
    let author_wrote_fallback = !*added
        && dest
            .last()
            .is_some_and(|last| last.property_id() == property_id);
    if targets.browsers.is_none() || author_wrote_fallback {
        return dest.push(property);
    }

    let len = dest.len();
    let arena = dest.bump();
    match &mut property {
        Property::Outline(outline) => {
            let fallbacks = outline.get_fallbacks(arena, targets);
            dest.extend(fallbacks.into_iter().map(Property::Outline));
        }
        Property::OutlineColor(color) => {
            let fallbacks = color.get_fallbacks(arena, targets);
            dest.extend(fallbacks.into_iter().map(Property::OutlineColor));
        }
        Property::TextDecorationColor((color, prefix)) => {
            for fallback in color.get_fallbacks(arena, targets) {
                dest.push(Property::TextDecorationColor((fallback, *prefix)));
            }
        }
        Property::TextEmphasisColor((color, prefix)) => {
            for fallback in color.get_fallbacks(arena, targets) {
                dest.push(Property::TextEmphasisColor((fallback, *prefix)));
            }
        }
        // A browser keeps a value with `var()` whatever its colors are, so it reads only the last one.
        Property::Custom(CustomProperty {
            name: name @ CustomPropertyName::Unknown(_),
            value,
        }) if !value.has_var_or_env() => {
            let name = *name;
            for next in value.get_fallbacks(arena, targets).into_iter().flatten() {
                let value = core::mem::replace(value, next);
                dest.push(Property::Custom(CustomProperty { name, value }));
            }
        }
        _ => {}
    }
    *added = dest.len() > len;
    dest.push(property);
}

/// The indices of the declarations of one property.
#[derive(Default)]
struct Written {
    last: Option<usize>,
    fallbacks: Vec<usize>,
}

impl Written {
    fn push(&mut self, index: usize) {
        self.fallbacks.extend(self.last.replace(index));
    }
}

impl FallbackHandler {
    pub(crate) fn handle_property<'bump>(
        &mut self,
        property: &Property<'bump>,
        dest: &mut css::DeclarationList<'bump>,
        context: &mut css::PropertyHandlerContext<'_, 'bump>,
    ) -> bool {
        // Each (field, Property variant, has_vendor_prefix) pair is expanded via macro.

        let arena = dest.bump();
        let overridden = &mut self.overridden;

        // Each (field, Property variant) pair is expanded via a macro that
        // takes per-type closures for `DeepClone`/`IsCompatible`/`get_fallbacks`,
        // letting each payload type use its own inherent methods.
        macro_rules! handle_unprefixed {
            (
                $self_field:ident,
                $Variant:ident,
                deep_clone = $dc:expr,
                fallbacks  = $fb:expr,
                is_compat  = $ic:expr
            ) => {
                if let Property::$Variant(payload) = property {
                    let mut val = ($dc)(payload, arena);

                    if $self_field.last.is_none() {
                        let start = dest.len();
                        // `has_fallbacks` is only consulted in the vendor-prefixed branch.
                        ($fb)(&mut val, arena, &context.targets, dest);
                        $self_field.fallbacks.extend(start..dest.len());
                    }

                    if $self_field.last.is_none()
                        || (context.targets.browsers.as_ref())
                            .is_some_and(|browsers| !($ic)(&val, browsers))
                    {
                        $self_field.push(dest.len());
                        dest.push(Property::$Variant(val));
                    } else if let Some(index) = $self_field.last {
                        overridden.append(&mut $self_field.fallbacks);
                        context.move_unparsed_fallbacks(dest.len(), index);
                        dest[index] = Property::$Variant(val);
                    } else {
                        // val dropped — Drop handles cleanup
                        drop(val);
                    }

                    return true;
                }
            };
        }

        // Reshaped for borrowck — pre-borrow each self.<field> as &mut so the
        // macro body can both read and assign it without re-borrowing `self`.
        let color = &mut self.color;
        let text_shadow = &mut self.text_shadow;

        // PropertyIdTag::Color has no vendor prefix.
        handle_unprefixed!(
            color,
            Color,
            deep_clone = |c: &css::css_values::color::CssColor, a| c.deep_clone(a),
            fallbacks = |v: &mut css::css_values::color::CssColor,
                         a: &bun_alloc::Arena,
                         t,
                         d: &mut css::DeclarationList| {
                let fbs = v.get_fallbacks(a, t);
                for fb in fbs.to_owned_slice().into_vec() {
                    d.push(Property::Color(fb));
                }
            },
            is_compat = |v: &css::css_values::color::CssColor, b| v.is_compatible(b)
        );
        // PropertyIdTag::TextShadow has no vendor prefix.
        handle_unprefixed!(
            text_shadow,
            TextShadow,
            deep_clone =
                |l: &css::SmallList<css::css_properties::text::TextShadow, 1>, a| l.deep_clone(a),
            fallbacks = |v: &mut css::SmallList<css::css_properties::text::TextShadow, 1>,
                         a: &bun_alloc::Arena,
                         t,
                         d: &mut css::DeclarationList| {
                for fb in css::small_list::get_fallbacks_text_shadow(v, a, t)
                    .to_owned_slice()
                    .into_vec()
                {
                    d.push(Property::TextShadow(fb));
                }
            },
            is_compat = |v: &css::SmallList<css::css_properties::text::TextShadow, 1>, b| v
                .is_compatible(b)
        );

        if let Property::Unparsed(val) = property {
            let val: &UnparsedProperty = val;
            let (mut unparsed, written): (UnparsedProperty, &mut Written) = 'unparsed_and_index: {
                macro_rules! match_unparsed_unprefixed {
                    ($self_field:ident, $Variant:ident) => {
                        if val.property_id.tag() == PropertyIdTag::$Variant {
                            let newval = val.deep_clone(arena);
                            break 'unparsed_and_index (newval, $self_field);
                        }
                    };
                }

                match_unparsed_unprefixed!(color, Color);
                match_unparsed_unprefixed!(text_shadow, TextShadow);

                return false;
            };

            context.add_unparsed_fallbacks(arena, &mut unparsed, dest.len());
            let is_always_valid = unparsed.is_always_valid();
            let unparsed = Property::Unparsed(unparsed);
            if is_always_valid {
                overridden.append(&mut written.fallbacks);
            }
            if let Some(i) = written
                .last
                .filter(|&i| is_always_valid || dest[i].eql(&unparsed))
            {
                context.move_unparsed_fallbacks(dest.len(), i);
                dest[i] = unparsed;
            } else {
                written.push(dest.len());
                dest.push(unparsed);
            }

            return true;
        }

        false
    }

    pub(crate) fn finalize(
        &mut self,
        _dest: &mut css::DeclarationList,
        _context: &mut css::PropertyHandlerContext,
    ) {
        self.color = Written::default();
        self.text_shadow = Written::default();
    }

    /// Runs last, because it moves the declarations to other indices.
    pub(crate) fn remove_overridden(&mut self, declarations: &mut css::DeclarationList) {
        if self.overridden.is_empty() {
            return;
        }
        self.overridden.sort_numbers();
        let mut overridden = self.overridden.drain(..).peekable();
        let mut index = 0;
        declarations.retain(|_| {
            let keep = overridden.next_if_eq(&index).is_none();
            index += 1;
            keep
        });
    }
}
