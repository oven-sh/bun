use super::decorators::FormatDecorators;
use super::flow::is_declared_class;
use super::function::{FormatFunctionBody, write_parameters_and_return_type};
use super::function_type::{write_accessor_keyword, write_ts_call_signature_declaration};
use super::parameters::FormatFormalParameters;
use super::program::{FormatStatements, is_next_line_empty_after};
use super::semicolon::OptionalSemicolon;
use super::type_parameters::{FormatTSTypeParametersOptions, type_arguments, type_parameters};
use crate::cursor::extend_node;
use crate::js::attach::Marker;
use crate::js::format::{
    FormatTypeAnnotation, format_name, format_node, identifier, name_without_comments,
};
use crate::js::parentheses::expression::needs_parentheses;
use crate::js::print::proposals::declarations::{
    line_before_first_heritage_clause, name_keeps_its_escapes,
};
use crate::js::utils::assignment_like::AssignmentLike;
use crate::js::utils::format_node_without_trailing_comments::FormatNodeWithoutTrailingComments;
use crate::js::utils::object::{
    format_computed_or_property_key, key_loses_quotes, key_requires_quotes,
};
use crate::js::utils::statement_body::write_space_before_body;
use crate::js::utils::string::{FormatLiteralStringToken, StringLiteralParentKind};
use crate::js::utils::typecast::{
    comments_of_expression, has_comments_that_count, is_cast_target,
    is_chain_expression_without_comments,
};
use crate::js::utils::typescript::without_lone_operator;
use crate::prelude::*;
use crate::{format_args, write};

fn has_modifier(member: Member<'_>, flag: Flags) -> bool {
    member.modifiers().iter().any(|it| it.flag() == flag)
}

/// The `{ .. }` of a class. Prettier's `printClassBody`.
fn write_class_body<'a>(class: Class<'a>, f: &mut Formatter<'a>) {
    if class.members().is_empty() {
        let comments = dangling_comments(AstNodes::ClassBody(class)).with_block_indent();
        return write!(f, ["{", comments, "}"]);
    }
    let is_consistent = f.options().quote_properties.is_consistent();
    if is_consistent {
        let quote_needed = class.members().iter().any(|member| {
            matches!(
                member.kind(),
                MemberKind::Property | MemberKind::Method | MemberKind::Getter | MemberKind::Setter
            ) && member
                .key()
                .is_some_and(|key| key_requires_quotes(key, member.as_ast_nodes(), f))
        });
        f.context_mut().push_quote_needed(quote_needed);
    }

    let members = format_with(|f| {
        let mut iter = class.members().iter().peekable();
        let mut previous = None;
        while let Some(element) = iter.next() {
            match previous.replace(element) {
                None => {}
                Some(previous) if has_empty_line_between(previous, element, f) => {
                    write!(f, empty_line())
                }
                Some(_) => write!(f, hard_line_break()),
            }
            let next_element = iter.peek().copied();
            write!(
                f,
                FormatClassElementWithSemicolon {
                    element,
                    next_element
                }
            );
        }
    });
    write!(f, ["{", block_indent(&members), "}"]);

    if is_consistent {
        f.context_mut().pop_quote_needed();
    }
}

/// `a = 1⏎⏎;[b] = 2`: Prettier looks for an empty line after a member. oxfmt looks for one before the next.
fn empty_line_is_searched_before_member(f: &Formatter<'_>) -> bool {
    f.options().flavor.is_oxfmt()
}

/// True if there's an empty line between `element` and the member before it.
fn has_empty_line_between<'a>(
    previous: Member<'a>,
    element: Member<'a>,
    f: &Formatter<'a>,
) -> bool {
    if !empty_line_is_searched_before_member(f) {
        return is_next_line_empty_after(previous, f);
    }
    let span = element.span();
    // `a() {}⏎// comment⏎;⏎⏎b() {}`: the comment leads `b`, and the empty line is after the comment.
    let has_comments = !f.is_quiet() && f.comments().is_owner(Node::Member(element));
    let comment_before_stray_semicolon = match has_comments {
        true => (f.comments().of_node(element.as_ast_nodes()).leading.first())
            .filter(|comment| comment.next_token_start() != span.start),
        false => None,
    };
    if let Some(comment) = comment_before_stray_semicolon {
        return crate::text::is_previous_line_empty(
            f.source_text().as_bytes(),
            comment.span().start as usize,
        );
    }
    f.lines_before(span) > 1
}

