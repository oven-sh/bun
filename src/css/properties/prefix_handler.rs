use crate as css;
use crate::css_properties::custom::UnparsedProperty;
use crate::css_properties::{Property, PropertyIdTag};
use crate::generics::{DeepClone as _, IsCompatible as _};
use bun_alloc::ArenaVecExt as _;
use bun_sort::SortByNumber;

/// *NOTE* The struct field names must match their corresponding variants in `Property`!
#[derive(Default)]
pub struct FallbackHandler {
    color: Written,
    text_shadow: Written,
    filter: Written,
    backdrop_filter: Written,
    overridden: Vec<usize>,
    // The remaining fallback fields are not implemented yet.
    // fill: Option<usize>,
    // stroke: Option<usize>,
    // caret_color: Option<usize>,
    // caret: Option<usize>,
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
        // Like `handle_unprefixed!`, plus the vendor prefix: the value's prefixes are
        // widened for the targets, and once color fallbacks were emitted the
        // unprefixed property is the only one the lowered value goes out under.
        macro_rules! handle_prefixed {
            ($self_field:ident, $Variant:ident, $feature:ident) => {
                if let Property::$Variant((payload, prefix)) = property {
                    let mut val = payload.deep_clone(arena);
                    let mut prefix = context
                        .targets
                        .prefixes(*prefix, css::prefixes::Feature::$feature);

                    // Fallbacks are generated only when no earlier declaration of this
                    // property exists, typed or unparsed (`var()`). An earlier one is the
                    // author's own fallback: generating one after it would override it in
                    // every browser without the newer color (lightningcss#109).
                    if $self_field.last.is_none() {
                        let fallbacks = val.get_fallbacks(arena, &context.targets);
                        let has_fallbacks = fallbacks.len() > 0;
                        for fb in fallbacks.to_owned_slice().into_vec() {
                            dest.push(Property::$Variant((fb, prefix)));
                        }
                        if has_fallbacks && prefix.contains(css::VendorPrefix::NONE) {
                            prefix = css::VendorPrefix::NONE;
                        }
                    }

                    if $self_field.last.is_none()
                        || (context.targets.browsers.as_ref())
                            .is_some_and(|browsers| !val.is_compatible(browsers))
                    {
                        $self_field.push(dest.len());
                        dest.push(Property::$Variant((val, prefix)));
                    } else if let Some(index) = $self_field.last {
                        // Overwrite only what the new declaration covers. Otherwise
                        // `filter: x; -webkit-filter: y` would erase the unprefixed
                        // `filter: x` that browsers without `-webkit-filter` read.
                        let kept = match &dest[index] {
                            Property::$Variant((old, old_prefix))
                                if !prefix.contains(*old_prefix) =>
                            {
                                if old.eql(&val) {
                                    Some(old_prefix.union(prefix))
                                } else {
                                    None
                                }
                            }
                            // A `var()` value can't be compared with a typed one.
                            Property::Unparsed(old)
                                if !prefix.contains(old.property_id.prefix()) =>
                            {
                                None
                            }
                            _ => Some(prefix),
                        };
                        match kept {
                            Some(prefix) => {
                                context.move_unparsed_fallbacks(dest.len(), index);
                                dest[index] = Property::$Variant((val, prefix));
                            }
                            None => {
                                $self_field.push(dest.len());
                                dest.push(Property::$Variant((val, prefix)));
                            }
                        }
                    }

                    return true;
                }
            };
        }

        let color = &mut self.color;
        let text_shadow = &mut self.text_shadow;
        let filter = &mut self.filter;
        let backdrop_filter = &mut self.backdrop_filter;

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
        handle_prefixed!(filter, Filter, Filter);
        handle_prefixed!(backdrop_filter, BackdropFilter, BackdropFilter);

        if let Property::Unparsed(val) = property {
            let val: &UnparsedProperty = val;
            // `filter` and `backdrop-filter` were never tracked before they were typed,
            // so an earlier declaration survived an unparsed `filter: var(--x)`. Keep it:
            // a target without custom properties drops the `var()` one and reads it.
            let (mut unparsed, written, keep_earlier): (UnparsedProperty, &mut Written, bool) = 'unparsed_and_index: {
                macro_rules! match_unparsed_unprefixed {
                    ($self_field:ident, $Variant:ident) => {
                        if val.property_id.tag() == PropertyIdTag::$Variant {
                            let newval = val.deep_clone(arena);
                            break 'unparsed_and_index (newval, $self_field, false);
                        }
                    };
                }

                macro_rules! match_unparsed_prefixed {
                    ($self_field:ident, $Variant:ident, $feature:ident) => {
                        if val.property_id.tag() == PropertyIdTag::$Variant {
                            let newval =
                                if val.property_id.prefix().contains(css::VendorPrefix::NONE) {
                                    val.get_prefixed(
                                        arena,
                                        &context.targets,
                                        css::prefixes::Feature::$feature,
                                    )
                                } else {
                                    val.deep_clone(arena)
                                };
                            break 'unparsed_and_index (newval, $self_field, true);
                        }
                    };
                }

                match_unparsed_unprefixed!(color, Color);
                match_unparsed_unprefixed!(text_shadow, TextShadow);
                match_unparsed_prefixed!(filter, Filter, Filter);
                match_unparsed_prefixed!(backdrop_filter, BackdropFilter, BackdropFilter);

                return false;
            };

            context.add_unparsed_fallbacks(arena, &mut unparsed, dest.len());
            let replaces_earlier = !keep_earlier && unparsed.is_always_valid();
            let unparsed = Property::Unparsed(unparsed);
            if replaces_earlier {
                overridden.append(&mut written.fallbacks);
            }
            if let Some(i) = written
                .last
                .filter(|&i| replaces_earlier || dest[i].eql(&unparsed))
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
        self.filter = Written::default();
        self.backdrop_filter = Written::default();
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
