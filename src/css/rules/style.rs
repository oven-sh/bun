use crate as css;
use crate::css_rules::{CssRule, CssRuleList, Location, MinifyContext, StyleContext};
use crate::declaration::{DeclarationBlock, DeclarationList};
use crate::error::MinifyErr;
use crate::selectors::selector;
use crate::{PrintErr, Printer, VendorPrefix};

// `StyleRule` is generic over the custom at-rule type `R`.
pub struct StyleRule<'bump, R> {
    /// The selectors for the style rule.
    pub(crate) selectors: selector::parser::SelectorList<'bump>,
    /// A vendor prefix override, used during selector printing.
    pub(crate) vendor_prefix: VendorPrefix,
    /// The declarations within the style rule.
    pub(crate) declarations: DeclarationBlock<'bump>,
    /// Nested rules within the style rule.
    pub(crate) rules: CssRuleList<'bump, R>,
    /// The location of the rule in the source file.
    pub(crate) loc: Location,
}

impl<R> StyleRule<'_, R> {
    /// Returns whether the rule is empty.
    pub(crate) fn is_empty(&self) -> bool {
        self.selectors.v.is_empty() || (self.declarations.is_empty() && self.rules.v.len() == 0)
    }
}

// ─── behavior bodies ──────────────────────────────────────────────────────
impl<'bump, R> StyleRule<'bump, R> {
    /// Returns a hash of this rule for use when deduplicating.
    /// Includes the selectors and properties.
    pub(crate) fn hash_key(&self) -> u64 {
        // Wyhash seeded with 0 — same algorithm as bun.hash
        let mut hasher = bun_wyhash::Wyhash::init(0);
        self.selectors.hash(&mut hasher);
        // `hasher` would copy each of these small writes to a buffer first.
        let block = &self.declarations;
        let declarations = block
            .declarations
            .iter()
            .chain(block.important_declarations.iter());
        declarations.fold(hasher.final_(), |hash, decl| {
            let property = match decl.property_id() {
                css::css_parser::PropertyId::Custom(name) => bun_wyhash::hash(name.as_str()),
                id => id.tag() as u64,
            };
            (hash.rotate_left(5) ^ property).wrapping_mul(0x9E37_79B9_7F4A_7C15)
        })
    }

    pub(crate) fn update_prefix(&mut self, context: &mut MinifyContext<'_, '_>) {
        if context.targets.should_compile_selectors() {
            self.vendor_prefix =
                selector::downlevel_selectors(self.selectors.v.slice_mut(), context.targets);
        }
    }

    pub(crate) fn is_compatible(&self, targets: &css::targets::Targets) -> bool {
        selector::is_compatible(self.selectors.v.slice(), targets)
    }

    /// The `&` of a nested rule compiles to `:is(list)`, which cannot hold a pseudo-element. This
    /// moves the nested rules to one rule per selector that has one, and one rule for the others.
    pub(crate) fn split_nested_rules_by_selector(
        &mut self,
        context: &mut MinifyContext<'_, 'bump>,
    ) -> Vec<Self>
    where
        R: css::generics::DeepClone<'bump>,
    {
        let selectors = self.selectors.v.slice();
        if selectors.len() < 2
            || !context.targets.should_compile_same(css::Feature::Nesting)
            || !selectors.iter().any(|one| one.has_pseudo_element())
            || !self.rules.has_style_rule()
        {
            return Vec::new();
        }

        let (alone, together): (Vec<_>, Vec<_>) =
            selectors.iter().partition(|one| one.has_pseudo_element());
        let rules = core::mem::take(&mut self.rules);
        together
            .chunks(usize::MAX)
            .chain(alone.chunks(1))
            .map(|group| {
                let mut rule = Self {
                    selectors: selector::parser::SelectorList {
                        v: group.iter().map(|one| one.deep_clone()).collect(),
                    },
                    vendor_prefix: VendorPrefix::empty(),
                    declarations: DeclarationBlock::new_in(context.arena),
                    rules: rules.deep_clone(context.arena),
                    loc: self.loc,
                };
                rule.update_prefix(context);
                rule
            })
            .collect()
    }
}

// ─── to_css ───────────────────────────────────────────────────────────────