/// A member of a class, an interface or a type literal.
pub(crate) fn write_member<'a>(member: Member<'a>, f: &mut Formatter<'a>) {
    match member.as_ast_nodes() {
        AstNodes::MethodDefinition(_) => write_method_definition(member, f),
        AstNodes::PropertyDefinition(_) => AssignmentLike::PropertyDefinition(member).fmt(f),
        AstNodes::AccessorProperty(_) => AssignmentLike::AccessorProperty(member).fmt(f),
        AstNodes::StaticBlock(_) => write_static_block(member, f),
        AstNodes::TSIndexSignature(_) => write_ts_index_signature(member, f),
        AstNodes::TSPropertySignature(_) if signature_is_a_group(f) => {
            let signature = format_with(|f| super::ts_types::write_ts_signature(member, f));
            write!(f, group(&signature));
        }
        _ => super::ts_types::write_ts_signature(member, f),
    }
}

/// Prettier prints `[/* comment */⏎a]: B` on one line, and oxfmt keeps the line break. Only a comment has line breaks
/// that are in no other group.
pub(super) fn signature_is_a_group(f: &Formatter<'_>) -> bool {
    !f.is_quiet() && !f.options().flavor.is_oxfmt()
}

/// `a: /* comment */⏎B`: see [`signature_is_a_group`]. For oxfmt the type is a group if a comment follows the `:`.
pub(super) fn type_of_signature_is_a_group<'a>(ty: TypeNode<'a>, f: &Formatter<'a>) -> bool {
    !f.is_quiet() && f.options().flavor.is_oxfmt() && {
        let owned = (f.comments()).of_node(without_lone_operator(ty).as_ast_nodes());
        (owned.leading.first()).is_some_and(|it| it.span().end <= ty.span().start)
    }
}

/// True if the last that's printed of `modifier_flags`, which are modifiers of `member`, must be on the same line as what
/// follows. With a line break after it, it would be parsed as a member name. A line break is fine after `static`, `get`,
/// `set` and `*`.
fn last_modifier_must_stay_on_name_line(member: Member<'_>, modifier_flags: Flags) -> bool {
    let function = member.func();
    if matches!(member.kind(), MemberKind::Getter | MemberKind::Setter)
        || function.is_some_and(Func::is_generator)
    {
        return false;
    }
    if function.is_some_and(Func::is_async) {
        return true;
    }
    // Checked from the last modifier printed to the first. `IN` and `OUT` are Flow's `+` and `-`.
    if modifier_flags.intersects(Flags::IN | Flags::OUT) {
        return false;
    }
    if modifier_flags
        .intersects(Flags::ABSTRACT | Flags::OVERRIDE | Flags::READONLY | Flags::ACCESSOR)
    {
        return true;
    }
    !modifier_flags.contains(Flags::STATIC)
        && modifier_flags
            .intersects(Flags::AMBIENT | Flags::PUBLIC | Flags::PROTECTED | Flags::PRIVATE)
}

/// In `static // comment⏎async a() {}` the modifiers aren't nodes, so the comment is attached to the name as a leading
/// comment. Prettier and oxfmt print `static async // comment⏎a() {}`, which declares a field `async` and a method that
/// is neither static nor async. This prints those comments before the first modifier instead. The code that prints the
/// name skips them because they're already marked as printed.
pub(crate) fn write_comments_between_modifiers<'a>(member: Member<'a>, f: &mut Formatter<'a>) {
    if f.is_quiet() {
        return;
    }
    let mut flags: Flags = member.modifiers().iter().map(Modifier::flag).collect();
    let is_flow = f.file().is_flow();
    // In an abstract class `flow-parser` takes a line break after the others too, but not before `+` or `-`.
    if is_flow
        && !f.context().has_babel_tree()
        && matches!(member.parent(), Node::Class(it) if it.flags().contains(Flags::ABSTRACT))
        && (member.modifiers().last()).is_some_and(|it| it.token_span().len() > 1)
    {
        flags &= Flags::ACCESSOR;
    }
    // Flow's `Variance` is a node, which is printed last.
    let variance = (member.modifiers().iter())
        .filter(|it| is_flow && it.is_flow_variance())
        .map(|it| {
            (
                it.token_span(),
                flags - (Flags::IN | Flags::OUT | Flags::READONLY),
            )
        });
    let key = (member.key().filter(|key| !key.is_computed()))
        .map(|key| (key.inner_span(f.file()), flags));
    for (span, flags_before) in variance.chain(key) {
        let comments = f.comments().of_name(span.start).leading;
        if (comments.iter()).any(|it| it.has_newline_after() || it.is_multiline_block())
            && last_modifier_must_stay_on_name_line(member, flags_before)
        {
            write!(f, FormatLeadingComments::Comments(comments));
        }
    }
}

