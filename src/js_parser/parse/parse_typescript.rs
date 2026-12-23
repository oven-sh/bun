#![warn(unused_must_use)]
use bun_collections::VecExt;

use crate::Error;
use crate::lexer::{self as js_lexer, T};
use crate::p::P;
use crate::parser::{
    Export, FnOrArrowDataParse, ParseStatementOptions, Ref, StatementScope, TypeArgumentsIn,
};
use crate::ts_strip::{EntryKind, UnsupportedKind};
use bun_alloc::{ArenaVec as BumpVec, ArenaVecExt as _};
use bun_ast::expr::EFlags;
use bun_ast::flags;
use bun_ast::op::Level;
use bun_ast::scope::Kind as ScopeKind;
use bun_ast::symbol::Kind as SymbolKind;
use bun_ast::ts::Data as TSNamespaceMemberData;
use bun_ast::{
    self as js_ast, B, E, EnumValue, Expr, ExprNodeIndex, ExprNodeList, G, LocRef, S, Stmt,
    StmtData, TSNamespaceMember, TSNamespaceScope,
};
use bun_core::strings;

// `ts::Data` carries only Copy payloads but lacks a `derive(Clone)` upstream;
// local helper so we can re-insert values fetched from `ref_to_ts_namespace_member`.
#[inline]
fn clone_ts_member_data(d: &TSNamespaceMemberData) -> TSNamespaceMemberData {
    match d {
        TSNamespaceMemberData::Property => TSNamespaceMemberData::Property,
        TSNamespaceMemberData::Namespace(m) => TSNamespaceMemberData::Namespace(*m),
        TSNamespaceMemberData::EnumNumber(n) => TSNamespaceMemberData::EnumNumber(*n),
        TSNamespaceMemberData::EnumString(s) => TSNamespaceMemberData::EnumString(*s),
        TSNamespaceMemberData::EnumProperty => TSNamespaceMemberData::EnumProperty,
    }
}

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    pub(crate) fn parse_type_script_decorators(
        &mut self,
    ) -> Result<&'a mut [ExprNodeIndex], Error> {
        let p = self;
        if !Self::IS_TYPESCRIPT_ENABLED && !p.options.features.standard_decorators {
            return Ok(&mut []);
        }

        let mut decorators: BumpVec<'_, ExprNodeIndex> = BumpVec::new_in(p.arena);
        while p.lexer.token == T::TAt {
            p.lexer.next()?;

            if p.options.features.standard_decorators {
                // TC39 standard decorator grammar:
                //   @Identifier
                //   @Identifier.member
                //   @Identifier.member(args)
                //   @(Expression)
                decorators.push(p.parse_standard_decorator()?);
            } else {
                // Parse a new/call expression with "exprFlagTSDecorator" so we ignore
                // EIndex expressions, since they may be part of a computed property:
                //
                //   class Foo {
                //     @foo ['computed']() {}
                //   }
                //
                // This matches the behavior of the TypeScript compiler.
                let mut expr = Expr::EMPTY;
                p.parse_expr_with_flags(Level::New, EFlags::TsDecorator, &mut expr)?;
                decorators.push(expr);
            }
        }

        Ok(decorators.into_bump_slice_mut())
    }

    /// Parse a standard (TC39) decorator expression following the `@` token.
    ///
    /// DecoratorExpression:
    ///   @ IdentifierReference
    ///   @ DecoratorMemberExpression
    ///   @ DecoratorCallExpression
    ///   @ DecoratorParenthesizedExpression
    pub(crate) fn parse_standard_decorator(&mut self) -> Result<ExprNodeIndex, Error> {
        let p = self;

        // @(Expression) — parenthesized, any expression allowed
        if p.lexer.token == T::TOpenParen {
            p.lexer.next()?;
            let expr = p.parse_expr(Level::Lowest)?;
            p.lexer.expect(T::TCloseParen)?;
            return Ok(expr);
        }

        // Must start with an identifier
        if p.lexer.token != T::TIdentifier {
            p.lexer.expect(T::TIdentifier)?;
            return Err(crate::Error::SyntaxError);
        }

        let loc = p.lexer.loc();
        let ident = p.lexer.identifier;
        let ref_ = p.store_name_in_ref(ident);
        let mut expr = p.new_expr(
            E::Identifier {
                ref_,
                ..Default::default()
            },
            loc,
        );
        p.lexer.next()?;

        loop {
            match p.lexer.token {
                T::TExclamation => {
                    // Skip over TypeScript non-null assertions
                    if p.lexer.has_newline_before {
                        break;
                    }
                    if !Self::IS_TYPESCRIPT_ENABLED {
                        p.lexer.unexpected()?;
                        return Err(crate::Error::SyntaxError);
                    }
                    p.lexer.next()?;
                }

                T::TDot | T::TQuestionDot => {
                    // The grammar for "DecoratorMemberExpression" currently forbids "?."
                    if p.lexer.token == T::TQuestionDot {
                        p.log().add_range_error(
                            Some(p.source),
                            p.lexer.range(),
                            b"Optional chaining is not allowed in decorator expressions; wrap the expression in parentheses to use it as a decorator",
                        );
                    }
                    p.lexer.next()?;

                    if p.lexer.token == T::TPrivateIdentifier && p.allow_private_identifiers {
                        let name = p.lexer.identifier;
                        let name_loc = p.lexer.loc();
                        p.lexer.next()?;
                        let ref_ = p.store_name_in_ref(name);
                        let index = p.new_expr(E::PrivateIdentifier { ref_ }, name_loc);
                        expr = p.new_expr(
                            E::Index {
                                target: expr,
                                index,
                                optional_chain: None,
                                is_import_property_use: false,
                            },
                            loc,
                        );
                    } else {
                        if !p.lexer.is_identifier_or_keyword() {
                            p.lexer.expect(T::TIdentifier)?;
                            return Err(crate::Error::SyntaxError);
                        }
                        let name = E::Str::new(p.lexer.identifier);
                        let name_loc = p.lexer.loc();
                        p.lexer.next()?;
                        expr = p.new_expr(
                            E::Dot {
                                target: expr,
                                name,
                                name_loc,
                                ..Default::default()
                            },
                            loc,
                        );
                    }
                }

                T::TOpenParen => {
                    p.note_call_of(&expr);
                    let args = p.parse_call_args()?;
                    expr = p.new_expr(
                        E::Call {
                            kind: E::CallKind::of(&expr),
                            target: expr,
                            args: args.list,
                            close_paren_loc: args.loc,
                            ..Default::default()
                        },
                        loc,
                    );

                    // The grammar for "DecoratorCallExpression" is terminal
                    if p.lexer.token == T::TDot {
                        p.log().add_range_error(
                            Some(p.source),
                            p.lexer.range(),
                            b"A decorator call expression cannot be followed by a property access; wrap the expression in parentheses to use it as a decorator",
                        );
                        continue;
                    }
                    break;
                }

                _ => {
                    // "@x<y>" / "@x.y<z>"
                    let type_args_lo = p.lexer.start as u32;
                    let less_than = p.lexer.loc();
                    if Self::IS_TYPESCRIPT_ENABLED
                        && p.skip_type_script_type_arguments::<{ TypeArgumentsIn::Type }>()?
                    {
                        p.ts_strip_blank_from(type_args_lo);
                        p.lexer.record_type_arguments(less_than);
                        continue;
                    }
                    break;
                }
            }
        }

        Ok(expr)
    }

    pub(crate) fn parse_type_script_namespace_stmt(
        &mut self,
        loc: bun_ast::Loc,
        opts: &mut ParseStatementOptions,
    ) -> Result<Stmt, Error> {
        let p = self;
        // "namespace foo {}";
        let name_loc = p.lexer.loc();
        let name_text = p.lexer.identifier;
        // amaro rejects the deprecated identifier-named `module N {}` form
        // (in `declare` contexts too) before doing anything else.
        if p.ts_strip_active()
            && p.lexer.token == T::TIdentifier
            && p.source.contents[loc.to_usize()..].starts_with(b"module")
        {
            p.ts_strip_record_span(
                EntryKind::Unsupported(UnsupportedKind::ModuleKeyword),
                loc.start as u32,
                u32::try_from(p.lexer.end).expect("int cast"),
            );
        }
        p.lexer.next()?;

        // Generate the namespace object
        let mut exported_members =
            p.get_or_create_exported_namespace_members(name_text, opts.is_export());
        let ns_member_data = TSNamespaceMemberData::Namespace(exported_members);

        // Declare the namespace and create the scope
        let mut name = LocRef {
            loc: name_loc,
            ref_: Ref::NONE,
        };
        p.push_scope_for_parse_pass(ScopeKind::Entry, loc);
        // Named after the body is parsed, when the names to avoid are known.
        let arg_ref = p.new_symbol(SymbolKind::Hoisted, b"");
        p.current_scope.ts_namespace = Some(p.arena.alloc(TSNamespaceScope {
            arg_ref,
            exported_members,
            property_accesses: Default::default(),
            is_enum_scope: false,
        }));

        let old_has_non_local_export_declare_inside_namespace =
            p.has_non_local_export_declare_inside_namespace;
        let old_fn_or_arrow_data = p.fn_or_arrow_data_parse.clone();
        let had_await_binding = p.has_await_binding;
        p.has_non_local_export_declare_inside_namespace = false;
        p.fn_or_arrow_data_parse = FnOrArrowDataParse {
            is_this_disallowed: true,
            is_return_disallowed: true,
            // parse_fn.rs reads is_top_level to consume a react-hooks
            // suppression after a namespace member function; every other
            // consumer is gated on allow_await == AllowExpr (AllowIdent here).
            is_top_level: old_fn_or_arrow_data.is_top_level,
            ..Default::default()
        };

        // Parse the statements inside the namespace
        let mut stmts: BumpVec<'_, Stmt> = BumpVec::new_in(p.arena);
        if p.lexer.token == T::TDot {
            let dot_loc = p.lexer.loc();
            p.lexer.next()?;

            let mut _opts = ParseStatementOptions {
                export: Export::Named,
                scope: StatementScope::Namespace,
                is_typescript_declare: opts.is_typescript_declare,
                ..ParseStatementOptions::default()
            };
            if !p.stack_check.is_safe_to_recurse() {
                return Err(crate::Error::StackOverflow);
            }
            let inner = p.parse_type_script_namespace_stmt(dot_loc, &mut _opts)?;
            if !(p.ts_strip_active() && matches!(inner.data, StmtData::STypeScript(_))) {
                stmts.push(inner);
            }
        } else if opts.is_typescript_declare && p.lexer.token != T::TOpenBrace {
            p.lexer.expect_or_insert_semicolon()?;
        } else {
            p.lexer.expect(T::TOpenBrace)?;
            let mut _opts = ParseStatementOptions {
                scope: StatementScope::Namespace,
                is_typescript_declare: opts.is_typescript_declare,
                // The body becomes a function body when the namespace is lowered, and tsc keeps its prologue.
                allow_directive_prologue: true,
                ..ParseStatementOptions::default()
            };
            stmts = p.parse_stmts_up_to(T::TCloseBrace, &mut _opts)?;
            p.lexer.next()?;
        }
        let has_non_local_export_declare_inside_namespace =
            p.has_non_local_export_declare_inside_namespace;
        p.has_non_local_export_declare_inside_namespace =
            old_has_non_local_export_declare_inside_namespace;
        p.fn_or_arrow_data_parse = old_fn_or_arrow_data;
        p.has_await_binding = had_await_binding;

        // Add any exported members from this namespace's body as members of the
        // associated namespace object.
        for stmt in stmts.iter() {
            match &stmt.data {
                StmtData::SFunction(func) => {
                    if func.func.flags.contains(flags::Function::IsExport) {
                        let locref = func.func.name.unwrap();
                        let ref_ = locref.ref_;
                        let fn_name = p.symbols[ref_.inner_index() as usize].original_name;
                        exported_members.put(
                            fn_name,
                            TSNamespaceMember {
                                loc: locref.loc,
                                data: TSNamespaceMemberData::Property,
                            },
                        );
                        p.ref_to_ts_namespace_member
                            .insert(ref_, TSNamespaceMemberData::Property);
                    }
                }
                StmtData::SClass(class) => {
                    if class.is_export {
                        let locref = class.class.class_name.unwrap();
                        let ref_ = locref.ref_;
                        let class_name = p.symbols[ref_.inner_index() as usize].original_name;
                        exported_members.put(
                            class_name,
                            TSNamespaceMember {
                                loc: locref.loc,
                                data: TSNamespaceMemberData::Property,
                            },
                        );
                        p.ref_to_ts_namespace_member
                            .insert(ref_, TSNamespaceMemberData::Property);
                    }
                }
                StmtData::SNamespace(ns) => {
                    if ns.is_export {
                        let ref_ = ns.name.ref_;
                        if let Some(member_data) = p.ref_to_ts_namespace_member.get(&ref_) {
                            let member_data = clone_ts_member_data(member_data);
                            let ns_name = p.symbols[ref_.inner_index() as usize].original_name;
                            exported_members.put(
                                ns_name,
                                TSNamespaceMember {
                                    data: clone_ts_member_data(&member_data),
                                    loc: ns.name.loc,
                                },
                            );
                            p.ref_to_ts_namespace_member.insert(ref_, member_data);
                        }
                    }
                }
                StmtData::SEnum(ns) => {
                    if ns.is_export {
                        let ref_ = ns.name.ref_;
                        if let Some(member_data) = p.ref_to_ts_namespace_member.get(&ref_) {
                            let member_data = clone_ts_member_data(member_data);
                            let enum_name = p.symbols[ref_.inner_index() as usize].original_name;
                            exported_members.put(
                                enum_name,
                                TSNamespaceMember {
                                    data: clone_ts_member_data(&member_data),
                                    loc: ns.name.loc,
                                },
                            );
                            p.ref_to_ts_namespace_member.insert(ref_, member_data);
                        }
                    }
                }
                StmtData::SLocal(local) => {
                    if local.is_export {
                        for decl in local.decls.slice() {
                            p.define_exported_namespace_binding(
                                &mut exported_members,
                                decl.binding,
                            );
                        }
                    }
                }
                _ => {}
            }
        }

        // Import assignments may be only used in type expressions, not value
        // expressions. If this is the case, the TypeScript compiler removes
        // them entirely from the output. That can cause the namespace itself
        // to be considered empty and thus be removed.
        let has_no_values = stmts.iter().all(|stmt| match &stmt.data {
            StmtData::SLocal(local) => local.origin.is_ts_import_equals() && !local.is_export,
            // Whether this is a statement depends on `--legal-comments`.
            StmtData::SComment(it) => !bun_ast::trivia::is_marked_comment(it.text.slice()),
            _ => false,
        });

        // TypeScript omits namespaces without values. These namespaces
        // are only allowed to be used in type expressions. They are
        // allowed to be exported, but can also only be used in type
        // expressions when imported. So we shouldn't count them as a
        // real export either.
        //
        // TypeScript also strangely counts namespaces containing only
        // "export declare" statements as non-empty even though "declare"
        // statements are only type annotations. We cannot omit the namespace
        // in that case. See https://github.com/evanw/esbuild/issues/1158.
        if (has_no_values && !has_non_local_export_declare_inside_namespace)
            || opts.is_typescript_declare
        {
            p.pop_and_discard_scope();
            if opts.scope.is_module() {
                p.local_type_names.put(name_text, true);
            }
            return Ok(p.erased_stmt(loc));
        }

        // Reaching here means the namespace has runtime output, which
        // strip-only mode cannot express.
        p.ts_strip_reject(UnsupportedKind::Namespace, loc.start as u32);

        if !opts.is_typescript_declare {
            // Avoid a collision with the namespace closure argument variable if the
            // namespace exports a symbol with the same name as the namespace itself:
            //
            //   namespace foo {
            //     export let foo = 123
            //     console.log(foo)
            //   }
            //
            // TypeScript generates the following code in this case:
            //
            //   var foo;
            //   (function (foo_1) {
            //     foo_1.foo = 123;
            //     console.log(foo_1.foo);
            //   })(foo || (foo = {}));
            //
            let arg_name = if p.current_scope.members.contains_key(name_text) {
                // Add a "_" to make tests easier to read, since non-bundler tests don't
                // run the renamer. Keep adding "_" until the argument does not collide
                // with a symbol declared in the namespace body: paths that skip the
                // renamer (runtime transpiler, Bun.Transpiler, `bun build --no-bundle`)
                // print symbols by their original name, so a colliding argument would
                // re-declare a block-scoped member:
                //
                //   namespace m { class m {} class _m {} }
                //
                // Candidates are built in the parse arena; the
                // chosen one becomes the symbol's original name and is freed together
                // with the rest of the AST arena.
                let mut underscores: usize = 1;
                loop {
                    let candidate: &'a mut [u8] = p
                        .arena
                        .alloc_slice_fill_copy(underscores + name_text.len(), b'_');
                    candidate[underscores..].copy_from_slice(name_text);
                    if !p.current_scope.members.contains_key(candidate) {
                        break &*candidate;
                    }
                    underscores += 1;
                }
            } else {
                // Not a member: a reference to the name inside the namespace
                // resolves to a merged sibling's export of that name first.
                name_text
            };
            p.symbols[arg_ref.inner_index() as usize].original_name = arg_name;
            // Named in this scope so that no binding inside shadows it.
            VecExt::append(&mut p.current_scope.generated, arg_ref);
        }
        p.pop_scope();

        if !opts.is_typescript_declare {
            name.ref_ = p.declare_symbol(SymbolKind::TsNamespace, name_loc, name_text);
            p.ref_to_ts_namespace_member
                .insert(name.ref_, ns_member_data);
        }

        // S::Namespace.stmts is `StoreSlice<Stmt>` (arena slice). BumpVec → bump slice.
        let stmts_slice: &'a mut [Stmt] = stmts.into_bump_slice_mut();
        Ok(p.s(
            S::Namespace {
                name,
                arg: arg_ref,
                stmts: bun_ast::StoreSlice::new_mut(stmts_slice),
                is_export: opts.is_export(),
            },
            loc,
        ))
    }

    pub(crate) fn parse_type_script_import_equals_stmt(
        &mut self,
        loc: bun_ast::Loc,
        opts: &mut ParseStatementOptions,
        default_name_loc: bun_ast::Loc,
        default_name: &'a [u8],
    ) -> Result<Stmt, Error> {
        let p = self;
        p.lexer.expect(T::TEquals)?;

        let kind = js_ast::LocalKind::KConst;
        let name = p.lexer.identifier;
        let target_ref = p.store_name_in_ref(name);
        let target_loc = p.lexer.loc();
        let target = p.new_expr(
            E::Identifier {
                ref_: target_ref,
                ..Default::default()
            },
            target_loc,
        );
        let mut value = target;
        p.lexer.expect(T::TIdentifier)?;

        if name == b"require" && p.lexer.token == T::TOpenParen {
            // "import ns = require('x')"
            p.lexer.next()?;
            let path_estr = p.lexer.to_e_string()?;
            let path_loc = p.lexer.loc();
            let path = p.new_expr(path_estr, path_loc);
            p.lexer.expect(T::TStringLiteral)?;
            p.lexer.expect(T::TCloseParen)?;
            if !opts.is_typescript_declare {
                p.has_typescript_commonjs_syntax = true;
                let args = ExprNodeList::init_one(path);
                let close_paren_loc = p.lexer.loc();
                value = p.new_expr(
                    E::Call {
                        kind: E::CallKind::of(&target),
                        target,
                        close_paren_loc,
                        args,
                        ..Default::default()
                    },
                    loc,
                );
            }
        } else {
            // "import Foo = Bar"
            // "import Foo = Bar.Baz"
            let mut prev_value = value;
            while p.lexer.token == T::TDot {
                p.lexer.next()?;
                let dot_name = E::Str::new(p.lexer.identifier);
                let dot_name_loc = p.lexer.loc();
                value = p.new_expr(
                    E::Dot {
                        target: prev_value,
                        name: dot_name,
                        name_loc: dot_name_loc,
                        ..Default::default()
                    },
                    loc,
                );
                p.lexer.expect(T::TIdentifier)?;
                prev_value = value;
            }
        }

        p.lexer.expect_or_insert_semicolon()?;

        if opts.is_typescript_declare {
            // "import type foo = require('bar');"
            // "import type foo = bar.baz;"
            return Ok(p.erased_stmt(loc));
        }

        // A live `import foo = …` has runtime semantics strip mode cannot
        // express.
        p.ts_strip_reject(UnsupportedKind::ImportEquals, loc.start as u32);

        let ref_ = p.declare_symbol(SymbolKind::Constant, default_name_loc, default_name);
        let binding = p.b(B::Identifier { r#ref: ref_ }, default_name_loc);
        let decls = G::DeclList::init_one(G::Decl {
            binding,
            value: Some(value),
        });
        Ok(p.s(
            S::Local {
                kind,
                decls,
                is_export: opts.is_export(),
                origin: S::LocalOrigin::TsImportEquals,
            },
            loc,
        ))
    }

    pub(crate) fn parse_typescript_enum_stmt(
        &mut self,
        loc: bun_ast::Loc,
        opts: &mut ParseStatementOptions,
    ) -> Result<Stmt, Error> {
        let p = self;
        p.lexer.expect(T::TEnum)?;
        let name_loc = p.lexer.loc();
        let name_text = p.lexer.identifier;
        p.lexer.expect(T::TIdentifier)?;
        let mut name = LocRef {
            loc: name_loc,
            ref_: Ref::NONE,
        };

        // Generate the namespace object
        let mut arg_ref: Ref = Ref::NONE;
        let mut exported_members =
            p.get_or_create_exported_namespace_members(name_text, opts.is_export());

        // Declare the enum and create the scope
        if !opts.is_typescript_declare {
            name.ref_ = p.declare_symbol(SymbolKind::TsEnum, name_loc, name_text);
            p.push_scope_for_parse_pass(ScopeKind::Entry, loc);
            // Overwrite allowed: on a forbidden redeclaration `declare_symbol` returns
            // the existing ref for every colliding enum, so the key repeats; the value
            // is the same map `get_or_create_exported_namespace_members` already reused.
            p.ref_to_ts_namespace_member.insert(
                name.ref_,
                TSNamespaceMemberData::Namespace(exported_members),
            );
        }

        p.lexer.expect(T::TOpenBrace)?;

        let old_fn_or_arrow_data = p.fn_or_arrow_data_parse.clone();
        p.fn_or_arrow_data_parse = FnOrArrowDataParse {
            is_this_disallowed: true,
            // See the namespace body: preserve is_top_level for parse_fn.rs's
            // react-hooks suppression consume.
            is_top_level: old_fn_or_arrow_data.is_top_level,
            ..Default::default()
        };

        // Parse the body
        let mut values: BumpVec<'_, EnumValue> = BumpVec::new_in(p.arena);
        while p.lexer.token != T::TCloseBrace {
            // Parse the name
            let (name, needs_symbol) = if p.lexer.token == T::TStringLiteral {
                let name = p.lexer.utf8_string_value()?;
                (name, js_lexer::is_identifier(name))
            } else if p.lexer.is_identifier_or_keyword() {
                (p.lexer.identifier, true)
            } else {
                p.lexer.expect(T::TIdentifier)?;
                // error early, name is still `undefined`
                return Err(crate::Error::SyntaxError);
            };
            let mut value = EnumValue {
                loc: p.lexer.loc(),
                ref_: Ref::NONE,
                name: js_ast::StoreStr::new(name),
                value: None,
            };
            p.lexer.next()?;

            // Identifiers can be referenced by other values
            if !opts.is_typescript_declare && needs_symbol {
                value.ref_ = p.declare_symbol(SymbolKind::Other, value.loc, name);
            }

            // Parse the initializer
            if p.lexer.token == T::TEquals {
                p.lexer.next()?;
                value.value = Some(p.parse_expr(Level::Comma)?);
            }

            let value_loc = value.loc;
            values.push(value);

            exported_members.put(
                name,
                TSNamespaceMember {
                    loc: value_loc,
                    data: TSNamespaceMemberData::EnumProperty,
                },
            );

            if p.lexer.token != T::TComma && p.lexer.token != T::TSemicolon {
                break;
            }

            p.lexer.next()?;
        }

        p.fn_or_arrow_data_parse = old_fn_or_arrow_data;

        if !opts.is_typescript_declare {
            // Avoid a collision with the enum closure argument variable if the
            // enum exports a symbol with the same name as the enum itself:
            //
            //   enum foo {
            //     foo = 123,
            //     bar = foo,
            //   }
            //
            // TypeScript generates the following code in this case:
            //
            //   var foo;
            //   (function (foo) {
            //     foo[foo["foo"] = 123] = "foo";
            //     foo[foo["bar"] = 123] = "bar";
            //   })(foo || (foo = {}));
            //
            // Whereas in this case:
            //
            //   enum foo {
            //     bar = foo as any,
            //   }
            //
            // TypeScript generates the following code:
            //
            //   var foo;
            //   (function (foo) {
            //     foo[foo["bar"] = foo] = "bar";
            //   })(foo || (foo = {}));
            if p.current_scope.members.contains_key(name_text) {
                // Add a "_" to make tests easier to read, since non-bundler tests don't
                // run the renamer. For external-facing things the renamer will avoid
                // collisions automatically so this isn't important for correctness.
                // PERF: strings::cat heap-allocates — could allocate into p.arena.
                let prefixed = strings::append(b"_", name_text);
                let prefixed: &'a [u8] = p.arena.alloc_slice_copy(&prefixed);
                arg_ref = p.new_symbol(SymbolKind::Hoisted, prefixed);
                VecExt::append(&mut p.current_scope.generated, arg_ref);
            } else {
                arg_ref = p.declare_symbol(SymbolKind::Hoisted, name_loc, name_text);
            }
            p.ref_to_ts_namespace_member
                .insert(arg_ref, TSNamespaceMemberData::Namespace(exported_members));
            p.current_scope.ts_namespace = Some(p.arena.alloc(TSNamespaceScope {
                arg_ref,
                exported_members,
                property_accesses: Default::default(),
                is_enum_scope: true,
            }));

            p.pop_scope();
        }

        p.lexer.expect(T::TCloseBrace)?;

        if opts.is_typescript_declare {
            if opts.scope.is_namespace() && opts.is_export() {
                p.has_non_local_export_declare_inside_namespace = true;
            }

            return Ok(p.erased_stmt(loc));
        }

        p.ts_strip_reject(UnsupportedKind::Enum, loc.start as u32);

        p.has_enum_stmts = true;

        Ok(p.s(
            S::Enum {
                name,
                arg: arg_ref,
                values: bun_ast::StoreSlice::new_mut(values.into_bump_slice_mut()),
                is_export: opts.is_export(),
            },
            loc,
        ))
    }
}
