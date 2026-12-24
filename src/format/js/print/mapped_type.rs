use super::semicolon::OptionalSemicolon;
use crate::js::format::identifier;
use crate::prelude::*;
use crate::{format_args, write};

/// Before a union with each type on its own line, oxfmt prints `K in // comment` and Prettier `K in  // comment`.
fn one_space_before_line_comment_after_in(f: &Formatter<'_>) -> bool {
    f.options().flavor.is_oxfmt()
}

/// `{ readonly [K in T as N]?: V }`
pub(crate) fn write_ts_mapped_type<'a>(
    ty: TypeNode<'a>,
    mapped: Mapped<'a>,
    f: &mut Formatter<'a>,
) {
    let param = mapped.param();
    let key = param.name();

    let format_inner = format_with(|f| {
        if !f.is_quiet() {
            let dangling_comments = f.comments().of_node(AstNodes::TSMappedType(ty)).dangling;
            write_comments_before_bracket(dangling_comments, f);
        }
        match mapped.readonly() {
            MappedModifier::None => {}
            MappedModifier::Add => write!(
                f,
                [
                    mapped.is_readonly_with_plus().then_some("+"),
                    "readonly",
                    space()
                ]
            ),
            MappedModifier::Remove => write!(f, ["-", "readonly", space()]),
        }

        let format_key = format_with(|f| {
            // A comment trailing the key ends up after `in` and brings its own space. Prettier keeps the space after
            // `in` too.
            let comment_brings_its_space = one_space_before_line_comment_after_in(f)
                && !f.is_quiet()
                && (param.constraint())
                    .is_some_and(|constraint| matches!(constraint.kind(), TypeKind::Union(_)))
                && (f.comments().of_name(key.span().start).trailing.iter())
                    .any(|comment| comment.has_newline_after());
            write!(
                f,
                [
                    identifier(key),
                    match comment_brings_its_space {
                        true => " in",
                        false => " in ",
                    },
                    // For a union that fits on the line. This space and the comment's are printed as one.
                    comment_brings_its_space.then_some(space()),
                    param.constraint()
                ]
            );
            if let Some(name_type) = mapped.name_type() {
                write!(f, [" as ", name_type]);
            }
        });
        write!(
            f,
            group(&format_args!("[", soft_block_indent(&format_key), "]"))
        );

        match mapped.optional() {
            MappedModifier::None => {}
            MappedModifier::Add => write!(f, [mapped.is_optional_with_plus().then_some("+"), "?"]),
            MappedModifier::Remove => write!(f, "-?"),
        }
        if let Some(type_annotation) = mapped.ty() {
            write!(f, [":", space(), type_annotation]);
        }
        // Types in a JavaScript file are Flow's, where a mapped type is a property of an object type.
        match f.file().is_javascript() {
            true => write!(f, FormatTrailingCommas::ES5),
            false => write!(f, if_group_breaks(&OptionalSemicolon)),
        }
    });

    write!(
        f,
        [
            "{",
            group(&soft_block_indent_with_maybe_space(
                &format_inner,
                f.options().bracket_spacing.value()
            ))
            // A mapped type with a line break after its `{` in the source stays broken.
            .expand_like_source(f.options().expand, || {
                f.source_text()
                    .has_line_terminator_after_skipping_comments(ty.span().start + 1)
            }),
            "}",
        ]
    );
}

/// The comments between the `{` and the `[`, each on its own line. The last one stays on the `[`'s line if it's there
/// in the source and fits.
fn write_comments_before_bracket<'a>(comments: CommentList<'a>, f: &mut Formatter<'a>) {
    let mut comments = comments.iter().peekable();
    while let Some(comment) = comments.next() {
        f.comments_mut().mark_printed(comment);
        match comments.peek() {
            // Prettier's `mergeNestledJsdocComments`: `/** .. *//** .. */` is one comment.
            Some(next)
                if next.span().start == comment.span().end
                    && comment.is_indentable_block()
                    && next.is_indentable_block() =>
            {
                write!(f, comment)
            }
            Some(_) => write!(f, [comment, hard_line_break()]),
            None if comment.has_newline_after() => write!(f, [comment, hard_line_break()]),
            None => write!(f, group(&format_args!(comment, soft_line_break_or_space()))),
        }
    }
}