fn write_method_definition<'a>(member: Member<'a>, f: &mut Formatter<'a>) {
    let Some(value) = member.func() else {
        return;
    };
    if !member.modifiers().is_empty() {
        write!(f, FormatDecorators::from_member(member));
        write_comments_between_modifiers(member, f);
        for (flag, keyword) in [
            (Flags::PUBLIC, "public "),
            (Flags::PROTECTED, "protected "),
            (Flags::PRIVATE, "private "),
            (Flags::STATIC, "static "),
            (Flags::ABSTRACT, "abstract "),
            (Flags::OVERRIDE, "override "),
        ] {
            // An error, and not in typescript-estree's tree.
            let is_dropped = flag == Flags::OVERRIDE
                && member.constructor_keyword().is_some()
                && !constructor_keeps_override(f);
            if has_modifier(member, flag) && !is_dropped {
                write!(f, keyword);
            }
        }
    }
    write_accessor_keyword(member.kind(), f);
    write!(
        f,
        [
            value.is_async().then_some("async "),
            value.is_generator().then_some("*")
        ]
    );
    let node = AstNodes::MethodDefinition(member);
    match (member.key(), member.constructor_keyword()) {
        (_, Some(keyword)) => write_constructor_keyword(keyword, f),
        (Some(key), None) => format_computed_or_property_key(key, node, f),
        (None, None) => {}
    }
    write!(f, member.flags().contains(Flags::OPTIONAL).then_some("?"));

    // `a(/* prettier-ignore */) {}`: typescript-estree has a `FunctionExpression` here, which is copied up to its end.
    let function = AstNodes::Function(value);
    if !f.is_quiet() && f.comments().is_ignored(function) {
        return format_node(function, f, |_| {});
    }
    // The value of Flow's `AbstractMethodDefinition` is a function type.
    if !value.has_body() && f.file().is_flow() {
        write_ts_call_signature_declaration(value, f);
        super::flow::write_comments_after_signature(value, f);
        return write!(f, OptionalSemicolon);
    }
    format_grouped_parameters_with_return_type_for_method(value, f);

    if value.has_body() {
        return write!(f, FormatFunctionBody(value));
    }
    write!(f, OptionalSemicolon);
}

fn constructor_keeps_override(f: &Formatter<'_>) -> bool {
    f.options().flavor.is_oxfmt() || f.file().is_flow()
}

/// `constructor`, which can be written as a string, and is quoted like any other name.
fn write_constructor_keyword<'a>(keyword: Ident<'a>, f: &mut Formatter<'a>) {
    let span = keyword.span();
    let source = f.source_text().text_for(&span);
    if source.starts_with(b"\"") || source.starts_with(b"'") {
        // Not `"\x63onstructor"`.
        let is_name = source.get(1..source.len().saturating_sub(1)) == Some(b"constructor");
        let is_unquoted = is_name
            && match f.options().quote_properties {
                QuoteProperties::AsNeeded => true,
                QuoteProperties::Preserve => false,
                QuoteProperties::Consistent => !f.context().is_quote_needed(),
            };
        format_name(span, f, |f| match is_unquoted {
            true => write!(f, source_text(span.shrink(1, 1))),
            false => write!(
                f,
                FormatLiteralStringToken::new(source, StringLiteralParentKind::Expression)
            ),
        });
    } else if f.context().is_quote_needed() {
        let quote = f.options().quote_style.as_str();
        format_name(span, f, |f| write!(f, [quote, source_text(span), quote]));
    } else {
        write!(f, identifier(keyword));
    }
}

/// `static { .. }`
fn write_static_block<'a>(member: Member<'a>, f: &mut Formatter<'a>) {
    write!(f, ["static", space(), "{"]);
    match member
        .func()
        .and_then(Func::body_statements)
        .filter(|body| body.iter().any(|it| it.tag() != StmtTag::Empty))
    {
        Some(body) => write!(f, block_indent(&FormatStatements(body))),
        None => write!(
            f,
            dangling_comments(AstNodes::StaticBlock(member)).with_block_indent()
        ),
    }
    write!(f, "}");
}

