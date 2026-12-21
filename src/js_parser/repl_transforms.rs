//! REPL Transform module - transforms code for interactive REPL evaluation
//!
//! This module provides transformations for REPL mode:
//! - Wraps the last expression in { value: expr } for result capture
//! - Wraps code with await in async IIFE with variable hoisting
//! - Hoists the declarations the input wrote for variable persistence across REPL lines

use bun_alloc::Arena as Bump;
use bun_alloc::{ArenaVec as BumpVec, ArenaVecExt as _};
use bun_collections::VecExt;

use bun_ast as js_ast;
use bun_ast::flags;
use bun_ast::stmt::Data as StmtData;
use bun_ast::symbol::follow_symbols;
use bun_ast::{B, Binding, E, Expr, ExprNodeList, G, Ref, S, Stmt};

use crate::p::P;

impl<'a, const TS: bool> P<'a, '_, TS> {
    /// Apply REPL-mode transforms to the AST.
    /// This transforms code for interactive evaluation:
    /// - Wraps the last expression in { value: expr } for result capture
    /// - Wraps code with await in async IIFE with variable hoisting
    ///
    /// `directives` is the prologue of the line. The transform puts it back in front of the
    /// statements.
    pub(crate) fn apply_repl_transforms<'bump>(
        &mut self,
        parts: &mut BumpVec<'bump, js_ast::Part>,
        bump: &'bump Bump,
        directives: &[Stmt],
    ) {
        // Collect all statements
        let mut total_stmts_count: usize = directives.len();
        for part in parts.iter() {
            total_stmts_count += part.stmts.len();
        }

        if total_stmts_count == 0 {
            return;
        }

        // Collect all statements into a single array
        let mut all_stmts = BumpVec::with_capacity_in(total_stmts_count, bump);
        all_stmts.extend_from_slice(directives);
        for part in parts.iter() {
            for stmt in part.stmts.iter() {
                all_stmts.push(*stmt);
            }
        }
        let all_stmts: &mut [Stmt] = all_stmts.into_bump_slice_mut();

        // Check if there's top-level await or imports (imports become dynamic awaited imports)
        let mut has_top_level_await = self.top_level_await_keyword.len > 0;
        if !has_top_level_await {
            for stmt in all_stmts.iter() {
                if matches!(stmt.data, StmtData::SImport(_)) {
                    has_top_level_await = true;
                    break;
                }
            }
        }

        // Apply transform with is_async based on presence of top-level await
        self.repl_transform_with_hoisting(parts, all_stmts, bump, has_top_level_await);
    }

    /// The line becomes the body of a function, and its variables are declared around that. A function declared in a block
    /// would be a variable of the body, even where the line has a `let` of that name.
    pub(crate) fn is_in_block_of_repl(&self) -> bool {
        let stops_hoisting = |scope: &&js_ast::Scope<'_>| scope.kind_stops_hoisting();
        self.options.repl_mode
            && !self.is_strict_mode()
            && !self.is_in_module_scope()
            && self
                .open_scopes()
                .map(|scope| &**scope)
                .filter(stops_hoisting)
                .count()
                == 1
    }

    /// `{ const value = test; { let f; switch (value) { case 0: function f() {} } } }`. The `let` keeps `f` from becoming a
    /// variable of the function around it.
    pub(crate) fn keep_functions_in_switch(
        &mut self,
        switch: &mut S::Switch,
        stmts: &'a [Stmt],
        functions: &[js_ast::LocRef],
        loc: bun_ast::Loc,
    ) -> Stmt {
        let arena = self.arena;
        let test_loc = switch.test.loc;
        let value = self.generate_temp_var(b"__switchValue");
        self.record_usage(value);
        let read = self.new_expr(
            E::Identifier {
                ref_: value,
                ..Default::default()
            },
            test_loc,
        );
        let test = core::mem::replace(&mut switch.test, read);
        let declare = |p: &mut Self, kind: S::Kind, name: Ref, value: Option<Expr>| {
            let binding = Binding::alloc(arena, B::Identifier { r#ref: name }, loc);
            let mut decls = BumpVec::new_in(arena);
            decls.push(G::Decl { binding, value });
            let local = S::Local {
                kind,
                decls: G::DeclList::from_bump_vec(decls),
                ..Default::default()
            };
            p.s(local, loc)
        };
        let block = |p: &mut Self, stmts: BumpVec<'a, Stmt>| {
            let block = S::Block {
                stmts: bun_ast::StoreSlice::new_mut(stmts.into_bump_slice_mut()),
                ..Default::default()
            };
            p.s(block, loc)
        };
        let mut inner = BumpVec::with_capacity_in(functions.len() + stmts.len(), arena);
        let mut declared = bun_collections::HashMap::<&[u8], ()>::default();
        for function in functions {
            let name = self.load_name_from_ref(function.ref_);
            if declared.insert(name, ()).is_none() {
                inner.push(declare(self, S::Kind::KLet, function.ref_, None));
            }
        }
        inner.extend_from_slice(stmts);
        let mut outer = BumpVec::with_capacity_in(2, arena);
        outer.push(declare(self, S::Kind::KConst, value, Some(test)));
        outer.push(block(self, inner));
        block(self, outer)
    }

    /// `this.name = name`, if the function is also a variable of the line: no `let`, `const` or class has that name.
    pub(crate) fn store_block_function_of_repl(&mut self, name: js_ast::LocRef) -> Option<Stmt> {
        let ref_ = *self.hoisted_ref_for_sloppy_mode_block_fn.get(&name.ref_)?;
        self.block_functions_of_repl
            .push(js_ast::LocRef { ref_, ..name });
        self.record_usage(name.ref_);
        let target = self.new_expr(E::This {}, name.loc);
        let left = self.new_expr(
            E::Dot {
                target,
                name: self.load_name_from_ref(name.ref_).into(),
                name_loc: name.loc,
                ..Default::default()
            },
            name.loc,
        );
        let right = self.new_expr(
            E::Identifier {
                ref_: name.ref_,
                ..Default::default()
            },
            name.loc,
        );
        let value = self.new_expr(
            E::Binary {
                op: js_ast::OpCode::BinAssign,
                left,
                right,
            },
            name.loc,
        );
        Some(self.s(
            S::SExpr {
                value,
                ..Default::default()
            },
            name.loc,
        ))
    }

    /// Transform code with hoisting and IIFE wrapper
    /// `is_async`: true for async IIFE (when top-level await present), false for sync IIFE
    fn repl_transform_with_hoisting<'bump>(
        &mut self,
        parts: &mut BumpVec<'bump, js_ast::Part>,
        all_stmts: &[Stmt],
        bump: &'bump Bump,
        is_async: bool,
    ) {
        if all_stmts.is_empty() {
            return;
        }

        // Lists for hoisted declarations and inner statements
        let mut hoisted_stmts = BumpVec::<Stmt>::with_capacity_in(all_stmts.len(), bump);
        let mut inner_stmts = BumpVec::<Stmt>::with_capacity_in(all_stmts.len(), bump);

        let block_functions = core::mem::take(&mut self.block_functions_of_repl);
        let mut functions_first = BumpVec::<Stmt>::new_in(bump);

        // Process each statement - hoist the declarations the input wrote for REPL persistence
        for stmt in all_stmts.iter() {
            match stmt.data {
                StmtData::SLocal(local) => {
                    // Hoist the declarations the input wrote as var so they become context properties
                    // In sloppy mode, var at top level becomes a property of the global/context object
                    // This is essential for REPL variable persistence across vm.runInContext calls
                    let kind = S::Kind::KVar;

                    let mut hoisted_decl_list = BumpVec::<G::Decl>::new_in(bump);
                    for decl in local.decls.slice() {
                        if local.kind.is_using() || !self.repl_binding_persists(decl.binding) {
                            inner_stmts.push(self.repl_wrapper_local(
                                local.kind,
                                decl.binding,
                                decl.value,
                                stmt.loc,
                            ));
                            continue;
                        }

                        // Extract individual identifiers from binding patterns for hoisting
                        self.repl_extract_identifiers_from_binding(
                            decl.binding,
                            &mut hoisted_decl_list,
                        );

                        if let Some(value) = decl.value {
                            // Create assignment expression: binding = value
                            let assign_expr =
                                self.repl_create_binding_assignment(decl.binding, value, bump);
                            inner_stmts.push(self.s(
                                S::SExpr {
                                    value: assign_expr,
                                    ..Default::default()
                                },
                                stmt.loc,
                            ));
                        }
                    }

                    if !hoisted_decl_list.is_empty() {
                        let decls = G::DeclList::from_bump_vec(hoisted_decl_list);
                        hoisted_stmts.push(self.s(
                            S::Local {
                                kind,
                                decls,
                                ..Default::default()
                            },
                            stmt.loc,
                        ));
                    }
                }
                StmtData::SFunction(mut func) => {
                    // For function declarations:
                    // Hoist as: var funcName;
                    // Inner: this.funcName = funcName; function funcName() {}
                    if let Some(name_loc) = func.func.name {
                        let name_ref = name_loc.ref_;
                        debug_assert!(self.repl_persists(name_ref));
                        hoisted_stmts.push(self.s(
                            S::Local {
                                kind: S::Kind::KVar,
                                decls: repl_one_decl(
                                    bump,
                                    Binding::alloc(
                                        bump,
                                        B::Identifier { r#ref: name_ref },
                                        name_loc.loc,
                                    ),
                                ),
                                ..Default::default()
                            },
                            stmt.loc,
                        ));

                        // A function of that name in a block replaces this one, so both are in the hoisted variable:
                        // funcName = function () {}
                        let follow = |found: Ref| follow_symbols(self.symbols.as_slice(), found);
                        let mut in_blocks = block_functions.iter();
                        if in_blocks.any(|it| follow(it.ref_) == follow(name_ref)) {
                            func.func.name = None;
                            let right = self.new_expr(E::Function { func: func.func }, stmt.loc);
                            let left = self.new_expr(
                                E::Identifier {
                                    ref_: name_ref,
                                    ..Default::default()
                                },
                                name_loc.loc,
                            );
                            let value = self.new_expr(
                                E::Binary {
                                    op: js_ast::OpCode::BinAssign,
                                    left,
                                    right,
                                },
                                stmt.loc,
                            );
                            functions_first.push(self.s(
                                S::SExpr {
                                    value,
                                    ..Default::default()
                                },
                                stmt.loc,
                            ));
                            continue;
                        }

                        // Add this.funcName = funcName assignment
                        let this_expr = self.new_expr(E::This {}, stmt.loc);
                        let name_str = self.symbols[name_ref.inner_index() as usize].original_name;
                        let this_dot = self.new_expr(
                            E::Dot {
                                target: this_expr,
                                name: name_str.into(),
                                name_loc: name_loc.loc,
                                ..Default::default()
                            },
                            stmt.loc,
                        );
                        let func_id = self.new_expr(
                            E::Identifier {
                                ref_: name_ref,
                                ..Default::default()
                            },
                            name_loc.loc,
                        );
                        let assign = self.new_expr(
                            E::Binary {
                                op: js_ast::OpCode::BinAssign,
                                left: this_dot,
                                right: func_id,
                            },
                            stmt.loc,
                        );
                        inner_stmts.push(self.s(
                            S::SExpr {
                                value: assign,
                                ..Default::default()
                            },
                            stmt.loc,
                        ));
                    }
                    // Add the function declaration itself
                    inner_stmts.push(*stmt);
                }
                StmtData::SClass(class) => {
                    // For class declarations:
                    // Hoist as: var ClassName; (use var so it persists to vm context)
                    // Inner: ClassName = class ClassName {}
                    if let Some(name_loc) = class.class.class_name {
                        let name_ref = name_loc.ref_;
                        debug_assert!(self.repl_persists(name_ref));
                        hoisted_stmts.push(self.s(
                            S::Local {
                                kind: S::Kind::KVar,
                                decls: repl_one_decl(
                                    bump,
                                    Binding::alloc(
                                        bump,
                                        B::Identifier { r#ref: name_ref },
                                        name_loc.loc,
                                    ),
                                ),
                                ..Default::default()
                            },
                            stmt.loc,
                        ));

                        // Convert class declaration to assignment: ClassName = class ClassName {}
                        let class_expr = self.new_expr(class.class, stmt.loc);
                        let class_id = self.new_expr(
                            E::Identifier {
                                ref_: name_ref,
                                ..Default::default()
                            },
                            name_loc.loc,
                        );
                        let assign = self.new_expr(
                            E::Binary {
                                op: js_ast::OpCode::BinAssign,
                                left: class_id,
                                right: class_expr,
                            },
                            stmt.loc,
                        );
                        inner_stmts.push(self.s(
                            S::SExpr {
                                value: assign,
                                ..Default::default()
                            },
                            stmt.loc,
                        ));
                    } else {
                        inner_stmts.push(*stmt);
                    }
                }
                StmtData::SImport(import_data) => {
                    // Convert static imports to dynamic imports for REPL evaluation:
                    //   import X from 'mod'      -> var X = (await import('mod')).default
                    //   import { a, b } from 'mod' -> var {a, b} = await import('mod')
                    //   import * as X from 'mod'   -> var X = await import('mod')
                    //   import 'mod'              -> await import('mod')
                    let record =
                        &self.import_records.items()[import_data.import_record_index as usize];
                    let (path_str, phase) = (record.path.text, record.phase);
                    let options = record.loader.map_or(Expr::EMPTY, |loader| {
                        use crate::lower::import_meta_glob::object_of;
                        let name = E::String::init(loader.type_attribute().as_bytes());
                        object_of(b"with", object_of(b"type", Expr::init(name, stmt.loc)))
                    });
                    let str_expr = self.new_expr(
                        E::String {
                            data: path_str.into(),
                            ..Default::default()
                        },
                        stmt.loc,
                    );
                    let import_expr = self.new_expr(
                        E::Import {
                            expr: str_expr,
                            options,
                            import_record_index: E::Import::no_record(phase),
                            namespace_ref: bun_ast::Ref::NONE,
                        },
                        stmt.loc,
                    );
                    let await_expr = self.new_expr(E::Await { value: import_expr }, stmt.loc);

                    // `items` is an arena-owned `StoreSlice<ClauseItem>` valid for 'a.
                    let import_items: &[bun_ast::ClauseItem] = import_data.items.slice();

                    if !import_data.star_name_loc.is_empty() {
                        // import * as X from 'mod' -> var X = await import('mod')
                        debug_assert!(self.repl_persists(import_data.namespace_ref));
                        hoisted_stmts.push(self.s(
                            S::Local {
                                kind: S::Kind::KVar,
                                decls: repl_one_decl(
                                    bump,
                                    Binding::alloc(
                                        bump,
                                        B::Identifier {
                                            r#ref: import_data.namespace_ref,
                                        },
                                        stmt.loc,
                                    ),
                                ),
                                ..Default::default()
                            },
                            stmt.loc,
                        ));
                        let left = self.new_expr(
                            E::Identifier {
                                ref_: import_data.namespace_ref,
                                ..Default::default()
                            },
                            stmt.loc,
                        );
                        let assign = self.new_expr(
                            E::Binary {
                                op: js_ast::OpCode::BinAssign,
                                left,
                                right: await_expr,
                            },
                            stmt.loc,
                        );
                        inner_stmts.push(self.s(
                            S::SExpr {
                                value: assign,
                                ..Default::default()
                            },
                            stmt.loc,
                        ));
                        if let Some(default_name) = import_data.default_name {
                            // import X, * as Y from 'mod' -> var X = Y.default
                            debug_assert!(self.repl_persists(default_name.ref_));
                            hoisted_stmts.push(self.s(
                                S::Local {
                                    kind: S::Kind::KVar,
                                    decls: repl_one_decl(
                                        bump,
                                        Binding::alloc(
                                            bump,
                                            B::Identifier {
                                                r#ref: default_name.ref_,
                                            },
                                            default_name.loc,
                                        ),
                                    ),
                                    ..Default::default()
                                },
                                stmt.loc,
                            ));
                            let namespace =
                                Expr::init_identifier(import_data.namespace_ref, stmt.loc);
                            inner_stmts.push(self.repl_assign_default(
                                default_name,
                                namespace,
                                stmt.loc,
                            ));
                        }
                    } else if let Some(default_name) = import_data.default_name {
                        // import X from 'mod' -> var X = (await import('mod')).default
                        // import X, { a } from 'mod' -> var __ns = await import('mod'); var X = __ns.default; var a = __ns.a;
                        let default_ref = default_name.ref_;
                        debug_assert!(self.repl_persists(default_ref));
                        hoisted_stmts.push(self.s(
                            S::Local {
                                kind: S::Kind::KVar,
                                decls: repl_one_decl(
                                    bump,
                                    Binding::alloc(
                                        bump,
                                        B::Identifier { r#ref: default_ref },
                                        default_name.loc,
                                    ),
                                ),
                                ..Default::default()
                            },
                            stmt.loc,
                        ));

                        if !import_items.is_empty() {
                            // Share a single await import() between default and named imports.
                            // namespace_ref is synthesized by processImportStatement for all non-star imports.
                            self.repl_convert_named_imports(
                                &*import_data,
                                import_items,
                                await_expr,
                                &mut hoisted_stmts,
                                &mut inner_stmts,
                                bump,
                                stmt.loc,
                            );
                            let namespace =
                                Expr::init_identifier(import_data.namespace_ref, stmt.loc);
                            inner_stmts.push(self.repl_assign_default(
                                default_name,
                                namespace,
                                stmt.loc,
                            ));
                        } else if phase == bun_ast::ImportPhase::Source {
                            // import source X from 'mod' -> var X = await import.source('mod')
                            let left = self.new_expr(
                                E::Identifier {
                                    ref_: default_ref,
                                    ..Default::default()
                                },
                                default_name.loc,
                            );
                            let assign = self.new_expr(
                                E::Binary {
                                    op: js_ast::OpCode::BinAssign,
                                    left,
                                    right: await_expr,
                                },
                                stmt.loc,
                            );
                            inner_stmts.push(self.s(
                                S::SExpr {
                                    value: assign,
                                    ..Default::default()
                                },
                                stmt.loc,
                            ));
                        } else {
                            inner_stmts.push(self.repl_assign_default(
                                default_name,
                                await_expr,
                                stmt.loc,
                            ));
                        }
                    } else if !import_items.is_empty() {
                        // import { a, b } from 'mod' -> destructure from await import('mod')
                        self.repl_convert_named_imports(
                            &*import_data,
                            import_items,
                            await_expr,
                            &mut hoisted_stmts,
                            &mut inner_stmts,
                            bump,
                            stmt.loc,
                        );
                    } else {
                        // import 'mod' (side-effect only) -> await import('mod')
                        inner_stmts.push(self.s(
                            S::SExpr {
                                value: await_expr,
                                ..Default::default()
                            },
                            stmt.loc,
                        ));
                    }
                }
                _ => {
                    inner_stmts.push(*stmt);
                }
            }
        }

        functions_first.extend_from_slice(&inner_stmts);
        let mut inner_stmts = functions_first;

        for name in block_functions {
            let binding = Binding::alloc(bump, B::Identifier { r#ref: name.ref_ }, name.loc);
            let hoisted = S::Local {
                kind: S::Kind::KVar,
                decls: repl_one_decl(bump, binding),
                ..Default::default()
            };
            hoisted_stmts.push(self.s(hoisted, name.loc));
        }

        // Wrap the last expression in return { value: expr }
        self.repl_wrap_last_expression_with_return(&mut inner_stmts, bump);

        // Create the IIFE: (() => { ...inner_stmts... })() or (async () => { ... })()
        let inner_slice: &mut [Stmt] = inner_stmts.into_bump_slice_mut();
        let arrow = self.new_expr(
            E::Arrow {
                body: G::FnBody {
                    loc: bun_ast::Loc::EMPTY,
                    stmts: bun_ast::StoreSlice::new_mut(inner_slice),
                },
                is_async,
                ..Default::default()
            },
            bun_ast::Loc::EMPTY,
        );

        let iife = self.new_expr(
            E::Call {
                target: arrow,
                args: bun_alloc::AstAlloc::vec(),
                ..Default::default()
            },
            bun_ast::Loc::EMPTY,
        );

        // Final output: hoisted declarations + IIFE call
        let final_stmts_count = hoisted_stmts.len() + 1;
        let mut final_stmts = BumpVec::with_capacity_in(final_stmts_count, bump);
        for stmt in hoisted_stmts.iter() {
            final_stmts.push(*stmt);
        }
        final_stmts.push(self.s(
            S::SExpr {
                value: iife,
                ..Default::default()
            },
            bun_ast::Loc::EMPTY,
        ));
        let final_slice: &mut [Stmt] = final_stmts.into_bump_slice_mut();

        // Update parts. A line that is only a directive prologue arrives with
        // no parts at all, because `_parse` took the prologue off its
        // statements. Create one so that the IIFE is kept.
        if parts.is_empty() {
            parts.push(js_ast::Part {
                stmts: bun_ast::StoreSlice::new_mut(final_slice),
                ..Default::default()
            });
        } else {
            parts[0].stmts = bun_ast::StoreSlice::new_mut(final_slice);
            parts.truncate(1);
        }
    }

    /// Convert named imports to individual var assignments from the dynamic import
    /// import { a, b as c } from 'mod' ->
    ///   var a; var c;  (hoisted)
    ///   var __mod = await import('mod'); a = __mod.a; c = __mod.b;  (inner)
    #[allow(clippy::too_many_arguments)]
    fn repl_convert_named_imports<'bump>(
        &mut self,
        import_data: &S::Import,
        import_items: &[bun_ast::ClauseItem],
        await_expr: Expr,
        hoisted_stmts: &mut BumpVec<'bump, Stmt>,
        inner_stmts: &mut BumpVec<'bump, Stmt>,
        bump: &'bump Bump,
        loc: bun_ast::Loc,
    ) {
        // var __mod = await import('mod'), under a name that the input cannot have declared
        let namespace_ref = import_data.namespace_ref;
        let namespace_name = self.temp_var_name(self.load_name_from_ref(namespace_ref));
        self.symbols[namespace_ref.inner_index() as usize].original_name = namespace_name;
        let namespace = Binding::alloc(
            bump,
            B::Identifier {
                r#ref: namespace_ref,
            },
            loc,
        );
        inner_stmts.push(self.repl_wrapper_local(S::Kind::KVar, namespace, Some(await_expr), loc));

        // For each named import: var name; name = __mod.originalName;
        for item in import_items.iter() {
            let item_ref = item.name.ref_;
            let ns_ref_expr = self.new_expr(
                E::Identifier {
                    ref_: import_data.namespace_ref,
                    ..Default::default()
                },
                loc,
            );
            // `alias` is an arena-owned `StoreStr` valid for 'a.
            let alias_str: &'static [u8] = item.alias.slice();
            let prop_access = self.new_expr(
                E::Dot {
                    target: ns_ref_expr,
                    name: alias_str.into(),
                    name_loc: item.name.loc,
                    ..Default::default()
                },
                loc,
            );
            let binding = Binding::alloc(bump, B::Identifier { r#ref: item_ref }, item.name.loc);
            if !self.repl_persists(item_ref) {
                // A helper that the parser imported
                inner_stmts.push(self.repl_wrapper_local(
                    S::Kind::KVar,
                    binding,
                    Some(prop_access),
                    loc,
                ));
                continue;
            }
            hoisted_stmts.push(self.s(
                S::Local {
                    kind: S::Kind::KVar,
                    decls: repl_one_decl(bump, binding),
                    ..Default::default()
                },
                loc,
            ));
            let left = self.new_expr(
                E::Identifier {
                    ref_: item_ref,
                    ..Default::default()
                },
                item.name.loc,
            );
            let item_assign = self.new_expr(
                E::Binary {
                    op: js_ast::OpCode::BinAssign,
                    left,
                    right: prop_access,
                },
                loc,
            );
            inner_stmts.push(self.s(
                S::SExpr {
                    value: item_assign,
                    ..Default::default()
                },
                loc,
            ));
        }
    }

    /// `name = module.default`
    fn repl_assign_default(
        &mut self,
        name: js_ast::LocRef,
        module: Expr,
        loc: bun_ast::Loc,
    ) -> Stmt {
        let default = self.new_expr(
            E::Dot {
                target: module,
                name: b"default".into(),
                name_loc: loc,
                ..Default::default()
            },
            loc,
        );
        let assign = self.new_expr(
            E::Binary {
                op: js_ast::OpCode::BinAssign,
                left: Expr::init_identifier(name.ref_, name.loc),
                right: default,
            },
            loc,
        );
        self.s(
            S::SExpr {
                value: assign,
                ..Default::default()
            },
            loc,
        )
    }

    /// A declaration that stays inside the wrapper.
    fn repl_wrapper_local(
        &mut self,
        kind: S::Kind,
        binding: Binding,
        value: Option<Expr>,
        loc: bun_ast::Loc,
    ) -> Stmt {
        self.s(
            S::Local {
                kind,
                decls: G::DeclList::init_one(G::Decl { binding, value }),
                ..Default::default()
            },
            loc,
        )
    }

    /// Whether the input declared `ref_` at its top level: the module scope's member for its name.
    fn repl_persists(&self, ref_: Ref) -> bool {
        // Declarations of one name are merged, and the member can be either of them.
        let follow = |ref_: Ref| follow_symbols(self.symbols.as_slice(), ref_);
        let ref_ = follow(ref_);
        let name = self.symbols[ref_.inner_index() as usize].original_name;
        self.module_scope()
            .members
            .get(name)
            .is_some_and(|member| follow(member.ref_) == ref_)
    }

    /// Whether every name that `binding` declares persists.
    fn repl_binding_persists(&self, binding: Binding) -> bool {
        match binding.data {
            B::B::BIdentifier(ident) => self.repl_persists(ident.r#ref),
            B::B::BArray(arr) => arr
                .items()
                .iter()
                .all(|item| self.repl_binding_persists(item.binding)),
            B::B::BObject(obj) => obj
                .properties()
                .iter()
                .all(|prop| self.repl_binding_persists(prop.value)),
            B::B::BMissing(_) => true,
        }
    }

    /// Wrap the last expression in return { value: expr }
    fn repl_wrap_last_expression_with_return<'bump>(
        &mut self,
        inner_stmts: &mut BumpVec<'bump, Stmt>,
        bump: &'bump Bump,
    ) {
        if !inner_stmts.is_empty() {
            let mut last_idx: usize = inner_stmts.len();
            while last_idx > 0 {
                last_idx -= 1;
                let last_stmt = inner_stmts[last_idx];
                match last_stmt.data {
                    StmtData::SEmpty(_) | StmtData::SComment(_) => continue,
                    StmtData::SExpr(expr_data) => {
                        // Wrap in return { value: expr }
                        let wrapped = self.repl_wrap_expr_in_value_object(expr_data.value, bump);
                        inner_stmts[last_idx] = self.s(
                            S::Return {
                                value: Some(wrapped),
                            },
                            last_stmt.loc,
                        );
                        break;
                    }
                    // A directive is a string expression, and node's repl prints its value.
                    StmtData::SDirective(directive) => {
                        let value_str: &'static [u8] = directive.value.slice();
                        let str_expr = self.new_expr(
                            E::String {
                                data: value_str.into(),
                                ..Default::default()
                            },
                            last_stmt.loc,
                        );
                        let wrapped = self.repl_wrap_expr_in_value_object(str_expr, bump);
                        inner_stmts[last_idx] = self.s(
                            S::Return {
                                value: Some(wrapped),
                            },
                            last_stmt.loc,
                        );
                        break;
                    }
                    _ => break,
                }
            }
        }
    }

    /// Extract individual identifiers from a binding pattern for hoisting
    fn repl_extract_identifiers_from_binding<'bump>(
        &mut self,
        binding: Binding,
        decls: &mut BumpVec<'bump, G::Decl>,
    ) {
        match binding.data {
            B::B::BIdentifier(ident) => {
                decls.push(G::Decl {
                    binding: self.b(B::Identifier { r#ref: ident.r#ref }, binding.loc),
                    value: None,
                });
            }
            B::B::BArray(arr) => {
                for item in arr.items().iter() {
                    self.repl_extract_identifiers_from_binding(item.binding, decls);
                }
            }
            B::B::BObject(obj) => {
                for prop in obj.properties().iter() {
                    self.repl_extract_identifiers_from_binding(prop.value, decls);
                }
            }
            B::B::BMissing(_) => {}
        }
    }

    /// Create { __proto__: null, value: expr } wrapper object
    /// Uses null prototype to create a clean data object
    fn repl_wrap_expr_in_value_object<'bump>(&mut self, expr: Expr, bump: &'bump Bump) -> Expr {
        let mut properties = BumpVec::<G::Property>::with_capacity_in(2, bump);
        // __proto__: null - creates null-prototype object
        properties.push(G::Property {
            key: Some(self.new_expr(
                E::String {
                    data: b"__proto__".into(),
                    ..Default::default()
                },
                expr.loc,
            )),
            value: Some(self.new_expr(E::Null {}, expr.loc)),
            ..Default::default()
        });
        // value: expr - the actual result value
        properties.push(G::Property {
            key: Some(self.new_expr(
                E::String {
                    data: b"value".into(),
                    ..Default::default()
                },
                expr.loc,
            )),
            value: Some(expr),
            ..Default::default()
        });
        let prop_list = G::PropertyList::from_bump_vec(properties);
        self.new_expr(
            E::Object {
                properties: prop_list,
                ..Default::default()
            },
            expr.loc,
        )
    }

    /// Create assignment expression from binding pattern
    fn repl_create_binding_assignment<'bump>(
        &mut self,
        binding: Binding,
        value: Expr,
        bump: &'bump Bump,
    ) -> Expr {
        match binding.data {
            B::B::BIdentifier(ident) => {
                let left = self.new_expr(
                    E::Identifier {
                        ref_: ident.r#ref,
                        ..Default::default()
                    },
                    binding.loc,
                );
                self.new_expr(
                    E::Binary {
                        op: js_ast::OpCode::BinAssign,
                        left,
                        right: value,
                    },
                    binding.loc,
                )
            }
            B::B::BArray(_) => {
                // For array destructuring, create: [a, b] = value
                let left = self.repl_convert_binding_to_expr(binding, bump);
                self.new_expr(
                    E::Binary {
                        op: js_ast::OpCode::BinAssign,
                        left,
                        right: value,
                    },
                    binding.loc,
                )
            }
            B::B::BObject(_) => {
                // For object destructuring, create: {a, b} = value
                let left = self.repl_convert_binding_to_expr(binding, bump);
                self.new_expr(
                    E::Binary {
                        op: js_ast::OpCode::BinAssign,
                        left,
                        right: value,
                    },
                    binding.loc,
                )
            }
            B::B::BMissing(_) => {
                // Return Missing expression to match convertBindingToExpr
                self.new_expr(E::Missing {}, binding.loc)
            }
        }
    }

    /// Convert a binding pattern to an expression (for assignment targets)
    /// Handles spread/rest patterns in arrays and objects to match Binding.toExpr behavior
    fn repl_convert_binding_to_expr<'bump>(&mut self, binding: Binding, bump: &'bump Bump) -> Expr {
        match binding.data {
            B::B::BIdentifier(ident) => self.new_expr(
                E::Identifier {
                    ref_: ident.r#ref,
                    ..Default::default()
                },
                binding.loc,
            ),
            B::B::BArray(arr) => {
                let arr = arr.get();
                let arr_items = arr.items();
                let mut items = BumpVec::with_capacity_in(arr_items.len(), bump);
                for (i, item) in arr_items.iter().enumerate() {
                    let expr = self.repl_convert_binding_to_expr(item.binding, bump);
                    // Check for spread pattern: if has_spread and this is the last element
                    if arr.has_spread && i == arr_items.len() - 1 {
                        items.push(self.new_expr(E::Spread { value: expr }, expr.loc));
                    } else if let Some(default_val) = item.default_value {
                        items.push(self.new_expr(
                            E::Binary {
                                op: js_ast::OpCode::BinAssign,
                                left: expr,
                                right: default_val,
                            },
                            item.binding.loc,
                        ));
                    } else {
                        items.push(expr);
                    }
                }
                let item_list = ExprNodeList::from_bump_vec(items);
                self.new_expr(
                    E::Array {
                        items: item_list,
                        is_single_line: arr.is_single_line,
                        ..Default::default()
                    },
                    binding.loc,
                )
            }
            B::B::BObject(obj) => {
                let obj = obj.get();
                let obj_props = obj.properties();
                let mut properties = BumpVec::with_capacity_in(obj_props.len(), bump);
                for prop in obj_props.iter() {
                    properties.push(G::Property {
                        flags: prop.flags,
                        key: Some(prop.key),
                        // Set kind to .spread if the property has spread flag
                        kind: if prop.flags.contains(flags::Property::IsSpread) {
                            G::PropertyKind::Spread
                        } else {
                            G::PropertyKind::Normal
                        },
                        value: Some(self.repl_convert_binding_to_expr(prop.value, bump)),
                        initializer: prop.default_value,
                        ..Default::default()
                    });
                }
                let prop_list = G::PropertyList::from_bump_vec(properties);
                self.new_expr(
                    E::Object {
                        properties: prop_list,
                        is_single_line: obj.is_single_line,
                        ..Default::default()
                    },
                    binding.loc,
                )
            }
            B::B::BMissing(_) => self.new_expr(E::Missing {}, binding.loc),
        }
    }

    /// An input reports its last expression, so a read of the class follows a decorator lowering.
    #[cold]
    #[inline(never)]
    pub(crate) fn repl_report_class_declaration(
        &mut self,
        stmts: &mut BumpVec<'a, Stmt>,
        class_name: js_ast::LocRef,
        loc: bun_ast::Loc,
    ) {
        if !self.is_in_module_scope()
            || matches!(stmts.last(), Some(last) if matches!(last.data, StmtData::SClass(_)))
        {
            return;
        }
        self.record_usage(class_name.ref_);
        stmts.push(self.s(
            S::SExpr {
                value: Expr::init_identifier(class_name.ref_, class_name.loc),
                ..Default::default()
            },
            loc,
        ));
    }
}

/// Bump-allocate a single-element `G::DeclList`.
#[inline]
fn repl_one_decl(bump: &Bump, binding: Binding) -> G::DeclList {
    let slice: &mut [G::Decl] = bump.alloc_slice_fill_with(1, |_| G::Decl {
        binding,
        value: None,
    });
    G::DeclList::from_arena_slice(slice)
}
