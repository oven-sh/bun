#![warn(unused_must_use)]
use crate::defines::{DefineExpr, DefineFlags, DotDefine};
use crate::lexer::range_of_identifier;
use crate::p::P;
use crate::parser::options::Format;
use crate::parser::{ExprOut, Substituted, UsedAs};
use bstr::BStr;
use bun_ast::{E, Expr, ExprData as Data, Loc, OptionalChain, symbol};
use core::borrow::Borrow;

/// Substituting a constant into an assignment target ("x = 1" => "0 = 1") is a syntax error
fn define_value_can_be_used_in_assign_target(data: Data) -> bool {
    matches!(
        data,
        Data::EIdentifier(_)
            | Data::EDot(_)
            | Data::EImportIdentifier(_)
            | Data::ECommonjsExportIdentifier(_)
            | Data::ESpecial(E::Special::ModuleExports)
    )
}

/// "a?.b.c" or "a.b['c']", which no define replaced before Bun 1.5.
fn is_loose_define(expr: Expr) -> bool {
    let mut links = core::iter::successors(Some(expr), |it| match it.data {
        Data::EDot(dot) => Some(dot.target),
        Data::EIndex(index) => Some(index.target),
        _ => None,
    });
    matches!(expr.data, Data::EIndex(_)) || links.any(bun_ast::simplify::is_optional_chain)
}

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    /// The user-specified define or known global that `expr`, which ends in `name` and is not visited yet, matches.
    #[inline]
    pub(super) fn find_dot_define(
        &mut self,
        expr: Expr,
        name: &[u8],
        used_as: UsedAs,
    ) -> Option<&'a DotDefine> {
        let defines = self.define.dots_for(name);
        if defines.is_empty() {
            return None;
        }
        (defines.iter()).find(|define| self.is_dot_or_index_define_match(expr, define, used_as))
    }

    fn is_dot_or_index_define_match(
        &mut self,
        mut expr: Expr,
        define: &DotDefine,
        used_as: UsedAs,
    ) -> bool {
        if (define.data.flags).contains(DefineFlags::ONLY_IN_SPECIFIERS)
            && !self.uses_specifier_defines
        {
            return false;
        }

        // "delete a?.b" stays. So does "delete a['b']", unless `minify_syntax` has made it "delete a.b".
        let only_plain_dot = used_as == UsedAs::DeleteTarget
            || (define.data.flags).contains(DefineFlags::ONLY_MATCHES_PLAIN_DOT);
        if only_plain_dot && !matches!(expr.data, Data::EDot(_)) {
            return false;
        }

        let mut parts = &*define.parts;
        loop {
            (expr, parts) = match (expr.data, parts) {
                _ if only_plain_dot && bun_ast::simplify::is_optional_chain(expr) => return false,
                (Data::EDot(dot), [rest @ .., last]) if *dot.name == **last => (dot.target, rest),
                (Data::EIndex(index), [rest @ .., last]) if matches!(index.index.data, Data::EString(name) if name.eql_bytes(last)) => {
                    (index.target, rest)
                }

                // Allow matching on top-level "this"
                (Data::EThis(_), [only]) => {
                    return **only == *b"this" && !self.fn_only_data_visit.is_this_nested;
                }
                (Data::EImportMeta(_), [import, meta]) => {
                    return **import == *b"import" && **meta == *b"meta";
                }

                // The first name must be unbound, and not inside a "with" statement
                (Data::EIdentifier(id), [only]) => {
                    let name = self.load_name_from_ref(id.ref_);
                    if *name != **only {
                        return false;
                    }
                    let result = self.find_symbol_with_record_usage::<false>(expr.loc, name);
                    return !result.is_inside_with_scope
                        && (result.r#ref.is_empty()
                            || self.symbols[result.r#ref.inner_index() as usize].kind
                                == symbol::Kind::Unbound);
                }
                _ => return false,
            };
        }
    }

    /// Replaces `e`, which matches `key`, unless it is assigned and `value` cannot be.
    #[inline]
    pub(super) fn substitute_define(
        &mut self,
        e: &mut Expr,
        key: &[impl Borrow<[u8]>],
        value: &'a DefineExpr,
        flags: DefineFlags,
        used_as: UsedAs,
    ) -> bool {
        if used_as == UsedAs::DeleteTarget {
            *e = (self.instantiate_delete_target(e.loc, value))
                .unwrap_or_else(|| self.new_expr(E::Number::new(0.0), e.loc));
            return true;
        }
        let new = self.instantiate_define_expr(e.loc, value, used_as);
        if used_as.is_assigned() && !define_value_can_be_used_in_assign_target(new.data) {
            // The other forms read what is assigned
            if !flags.contains(DefineFlags::ONLY_MATCHES_PLAIN_DOT) {
                self.log_assign_to_define(e.loc, key);
            }
            return false;
        }
        if is_loose_define(*e) {
            self.count_loose_define();
        }
        *e = new;
        true
    }

    /// For the condition that was visited since the count was `prev`.
    #[inline]
    pub(super) fn rests_on_loose_define(&self, prev: u32) -> bool {
        self.loose_define_count != prev
            && self.overruled_loose_defines != (prev, self.loose_define_count)
    }

    pub(crate) fn may_be_behind_loose_define(&self) -> bool {
        self.is_in_dead_clause && self.loose_define_count > 0
    }

    #[cold]
    pub(crate) fn count_loose_define(&mut self) {
        // In a bundle, a use that is counted and not rewritten would cost the file its named exports.
        let may_be_commonjs = self.options.features.commonjs_at_runtime
            && self.esm_export_keyword.len == 0
            && self.top_level_await_keyword.len == 0;
        if may_be_commonjs && (!self.is_control_flow_dead || self.is_in_dead_clause) {
            self.loose_define_count += 1;
        }
    }

    /// Only a property can be deleted, and "delete a" or "delete undefined" is an error in strict mode.
    #[cold]
    fn instantiate_delete_target(&mut self, loc: Loc, value: &'a DefineExpr) -> Option<Expr> {
        let DefineExpr::Parts(parts) = value else {
            return None;
        };
        if parts.len() > 1 {
            return Some(self.instantiate_define_expr(loc, value, UsedAs::DeleteTarget))
                .filter(|it| !matches!(it.data, Data::ESpecial(E::Special::HotDisabled)));
        }
        let id = self.instantiate_define_expr(loc, value, UsedAs::Value);
        let name = self.arena.alloc_slice_copy(self.unbound_name(&id)?);
        let is_shadowed = (self
            .open_scopes()
            .find_map(|scope| scope.members.get(b"globalThis")))
        .is_some_and(|it| {
            self.symbols[it.ref_.inner_index() as usize].kind != symbol::Kind::Unbound
        });
        if is_shadowed {
            let is_strict = self.is_strict_mode()
                || (self.options.bundle && self.options.output_format == Format::Esm);
            return (!is_strict).then_some(id);
        }
        Some(self.instantiate_define_parts(loc, &[b"globalThis", name], UsedAs::DeleteTarget))
    }

    /// "console.log.bind(console)" => "(() => {}).bind(console)". Any other call below a dropped path is dropped.
    #[cold]
    pub(super) fn bind_dropped_function(
        &mut self,
        function: &mut Expr,
        used_as: UsedAs,
    ) -> ExprOut {
        if used_as == UsedAs::CallTarget {
            *function = self.new_expr(E::Arrow::NOOP_RETURN_UNDEFINED, function.loc);
        }
        ExprOut::default()
    }

    #[cold]
    fn log_assign_to_define(&self, loc: Loc, key: &[impl Borrow<[u8]>]) {
        if self.warns_about_weird_code() {
            self.log().add_range_warning_fmt(
                Some(self.source),
                range_of_identifier(self.source, loc),
                format_args!(
                    "Suspicious assignment to defined constant \"{}\"",
                    BStr::new(&key.join(&b'.'))
                ),
            );
        }
    }

    pub(super) fn instantiate_define_expr(
        &mut self,
        loc: Loc,
        value: &'a DefineExpr,
        used_as: UsedAs,
    ) -> Expr {
        // Every parse shares the table, and later passes change nodes in place
        match value {
            DefineExpr::Constant(Data::EString(string)) => self.new_expr(&**string, loc),
            &DefineExpr::Constant(data) => Expr { data, loc },
            DefineExpr::Parts(parts) => match &**parts {
                [name, _, ..] if crate::lexer::keyword(name).is_none() => {
                    self.opaque_path(loc, name, &parts.join(&b'.'))
                }
                _ => {
                    let parts = copy_parts(self.arena, parts.iter().map(|part| &**part));
                    self.instantiate_define_parts(loc, parts, used_as)
                }
            },
            &DefineExpr::Injected(data) => (Expr { data, loc })
                .deep_clone_no_detach(self.arena, self.stack_check)
                .unwrap_or_else(|_| {
                    self.log().add_error(
                        Some(self.source),
                        loc,
                        b"JSON document is too deeply nested",
                    );
                    self.new_expr(E::Undefined {}, loc)
                }),
        }
    }

    /// Unlike in esbuild, "process.env" is one unbound name, so no later pass binds, folds or redefines a part of it.
    #[inline(never)]
    #[optimize(size)]
    fn opaque_path(&mut self, loc: Loc, name: &[u8], path: &[u8]) -> Expr {
        let earlier =
            (self.module_scope().members.get(path)).map(|it| self.load_name_from_ref(it.ref_));

        // No minified name may capture it. Otherwise, reserving the name would rename the variable that it reaches.
        if earlier.is_none() && self.options.features.minify_identifiers {
            let name = &*self.arena.alloc_slice_copy(name);
            let global = self.new_symbol(symbol::Kind::Unbound, name);
            self.module_scope_mut().generated.push(global);
            if let Some(&member) = self.module_scope().members.get(name) {
                self.symbols[member.ref_.inner_index() as usize].set_hides_defined_path(true);
            }
        }
        let path = earlier.unwrap_or_else(|| self.arena.alloc_slice_copy(path));
        let id = E::Identifier::init(self.find_symbol(loc, path).r#ref);
        self.new_expr(id.with_can_be_removed_if_unused(true), loc)
    }

    /// "a.b.c" as if it were written at `loc`, except that no define applies to it.
    #[inline(never)]
    #[optimize(size)]
    pub(super) fn instantiate_define_parts(
        &mut self,
        loc: Loc,
        parts: &[&'a [u8]],
        used_as: UsedAs,
    ) -> Expr {
        let use_before = |rest: &[&[u8]]| match (rest, used_as) {
            ([], _) => used_as,
            ([_], UsedAs::DeleteTarget) => UsedAs::Value,
            _ => UsedAs::Object,
        };

        let (mut value, mut parts) = match parts {
            [] => return self.new_expr(E::Undefined {}, loc),
            [b"NaN", rest @ ..] => (self.new_expr(E::Number::new(f64::NAN), loc), rest),
            [b"Infinity", rest @ ..] => (self.new_expr(E::Number::new(f64::INFINITY), loc), rest),
            [b"null", rest @ ..] => (self.new_expr(E::Null {}, loc), rest),
            [b"undefined", rest @ ..] => (self.new_expr(E::Undefined {}, loc), rest),
            [b"this", rest @ ..] => {
                let mut this = self.new_expr(E::This {}, loc);
                Self::resolve_this(self, &mut this);
                (this, rest)
            }
            [b"import", b"meta", rest @ ..] => {
                self.has_import_meta = true;
                self.note_import_meta(loc);
                (self.new_expr(E::ImportMeta {}, loc), rest)
            }
            [name, rest @ ..] => {
                let used_as = use_before(rest);
                let id = Self::resolve_identifier(self, loc, name, used_as)
                    .with_can_be_removed_if_unused(true);
                (self.handle_identifier(loc, id, used_as), rest)
            }
        };

        while let [name, rest @ ..] = parts {
            let used_as = use_before(rest);
            let out = &mut ExprOut::default();
            value = (self.maybe_rewrite_property_access(loc, value, name, loc, used_as, out))
                .unwrap_or_else(|| {
                    let dot = E::Dot {
                        target: value,
                        name: (*name).into(),
                        name_loc: loc,
                        can_be_removed_if_unused: self.options.features.dead_code_elimination,
                        is_import_property_use: self
                            .record_import_property_use(&value, name, used_as),
                        ..Default::default()
                    };
                    self.new_expr(dot, loc)
                });
            parts = rest;
        }
        value
    }
}

/// ".c" in "a?.b.c" is not part of a chain once "a?.b" is substituted. The React Compiler gives up on one without a start.
#[inline]
pub(super) fn end_substituted_optional_chain(
    chain: &mut Option<OptionalChain>,
    target: &Expr,
    out: &mut ExprOut,
) {
    let is_substituted = core::mem::take(&mut out.substituted) == Substituted::PropertyAccess;
    if *chain == Some(OptionalChain::Continuation)
        && !bun_ast::simplify::is_optional_chain(*target)
        // What `fold_optional_chain` leaves
        && (is_substituted || !matches!(target.data, Data::EUndefined(_) | Data::EBinary(_)))
    {
        *chain = None;
    }
}

/// "import.meta.env.KEY" => "import.meta.env?.KEY"
#[cold]
pub(super) fn allow_missing_import_meta_env(
    chain: &mut Option<OptionalChain>,
    target: &Expr,
    used_as: UsedAs,
) {
    if chain.is_none()
        && !used_as.is_assigned_or_deleted()
        && !used_as.is_callee()
        && matches!(target.data, Data::EDot(env) if *env.name == *b"env" && matches!(env.target.data, Data::EImportMeta(_)))
    {
        *chain = Some(OptionalChain::Start);
    }
}

/// The names end up in the AST, which outlives the options they come from.
pub(super) fn copy_parts<'a, 'p>(
    arena: &'a bun_alloc::Arena,
    parts: impl ExactSizeIterator<Item = &'p [u8]>,
) -> &'a [&'a [u8]] {
    arena.alloc_slice_fill_iter(parts.map(|part| &*arena.alloc_slice_copy(part)))
}