/// `[key: string]: T`
fn write_ts_index_signature<'a>(member: Member<'a>, f: &mut Formatter<'a>) {
    if f.file().is_flow() {
        super::flow::write_object_type_member(member, f);
        let is_class = matches!(member.parent(), Node::Class(class) if !is_declared_class(class));
        return write!(f, is_class.then_some(OptionalSemicolon));
    }
    let Some(signature) = member.func() else {
        return;
    };
    let node = AstNodes::TSIndexSignature(member);
    let group_start = signature_is_a_group(f).then(|| f.reserve_tag());
    for (flag, keyword) in [(Flags::STATIC, "static"), (Flags::READONLY, "readonly")] {
        if has_modifier(member, flag) {
            write!(f, [keyword, space()]);
        }
    }
    // With one parameter it's more like a computed name than a list, so there's no trailing comma.
    let trailing_separator = match signature.params().len() > 1 {
        true => FormatTrailingCommas::ES5.trailing_separator(f.options()),
        false => TrailingSeparator::Disallowed,
    };
    let parameters = format_with(|f| {
        f.join_with(soft_line_break_or_space())
            .entries_with_trailing_separator(
                signature.params().iter().map(FormatIndexSignatureName),
                ",",
                trailing_separator,
            );
    });
    let is_class = matches!(node.parent(), AstNodes::ClassBody(_));
    write!(f, ["[", group(&soft_block_indent(&parameters)), "]"]);
    if let Some(ty) = signature.return_type() {
        match type_of_signature_is_a_group(ty, f) {
            true => write!(f, group(&FormatTypeAnnotation(ty))),
            false => write!(f, FormatTypeAnnotation(ty)),
        }
    }
    if let Some(start) = group_start {
        f.group_from(start, false);
    }
    write!(f, is_class.then_some(OptionalSemicolon));
}

/// The `key: string` of an index signature.
struct FormatIndexSignatureName<'a>(Param<'a>);

impl Spanned for FormatIndexSignatureName<'_> {
    fn span(&self) -> Span {
        self.0.span()
    }
}

impl<'a> Format<'a> for FormatIndexSignatureName<'a> {
    fn fmt(&self, f: &mut Formatter<'a>) {
        let param = self.0;
        format_node(param.as_ast_nodes(), f, |f| {
            write!(
                f,
                [
                    param.is_rest().then_some("..."),
                    param.pat(),
                    param.is_optional().then_some("?"),
                    param.ty().map(FormatTypeAnnotation)
                ]
            );
            // An error.
            if let Some(default) = param.default() {
                write!(f, [space(), "=", space(), default]);
            }
        });
    }
}

/// `a = class extends (⏎ b.C ⏎) {}`. For oxfmt it's a class like any other.
fn super_class_can_break_in_parentheses<'a>(parent: AstNodes<'a>, f: &Formatter<'a>) -> bool {
    matches!(parent, AstNodes::AssignmentExpression(_)) && !f.options().flavor.is_oxfmt()
}

/// The types after `implements`, or after the `extends` of an interface.
pub(crate) struct FormatClassImplements<'a>(pub(crate) List<'a, TypeNode<'a>>);

impl<'a> Format<'a> for FormatClassImplements<'a> {
    fn fmt(&self, f: &mut Formatter<'a>) {
        f.join_with(soft_line_break_or_space())
            .entries_with_trailing_separator(self.0.iter(), ",", TrailingSeparator::Disallowed);
    }
}

/// Returns the dangling comments of `node` that have `marker`: Prettier's
/// `printDanglingComments(path, options, { marker })`.
pub(crate) fn dangling_comments_with_marker<'a>(
    node: AstNodes<'a>,
    marker: Marker,
    f: &Formatter<'a>,
) -> CommentList<'a> {
    let comments = f.comments().of_node(node).dangling;
    let has_marker = |comment: &Comment<'a>| {
        (f.comments().attachment(*comment)).is_some_and(|attachment| attachment.marker == marker)
    };
    let start = comments.iter().take_while(|it| !has_marker(it)).count();
    let count = comments.iter().skip(start).take_while(has_marker).count();
    comments.slice(start, start + count)
}

/// A class declaration or expression.
#[inline(never)]
pub(crate) fn write_class<'a>(class: Class<'a>, f: &mut Formatter<'a>) {
    match class.owner() {
        Node::Expr(e) if class.decorators().next().is_some() && needs_parentheses(e, f) => {
            match matches!(e.ast_parent(), AstNodes::ExportDefaultDeclaration(_))
                && decorators_in_export_start_a_line(f)
                && (f.comments().of_node(AstNodes::Class(class)).leading).is_empty()
            {
                true => write!(
                    f,
                    [
                        indent(&format_args!(empty_line(), FormatClass(class))),
                        soft_line_break()
                    ]
                ),
                false => write!(f, soft_block_indent(&FormatClass(class))),
            }
        }
        _ => FormatClass(class).fmt(f),
    }
}

/// Prettier's `printDecorators` starts with a line break in an `export` if no comment leads the class, even right after
/// the line break that follows the parenthesis of `export default (@a class {})`.
fn decorators_in_export_start_a_line(f: &Formatter<'_>) -> bool {
    !f.options().flavor.is_oxfmt()
}

struct FormatClass<'a>(Class<'a>);