/// Maximum number of bytes the per-vendor-prefix serialization may emit from
/// duplicate passes across a whole stylesheet.
///
/// When the targets need a vendor prefix for a selector, `StyleRule::to_css`
/// serializes the rule once per prefix, and every pass after the first
/// re-serializes the rule's whole body — declarations, nested rules, and
/// everything under them. Nesting such rules repeats that body once per prefix
/// at every level, so the output grows by (prefix count)^depth. The bytes
/// emitted by each duplicate pass are measured and bounded, so a few kilobytes
/// of deeply nested input cannot expand into gigabytes — whatever the
/// duplicated payload is (nested rules, a large declaration block, etc.). Real
/// stylesheets repeat only a little output across prefixes; anything past this
/// limit is a runaway expansion, so bail out with an error instead of
/// allocating gigabytes. Complements `MAX_NESTING_EXPANSIONS`
/// (`selectors/selector.rs`) and `MAX_SELECTOR_EXPANSION` (`rules/mod.rs`).
const MAX_PREFIX_EXPANSION_BYTES: usize = 64 << 20;

impl<'bump, R> StyleRule<'bump, R> {
    pub fn to_css(
        &self,
        dest: &mut Printer,
        ctx: Option<&StyleContext<'_, 'bump>>,
    ) -> Result<(), PrintErr> {
        if self.vendor_prefix.is_empty() {
            self.to_css_base(dest, ctx, true)?;
        } else {
            let mut first_rule = true;
            let mut emitted_first_pass = false;
            let mut remaining_prefixes = self.vendor_prefix;
            // `inline for (css.VendorPrefix.FIELDS) |field|` — iterate the bool fields of the
            // packed struct in declared order. In Rust the bitflags type exposes the same
            // ordered single-bit table directly.
            for &prefix in VendorPrefix::FIELDS {
                if self.vendor_prefix.contains(prefix) {
                    remaining_prefixes.remove(prefix);
                    if !first_rule {
                        if !dest.minify {
                            dest.write_char(b'\n')?; // no indent
                        }
                        dest.newline()?;
                    }

                    dest.vendor_prefix = prefix;
                    let (line, col) = (dest.line, dest.col);
                    // The first prefix pass is the original; every later pass
                    // re-serializes the same body (declarations + nested rules),
                    // so its output is a duplicate produced by the fan-out.
                    // Measure how much it emits and charge it against the
                    // expansion-byte budget so nesting fanning-out rules can't
                    // expand a few kilobytes into gigabytes. The first pass
                    // (and a single-prefix rule, which has no later pass) does
                    // not charge; a flat multi-prefix rule's later passes do,
                    // but without nesting to compound them that stays linear.
                    let is_duplicate_pass = emitted_first_pass;
                    let bytes_before = if is_duplicate_pass {
                        dest.bytes_written()
                    } else {
                        0
                    };
                    self.to_css_base(dest, ctx, remaining_prefixes.is_empty())?;
                    if is_duplicate_pass {
                        let emitted = dest.bytes_written().saturating_sub(bytes_before);
                        dest.prefix_expansion_bytes =
                            dest.prefix_expansion_bytes.saturating_add(emitted);
                        if dest.prefix_expansion_bytes > MAX_PREFIX_EXPANSION_BYTES {
                            return dest.new_error(
                                css::error::PrinterErrorKind::maximum_vendor_prefix_expansion,
                            );
                        }
                    }
                    // A non-final pass emits nothing when the rule has no
                    // declarations of its own and all of its nested rules are
                    // deferred to the final pass; don't write a separator
                    // after such a pass.
                    if dest.line != line || dest.col != col {
                        first_rule = false;
                        emitted_first_pass = true;
                    }
                }
            }

            dest.vendor_prefix = VendorPrefix::empty();
        }
        Ok(())
    }

