use crate::js_lexer;
use crate::p::P;
use crate::parser::{FindSymbolResult, LOC_MODULE_SCOPE};
use bun_ast as js_ast;
use bun_ast::{Ref, Scope};

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    pub(crate) fn find_symbol(&mut self, loc: bun_ast::Loc, name: &'a [u8]) -> FindSymbolResult {
        self.find_symbol_with_record_usage::<true>(loc, name)
    }

    pub(crate) fn find_symbol_with_record_usage<const RECORD_USAGE: bool>(
        &mut self,
        loc: bun_ast::Loc,
        name: &'a [u8],
    ) -> FindSymbolResult {
        // Every `break 'brk` below assigns `declare_loc` first; the one
        // early-`return` builds its own `FindSymbolResult` without reading it.
        let declare_loc: bun_ast::Loc;
        let mut is_inside_with_scope = false;
        let mut scope_use = true;
        let mut namespace_arg = None;
        // This function can show up in profiling.
        // That's part of why we do this.
        // Instead of rehashing `name` for every scope, we do it just once.
        let hash = Scope::get_member_hash(name);

        let ref_: Ref = 'brk: {
            let mut current = Some(&mut self.current_scope);
            let mut outer_scopes = self.outer_scopes.iter_mut().rev();

            let mut did_forbid_arguments = false;

            while let Some(scope) = current {
                // Track if we're inside a "with" statement body
                if scope.kind == js_ast::scope::Kind::With {
                    is_inside_with_scope = true;
                }

                // Forbid referencing "arguments" inside class bodies
                if scope.forbid_arguments && !did_forbid_arguments && name == b"arguments" {
                    let r = js_lexer::range_of_identifier(self.source, loc);
                    self.lexer.log.add_range_error_fmt(
                        Some(self.source),
                        r,
                        format_args!("Cannot access \"{}\" here", bstr::BStr::new(name)),
                    );
                    did_forbid_arguments = true;
                }

                // Is the symbol a member of this scope?
                if let Some(member) = scope.get_member_with_hash(name, hash) {
                    declare_loc = member.loc;
                    // Unbound globals live in the module scope.
                    scope_use = self.track_scope_uses
                        && (scope.loc != LOC_MODULE_SCOPE
                            || self.symbols[member.ref_.inner_index() as usize].kind
                                != js_ast::symbol::Kind::Unbound);

                    // Unlike in esbuild, "with (a) { var b; b }" can read "a.b": the variable is hoisted out of the "with"
                    let symbol = &self.symbols[member.ref_.inner_index() as usize];
                    if symbol.kind == js_ast::symbol::Kind::Hoisted
                        && symbol.must_not_be_renamed()
                        && !scope.kind_stops_hoisting()
                    {
                        is_inside_with_scope |= outer_scopes
                            .by_ref()
                            .take_while(|outer| !outer.kind_stops_hoisting())
                            .any(|outer| outer.kind == js_ast::scope::Kind::With);
                    }
                    break 'brk member.ref_;
                }

                // Is the symbol a member of this scope's TypeScript namespace?
                // `scope.ts_namespace` is only assigned behind `IS_TYPESCRIPT_ENABLED`
                // guards, so the probe is dead for JS inputs — gate it so the
                // load+branch fold away in the `TYPESCRIPT == false` monomorphization.
                if Self::IS_TYPESCRIPT_ENABLED {
                    if let Some(ts) = &mut scope.ts_namespace {
                        let exported: &js_ast::TSNamespaceMemberMap = &ts.exported_members;
                        if let Some(member) = exported.get(name) {
                            if member.data.is_enum() == ts.is_enum_scope {
                                declare_loc = member.loc;
                                namespace_arg = Some(ts.arg_ref);
                                // If this is an identifier from a sibling TypeScript namespace, then we're
                                // going to have to generate a property access instead of a simple reference.
                                // Lazily-generate an identifier that represents this property access.
                                if let Some(existing) = ts.property_accesses.get(name) {
                                    break 'brk *existing;
                                }
                                let new_ref = Self::push_symbol(
                                    &mut self.symbols,
                                    &mut self.ts_use_counts,
                                    self.source,
                                    js_ast::symbol::Kind::Other,
                                    name,
                                );
                                ts.property_accesses.insert(name, new_ref);
                                self.symbols[new_ref.inner_index() as usize].namespace_alias =
                                    Some(bun_alloc::ast_box(js_ast::NamespaceAlias {
                                        namespace_ref: ts.arg_ref,
                                        alias: js_ast::StoreStr::new(name),
                                        ..Default::default()
                                    }));
                                break 'brk new_ref;
                            }
                        }
                    }
                }

                current = outer_scopes.next();
            }

            // Allocate an "unbound" symbol
            self.check_for_non_bmp_code_point(loc, name);
            if !RECORD_USAGE {
                return FindSymbolResult {
                    r#ref: Ref::NONE,
                    declare_loc: Some(loc),
                    is_inside_with_scope,
                };
            }

            let new_ref = self.new_symbol(js_ast::symbol::Kind::Unbound, name);
            if self.options.features.test_role.injects_globals() {
                self.jest.did_declare_unbound(name, new_ref);
            }

            let members = &mut self.module_scope_mut().members;
            *members.get_or_put_hashed(hash, name).value_ptr =
                js_ast::scope::Member { ref_: new_ref, loc };

            declare_loc = loc;
            scope_use = false;

            break 'brk new_ref;
        };

        if let Some(arg_ref) = namespace_arg {
            self.rename_namespace_arg_if_shadowed(arg_ref);
        }

        // If we had to pass through a "with" statement body to get to the symbol
        // declaration, then this reference could potentially also refer to a
        // property on the target object of the "with" statement. We must not rename
        // it or we risk changing the behavior of the code.
        if is_inside_with_scope {
            self.set_must_not_be_renamed_through_links(ref_);
        }

        // Track how many times we've referenced this symbol
        if RECORD_USAGE {
            self.record_usage_impl(ref_, scope_use);
            if let Some(found) = &mut self.found_symbols {
                found.push(ref_);
            }
        }

        FindSymbolResult {
            r#ref: ref_,
            declare_loc: Some(declare_loc),
            is_inside_with_scope,
        }
    }
}