impl<'a> Format<'a> for FormatClass<'a> {
    fn fmt(&self, f: &mut Formatter<'a>) {
        let class = self.0;
        if class.file().is_flow() && super::flow::write_class(class, f) {
            return;
        }
        let node = AstNodes::Class(class);
        let parent = node.parent();
        let is_expression = matches!(class.owner(), Node::Expr(_));
        let super_class = class.extends();
        let implements = class.implements();

        // An exported class's decorators are written with the `export`, because they can come before it.
        if is_expression
            || !matches!(
                parent,
                AstNodes::ExportNamedDeclaration(_) | AstNodes::ExportDefaultDeclaration(_)
            )
        {
            write!(f, FormatDecorators::new(class.decorators(), node));
        }
        for (flag, keyword) in [(Flags::AMBIENT, "declare"), (Flags::ABSTRACT, "abstract")] {
            if class.modifiers().iter().any(|it| it.flag() == flag) {
                write!(f, [keyword, space()]);
            }
        }
        write!(f, class.keyword().text());

        // See `handle_comment_before_extends_for_oxfmt`.
        let comments_after_keyword = match f.is_quiet() {
            true => CommentList::empty(),
            false => dangling_comments_with_marker(node, Marker::Extends, f),
        };
        // The trailing comments of the name and of the type parameters are indented.
        let head = format_with(|f| {
            if !comments_after_keyword.is_empty() {
                let (on_line_of_keyword, rest) = comments_after_keyword.split_at(
                    (comments_after_keyword.iter())
                        .take_while(|it| !it.has_newline_before())
                        .count(),
                );
                write!(f, FormatTrailingComments::Comments(on_line_of_keyword));
                write!(f, indent(&FormatTrailingComments::Comments(rest)));
            }
            if let Some(id) = class.name() {
                let comments = f.comments().of_name(id.span().start);
                write!(
                    f,
                    [
                        space(),
                        FormatLeadingComments::Comments(comments.leading),
                        format_with(|f| match name_keeps_its_escapes(class, parent) {
                            true => f.write_source_line(id.span()),
                            false => write!(f, name_without_comments(id.span())),
                        }),
                        indent(&FormatTrailingComments::Comments(comments.trailing))
                    ]
                );
            }
            if !class.type_params().is_empty() {
                let options = FormatTSTypeParametersOptions {
                    group_id: Some(f.group_id("type_parameters")),
                    is_type_or_interface_decl: false,
                };
                let type_parameters =
                    type_parameters(class.type_params(), Node::Class(class)).with_options(options);
                write!(
                    f,
                    [
                        FormatNodeWithoutTrailingComments(&type_parameters),
                        indent(&trailing_comments(AstNodes::TSTypeParameterDeclaration(
                            Node::Class(class)
                        )))
                    ]
                );
            }
        });

        let group_mode = !comments_after_keyword.is_empty() || should_group(class, parent, f);

        let format_heritage_clauses = format_with(|f| {
            let first_line = line_before_first_heritage_clause(class);
            let line_before_implements = format_with(|f| match super_class {
                Some(_) => write!(f, soft_line_break_or_space()),
                None => write!(f, first_line),
            });
            if let Some(extends) = super_class {
                let format_extends =
                    format_args!("extends", space(), FormatSuperClass { class, extends });
                match group_mode {
                    true => write!(f, [first_line, group(&format_extends)]),
                    false => write!(f, [space(), format_extends]),
                }
            }

            // Prettier's `printHeritageClauses`
            if !implements.is_empty() {
                let comments = match f.is_quiet() {
                    true => CommentList::empty(),
                    false => dangling_comments_with_marker(node, Marker::Implements, f),
                };
                let format_comments = FormatDanglingComments::Comments {
                    comments,
                    indent: DanglingIndentMode::None,
                };
                let implements = FormatClassImplements(implements);

                if has_multiple_heritage(class) {
                    write!(
                        f,
                        [
                            line_before_implements,
                            format_with(|f| match keeps_empty_lines_before_implements(f) {
                                true => write_comments_with_empty_lines(comments, f),
                                false => write!(
                                    f,
                                    [
                                        format_comments,
                                        (!comments.is_empty()).then_some(hard_line_break())
                                    ]
                                ),
                            }),
                            "implements",
                            group(&soft_line_indent_or_space(&implements))
                        ]
                    );
                } else {
                    let format_inner = format_with(|f| {
                        // See `handle_comment_before_implements_for_oxfmt`.
                        if let Some(last) = comments.last() {
                            write!(f, format_comments);
                            match last.is_line() || last.has_newline_after() {
                                true => write!(f, hard_line_break()),
                                false => write!(f, space()),
                            }
                        }
                        write!(f, ["implements", space(), implements]);
                    });
                    match group_mode {
                        true => write!(f, [line_before_implements, group(&format_inner)]),
                        false => write!(f, [space(), format_inner]),
                    }
                }
            }
        });

        if group_mode {
            let heritage_id = f.group_id("heritageGroup");
            write!(
                f,
                group(&format_args!(head, indent(&format_heritage_clauses)))
                    .with_group_id(Some(heritage_id))
            );
            // Putting the `{` on its own line separates the members from a broken head.
            if !class.members().is_empty() {
                write!(
                    f,
                    if_group_breaks(&hard_line_break()).with_group_id(Some(heritage_id))
                );
            }
        } else {
            write!(f, [head, format_heritage_clauses]);
        }

        write_space_before_body(AstNodes::ClassBody(class), f);
        format_node(AstNodes::ClassBody(class), f, |f| {
            write_class_body(class, f)
        });
    }
}