    fn to_css_base(
        &self,
        dest: &mut Printer,
        ctx: Option<&StyleContext<'_, 'bump>>,
        is_final_prefix_pass: bool,
    ) -> Result<(), PrintErr> {
        use css::properties::Property;

        // If supported, or there are no targets, preserve nesting. Otherwise, write nested rules after parent.
        // A browser with `@scope` has nesting, and there `&` also stands for the implied `:scope`.
        let supports_nesting = self.rules.v.len() == 0
            || dest.in_scope_rule
            || !css::targets::Targets::should_compile_same(&dest.targets, css::Feature::Nesting);

        let len =
            self.declarations.declarations.len() + self.declarations.important_declarations.len();
        let has_declarations = supports_nesting || len > 0 || self.rules.v.len() == 0;

        if has_declarations {
            dest.add_mapping(self.loc);
            // Each rule prelude gets its own budget for `&` substitutions when
            // compiling nesting (see `serialize::serialize_nesting`).
            dest.nesting_expansions = 0;
            selector::serialize::serialize_selector_list(
                self.selectors.v.slice(),
                dest,
                ctx,
                false,
            )?;
            dest.whitespace()?;
            dest.write_char(b'{')?;
            dest.indent();

            let mut i: usize = 0;
            // A pair of (slice, important) tuples; declarations first, then
            // important declarations.
            let decls_groups: [(&[Property], bool); 2] = [
                (self.declarations.declarations.as_slice(), false),
                (self.declarations.important_declarations.as_slice(), true),
            ];
            for (decls, important) in decls_groups {
                for decl in decls {
                    // The parser checked it and recorded it in `StyleSheet::composes`.
                    if matches!(decl, Property::Composes(_)) {
                        continue;
                    }

                    dest.newline()?;
                    decl.to_css(dest, important)?;
                    if i != len - 1 || !dest.minify || (supports_nesting && self.rules.v.len() > 0)
                    {
                        dest.write_char(b';')?;
                    }

                    i += 1;
                }
            }
        }

        fn helpers_newline<R>(
            self_: &StyleRule<R>,
            d: &mut Printer,
            supports_nesting2: bool,
            len1: usize,
        ) -> Result<(), PrintErr> {
            if !d.minify && (supports_nesting2 || len1 > 0) && self_.rules.v.len() > 0 {
                if len1 > 0 {
                    d.write_char(b'\n')?;
                }
                d.newline()?;
            }
            Ok(())
        }

        fn helpers_end(d: &mut Printer, has_decls: bool) -> Result<(), PrintErr> {
            if has_decls {
                d.dedent();
                d.newline()?;
                d.write_char(b'}')?;
            }
            Ok(())
        }

        // Write nested rules after the parent.
        if supports_nesting {
            helpers_newline(self, dest, supports_nesting, len)?;
            let features = (dest.targets.include, dest.targets.exclude);
            dest.targets.include.remove(css::Features::NESTING);
            dest.targets.exclude.insert(css::Features::NESTING);
            let result = self.rules.to_css(dest, ctx);
            (dest.targets.include, dest.targets.exclude) = features;
            result?;
            dest.pending_semicolon = false;
            helpers_end(dest, has_declarations)?;
        } else {
            // This rule is serialized once per vendor prefix, and each pass
            // re-serializes the nested rules. Nested style rules that carry
            // their own vendor prefixes override `dest.vendor_prefix`, so they
            // produce identical output in every pass; mark non-final passes so
            // they are skipped and emitted only in the final pass. Otherwise
            // they would be duplicated once per ancestor prefix, which grows
            // exponentially with nesting depth.
            let saved_skip = dest.skip_prefixed_nested_rules;
            let skip_prefixed_nested = saved_skip || !is_final_prefix_pass;
            // Whether any nested rule is emitted in this pass; if not, don't
            // write the separator between the declarations and the nested
            // rules (nothing would follow it).
            let has_nested_output = !skip_prefixed_nested
                || self.rules.v.iter().any(|rule| {
                    !matches!(rule, CssRule::Ignored) && !rule.is_deferred_to_final_prefix_pass()
                });

            helpers_end(dest, has_declarations)?;
            if has_nested_output {
                helpers_newline(self, dest, supports_nesting, len)?;
            }
            dest.skip_prefixed_nested_rules = skip_prefixed_nested;
            let nested = StyleContext {
                selectors: &self.selectors,
                parent: ctx,
                vendor_prefix: dest.vendor_prefix,
            };
            let result = self.rules.to_css(dest, Some(&nested));
            dest.skip_prefixed_nested_rules = saved_skip;
            result?;
        }
        Ok(())
    }
}