/// `class A extends B /* comment */⏎<C> {}` is `B<C> /* comment */` for Prettier and `B /* comment */<C>` for oxfmt.
fn super_class_comments_wrap_type_arguments(f: &Formatter<'_>) -> bool {
    !f.options().flavor.is_oxfmt()
}

/// The part after `extends`: the super class with its type arguments. The super class's comments go around both.
struct FormatSuperClass<'a> {
    class: Class<'a>,
    extends: Expr<'a>,
}

impl<'a> Format<'a> for FormatSuperClass<'a> {
    fn fmt(&self, f: &mut Formatter<'a>) {
        let FormatSuperClass { class, extends } = *self;
        // A JSX element writes its own comments, and so does the content of a `ChainExpression`.
        let comments = (!f.is_quiet()
            && super_class_comments_wrap_type_arguments(f)
            && (extends.tag() != ExprTag::Jsx
                || is_cast_target(extends, f)
                || f.comments().is_ignored(extends.as_ast_nodes()))
            && !is_chain_expression_without_comments(extends, f))
        .then(|| comments_of_expression(extends, f));
        let type_arguments = type_arguments(class.extends_args(), Node::Class(class));
        let content = format_with(|f| match comments {
            Some(_) => write!(f, FormatNodeWithoutTrailingComments(&extends)),
            None => write!(f, extends),
        });

        // They're written here, so `extends` doesn't write them again.
        if let Some(comments) = comments {
            // `extends a⏎// prettier-ignore⏎.b`: the comment leads `a.b`, and is copied with it.
            let is_copied = |comment: &Comment<'a>| {
                comments.is_ignored && comment.span().start >= extends.span().start
            };
            let count = (comments.leading.iter())
                .take_while(|it| !is_copied(it))
                .count();
            let leading_comments = comments.leading.slice(0, count);
            write!(f, FormatLeadingComments::Comments(leading_comments));
        }
        // Prettier's `printSuperClass`.
        if super_class_can_break_in_parentheses(AstNodes::Class(class).parent(), f) {
            let content = content.memoized();
            write!(
                f,
                group(&format_args!(
                    if_group_breaks(&format_args!("(", soft_block_indent(&content), ")")),
                    if_group_fits_on_line(&content)
                ))
            );
        } else {
            content.fmt(f);
        }
        write!(f, type_arguments);
        if let Some(comments) = comments {
            write!(f, FormatTrailingComments::Comments(comments.trailing));
        }
    }
}

/// Prettier's `hasMultipleHeritage`.
fn has_multiple_heritage(class: Class<'_>) -> bool {
    usize::from(class.extends().is_some()) + class.implements().len() > 1
}

/// `class A extends B⏎// comment⏎⏎implements C {}`: oxfmt keeps the empty line after the comment.
fn keeps_empty_lines_before_implements(f: &Formatter<'_>) -> bool {
    f.options().flavor.is_oxfmt()
}

/// Writes each of `comments` on its own line, keeping the empty lines after them.
fn write_comments_with_empty_lines<'a>(comments: CommentList<'a>, f: &mut Formatter<'a>) {
    for index in 0..comments.len() {
        let comments = comments.slice(index, index + 1);
        let is_next_line_empty = (comments.first())
            .is_some_and(|comment| f.source_text().lines_after(comment.span().end) > 1);
        let indent = DanglingIndentMode::None;
        write!(f, FormatDanglingComments::Comments { comments, indent });
        match is_next_line_empty {
            true => write!(f, empty_line()),
            false => write!(f, hard_line_break()),
        }
    }
}

/// Prettier's `shouldPrintClassInGroupMode`: true if the class head is a group that can break before `extends` and
/// `implements`.
fn should_group<'a>(class: Class<'a>, parent: AstNodes<'a>, f: &Formatter<'a>) -> bool {
    let (super_class, implements) = (class.extends(), class.implements());
    if has_multiple_heritage(class) {
        return true;
    }
    if !f.is_quiet() {
        let comments = f.comments();
        let type_parameters = AstNodes::TSTypeParameterDeclaration(Node::Class(class));
        if (class.name()).is_some_and(|id| !comments.of_name(id.span().start).trailing.is_empty())
            || !comments.of_node(type_parameters).trailing.is_empty()
            || super_class.is_some_and(|super_class| has_comments_that_count(super_class, f))
        {
            return true;
        }
    }

    // Prettier's `isMemberExpression(stripChainElementWrappers(e))`.
    let is_member = |mut e: Expr<'a>| {
        while let ExprKind::NonNull(inner) = e.kind() {
            e = inner;
        }
        matches!(e.kind(), ExprKind::Dot { .. } | ExprKind::Index { .. })
    };
    match (super_class, implements.first()) {
        (Some(super_class), _) => {
            !super_class_can_break_in_parentheses(parent, f)
                && class.extends_args().is_empty()
                && is_member(super_class)
        }
        (None, Some(first)) => match first.kind() {
            TypeKind::Heritage { expr, args } => args.is_empty() && is_member(expr),
            TypeKind::Ref { name, args } => args.is_empty() && name.len() > 1,
            _ => false,
        },
        (None, None) => false,
    }
}

/// A member of a class and the `;` after it.
struct FormatClassElementWithSemicolon<'a> {
    element: Member<'a>,
    next_element: Option<Member<'a>>,
}

/// True if a `;` is printed between the property `element` and `next`.
pub(crate) fn has_semicolon_between<'a>(
    element: Member<'a>,
    next: Member<'a>,
    semicolons: Semicolons,
) -> bool {
    let element = FormatClassElementWithSemicolon {
        element,
        next_element: Some(next),
    };
    semicolons.is_always() || element.needs_semicolon()
}

fn is_named(member: Member<'_>, names: &[&[u8]]) -> bool {
    (member.key()).is_some_and(
        |key| matches!(key.kind(), KeyKind::Ident(name) if names.contains(&name.bytes())),
    )
}

fn is_printed_in_quotes<'a>(member: Member<'a>, f: &Formatter<'a>) -> bool {
    member.key().is_some_and(|key| {
        matches!(key.kind(), KeyKind::String(_))
            && (!key_loses_quotes(key, member.as_ast_nodes(), f)
                || f.comments().is_ignored(member.as_ast_nodes()))
    })
}

/// True if `member` has one of `names` in quotes that aren't printed.
pub(super) fn is_named_once_unquoted<'a>(
    member: Member<'a>,
    names: &[&[u8]],
    f: &Formatter<'a>,
) -> bool {
    matches!(member.key().map(Key::kind), Some(KeyKind::String(name)) if names.contains(&name.bytes()))
        && !is_printed_in_quotes(member, f)
}

impl<'a> FormatClassElementWithSemicolon<'a> {
    /// Prettier prints `a = 1; "in"() {}` as `a = 1⏎in() {}`. For flow-parser `a = 1⏎as` is a cast, and `a(): B⏎is`
    /// and `a: B⏎extends` go on with the type. To `a⏎in() {}` it adds the `;` the next time.
    fn next_name_continues_element(&self, f: &Formatter<'a>) -> bool {
        let Some((next, key)) = self.next_element.and_then(|it| Some((it, it.key()?))) else {
            return false;
        };
        let (KeyKind::Ident(name) | KeyKind::String(name)) = key.kind() else {
            return false;
        };
        let (element, is_flow) = (self.element, f.file().is_flow());
        let last_type = || match element.func() {
            // An ignored method is written with its `;`.
            Some(_) if f.comments().is_ignored(element.as_ast_nodes()) => None,
            Some(func) => func.return_type().filter(|_| !func.has_body()),
            None => element.ty().filter(|_| element.init().is_none()),
        };
        let continues = match name.bytes() {
            b"in" | b"instanceof" => element.kind() == MemberKind::Property,
            b"as" | b"satisfies" => {
                element.init().is_some() && is_flow && !f.context().has_babel_tree()
            }
            b"extends" => is_flow && last_type().is_some(),
            b"is" => is_flow && last_type().is_some_and(super::flow::takes_is),
            _ => false,
        };
        continues && key.span(f.file()).start == next.span().start && !is_printed_in_quotes(next, f)
    }

    /// Prettier prints `"get"; a() {}` as `get⏎a() {}`, which is a getter, and Flow's `declare; a` as `declare⏎a`.
    fn name_would_modify_next(&self, f: &Formatter<'a>) -> bool {
        self.element.init().is_none()
            && self.element.ty().is_none()
            && (is_named_once_unquoted(self.element, &[b"static", b"get", b"set"], f)
                || self.next_element.is_some()
                    && f.file().is_flow()
                    && super::flow::is_named_like_modifier(self.element, f)
                    && !is_printed_in_quotes(self.element, f))
    }