impl<'bump, R> StyleRule<'bump, R> {
    pub(crate) fn minify(
        &mut self,
        context: &mut MinifyContext<'_, 'bump>,
        parent_is_unused: bool,
    ) -> Result<bool, MinifyErr>
    where
        R: css::generics::DeepClone<'bump>,
    {
        use css::context::DeclarationContext;

        let mut unused = false;
        if context.unused_symbols.count() > 0 {
            if selector::is_unused(
                self.selectors.v.slice(),
                context.unused_symbols,
                &context.extra.symbols,
                parent_is_unused,
            ) {
                if self.rules.v.len() == 0 {
                    return Ok(true);
                }

                self.declarations.declarations.clear();
                self.declarations.important_declarations.clear();
                unused = true;
            }
        }

        self.charge_selector_expansion(context)?;

        // TODO: this
        // let pure_css_modules = context.pure_css_modules;
        // if context.pure_css_modules {
        //   if !self.selectors.0.iter().all(is_pure_css_modules_selector) {
        //     return Err(MinifyError {
        //       kind: crate::error::MinifyErrorKind::ImpureCSSModuleSelector,
        //       loc: self.loc,
        //     });
        //   }
        //
        //   // Parent rule contained id or class, so child rules don't need to.
        //   context.pure_css_modules = false;
        // }

        context.handler_context.context = DeclarationContext::StyleRule;
        self.declarations.minify(
            context.handler,
            context.important_handler,
            &mut context.handler_context,
        );
        context.handler_context.context = DeclarationContext::None;

        if self.rules.v.len() > 0 {
            self.minify_nested_rules(context, unused)?;
            if unused && self.rules.v.len() == 0 {
                return Ok(true);
            }
        }

        Ok(false)
    }

    /// Charge this rule's selectors against the selector-expansion budget.
    ///
    /// Compiling the enclosing nesting away for the targets repeats this rule's
    /// selectors once per combination of the enclosing style rules' selectors.
    /// That expansion is multiplicative across nesting levels, so bound it —
    /// otherwise a few hundred bytes of deeply nested multi-selector rules
    /// expand into gigabytes of cloned rules and output. See
    /// [`css_rules::MAX_SELECTOR_EXPANSION`](super::MAX_SELECTOR_EXPANSION).
    pub(crate) fn charge_selector_expansion(
        &self,
        context: &mut MinifyContext<'_, '_>,
    ) -> Result<(), MinifyErr> {
        context.charge_selector_expansion(self.selectors.v.len(), self.loc)
    }

    /// Minify this rule's nested rules, bumping the selector-expansion
    /// multiplier by this rule's selector count first (and restoring it after)
    /// so the nested rules are charged for the combinations they expand into.
    pub(crate) fn minify_nested_rules(
        &mut self,
        context: &mut MinifyContext<'_, 'bump>,
        parent_is_unused: bool,
    ) -> Result<(), MinifyErr>
    where
        R: css::generics::DeepClone<'bump>,
    {
        use css::context::{DeclarationContext, PropertyHandlerContext};

        let saved_expansion_multiplier = context.selector_expansion_multiplier;
        if context.targets.should_compile_same(css::Feature::Nesting) {
            context.selector_expansion_multiplier = context
                .selector_expansion_multiplier
                .saturating_mul(self.selectors.v.len().max(1));
        }

        let mut handler_context = context.handler_context.child(DeclarationContext::StyleRule);
        core::mem::swap::<PropertyHandlerContext>(
            &mut context.handler_context,
            &mut handler_context,
        );
        // After the swap `handler_context` is this rule's own.
        let result =
            self.rules
                .minify_nested(context, parent_is_unused, Some(&mut handler_context));
        core::mem::swap::<PropertyHandlerContext>(
            &mut context.handler_context,
            &mut handler_context,
        );
        context.selector_expansion_multiplier = saved_expansion_multiplier;
        result
    }

    /// Returns whether this rule is a duplicate of another rule.
    /// This means it has the same selectors, properties, and importance.
    #[inline]
    pub(crate) fn is_duplicate(&self, other: &Self) -> bool {
        let same_property_ids = |a: &DeclarationList, b: &DeclarationList| {
            a.len() == b.len()
                && a.iter()
                    .zip(b.iter())
                    .all(|(a, b)| a.property_id() == b.property_id())
        };
        let (a, b) = (&self.declarations, &other.declarations);
        same_property_ids(&a.declarations, &b.declarations)
            && same_property_ids(&a.important_declarations, &b.important_declarations)
            && self.selectors.eql(&other.selectors)
    }
}

// ─── deep_clone ───────────────────────────────────────────────────────────
impl<'bump, R> StyleRule<'bump, R> {
    pub(crate) fn deep_clone(&self, bump: &'bump bun_alloc::Arena) -> Self
    where
        R: crate::generics::DeepClone<'bump>,
    {
        // css is an AST crate (PORTING.md §Allocators): the allocator is &'bump Bump, threaded.
        Self {
            selectors: self.selectors.deep_clone(),
            vendor_prefix: self.vendor_prefix,
            declarations: super::dc::decl_block(&self.declarations, bump),
            rules: self.rules.deep_clone(bump),
            loc: self.loc,
        }
    }
}