    /// Prettier's `shouldPrintSemicolonAfterClassProperty`: true if the property `element` still needs a `;` with
    /// `semi: false`.
    fn needs_semicolon(&self) -> bool {
        let element = self.element;
        // `static;`, `get;`, `set;`
        if element.init().is_none()
            && element.ty().is_none()
            && is_named(element, &[b"static", b"get", b"set"])
        {
            return true;
        }
        let Some(next) = self.next_element else {
            return false;
        };
        let starts = match element.file().is_flow() {
            true => Flags::STATIC,
            false => {
                Flags::STATIC | Flags::PUBLIC | Flags::PROTECTED | Flags::PRIVATE | Flags::READONLY
            }
        };
        let modifiers = (next.modifiers().iter()).fold(Flags::empty(), |all, it| all | it.flag());
        if modifiers.intersects(starts) {
            return false;
        }

        // What follows would be parsed as the rest of this property: `in`, `[a]`, `*a() {}`.
        let is_computed = next.key().is_some_and(Key::is_computed);
        if is_named(next, &[b"in", b"instanceof"]) {
            return true;
        }
        // Flow's `+a`, `-a`, `readonly a`
        if next.kind() == MemberKind::Property
            && next.modifiers().iter().any(Modifier::is_flow_variance)
            && !modifiers.contains(Flags::AMBIENT)
        {
            return true;
        }
        match next.as_ast_nodes() {
            AstNodes::PropertyDefinition(_) => is_computed,
            AstNodes::MethodDefinition(_) => next.func().is_some_and(|value| {
                !value.is_async()
                    && !matches!(next.kind(), MemberKind::Getter | MemberKind::Setter)
                    && (is_computed || value.is_generator())
            }),
            AstNodes::TSIndexSignature(_) => true,
            _ => false,
        }
    }
}

impl<'a> Format<'a> for FormatClassElementWithSemicolon<'a> {
    fn fmt(&self, f: &mut Formatter<'a>) {
        let node = self.element.as_ast_nodes();
        let is_property = self.element.kind() == MemberKind::Property;
        let needs_semi = match f.options().semicolons {
            // An ignored property is written with its `;`.
            Semicolons::Always => is_property && (f.is_quiet() || !f.comments().is_ignored(node)),
            Semicolons::AsNeeded => {
                is_property && (self.needs_semicolon() || self.name_would_modify_next(f))
                    || self.next_name_continues_element(f)
            }
        };
        let is_added_after_comments =
            f.options().semicolons.is_as_needed() && needed_semicolon_is_after_comments(f);
        if !needs_semi || f.is_quiet() || is_added_after_comments {
            return write!(f, [self.element, needs_semi.then_some(";")]);
        }
        // The `;` is part of the member, so the comments that trail the member come after it.
        write!(f, [FormatNodeWithoutTrailingComments(&self.element), ";"]);
        extend_node(self.element.span(), f);
        write!(f, trailing_comments(node));
    }
}

/// Without semicolons, Prettier's `printClassBody` adds the `;` that's needed after the member and its comments:
/// `static /* comment */;`. oxfmt prints `static; /* comment */`
fn needed_semicolon_is_after_comments(f: &Formatter<'_>) -> bool {
    !f.options().flavor.is_oxfmt()
}

/// Prettier's `printMethodValue`: the type parameters, the parameters and the return type of a
/// method.
pub(crate) fn format_grouped_parameters_with_return_type_for_method<'a>(
    func: Func<'a>,
    f: &mut Formatter<'a>,
) {
    // typescript-estree has a `FunctionExpression` in a method, which starts here.
    if !f.is_quiet() {
        write!(f, leading_comments(AstNodes::Function(func)));
    }
    write!(f, type_parameters(func.type_params(), Node::Func(func)));

    group(&format_with(|f| {
        let format_parameters = FormatFormalParameters(func).memoized();
        let format_return_type = func.return_type().map(FormatTypeAnnotation).memoized();

        match should_break_function_parameters(func) {
            true => write!(
                f,
                [
                    group(&format_parameters).should_expand(true),
                    format_return_type
                ]
            ),
            false => {
                write_parameters_and_return_type(func, &format_parameters, &format_return_type, f)
            }
        }
    }))
    .fmt(f);
}

/// `constructor(public x: number, y: number) {}`: if there's more than one parameter and one has a modifier, each goes
/// on its own line.
fn should_break_function_parameters(func: Func<'_>) -> bool {
    func.params().len() > 1
        && func
            .params()
            .iter()
            .any(|param| param.modifiers().iter().any(|it| it.decorator().is_none()))
}
