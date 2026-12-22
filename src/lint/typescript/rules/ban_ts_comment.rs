use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::utils::oxlint::after_comment_decoration;
use bun_lint::utils::text::number_to_string;
use bun_lint::utils::ts_utils::get_string_length;

/// Disallow `@ts-<directive>` comments or require descriptions after directives.
pub struct BanTsComment {
    minimum_description_length: f64,
    ts_check: DirectiveConfig,
    ts_expect_error: DirectiveConfig,
    ts_ignore: DirectiveConfig,
    ts_nocheck: DirectiveConfig,
}

enum DirectiveConfig {
    /// `false`, or an object without a `descriptionFormat`
    Allowed,
    /// `true`
    Banned,
    /// `"allow-with-description"`, or with the `descriptionFormat`
    AllowedWithDescription(Option<Box<Regex>>),
}

impl DirectiveConfig {
    fn new(option: Option<&Json>, default: DirectiveConfig) -> DirectiveConfig {
        match option {
            None => default,
            Some(Json::Bool(true)) => DirectiveConfig::Banned,
            Some(Json::String(_)) => DirectiveConfig::AllowedWithDescription(None),
            Some(option) => match Object::of(Some(option)).str("descriptionFormat") {
                None | Some("") => DirectiveConfig::Allowed,
                Some(format) => DirectiveConfig::AllowedWithDescription(Regex::from_option(format.as_bytes(), "").ok().map(Box::new)),
            },
        }
    }
}

const REPLACE_TS_IGNORE_WITH_TS_EXPECT_ERROR: &Message = &Message::new(
    "replaceTsIgnoreWithTsExpectError",
    "Replace \"@ts-ignore\" with \"@ts-expect-error\".",
);
const TS_DIRECTIVE_COMMENT: &Message = &Message::new(
    "tsDirectiveComment",
    "Do not use \"@ts-{{directive}}\" because it alters compilation errors.",
);
const TS_DIRECTIVE_COMMENT_DESCRIPTION_NOT_MATCH_PATTERN: &Message = &Message::new(
    "tsDirectiveCommentDescriptionNotMatchPattern",
    "The description for the \"@ts-{{directive}}\" directive must match the {{format}} format.",
);
const TS_DIRECTIVE_COMMENT_REQUIRES_DESCRIPTION: &Message = &Message::new(
    "tsDirectiveCommentRequiresDescription",
    "Include a description after the \"@ts-{{directive}}\" directive to explain why the @ts-{{directive}} is necessary. The description must be {{minimumDescriptionLength}} characters or longer.",
);
const TS_IGNORE_INSTEAD_OF_EXPECT_ERROR: &Message = &Message::new(
    "tsIgnoreInsteadOfExpectError",
    "Use \"@ts-expect-error\" instead of \"@ts-ignore\", as \"@ts-ignore\" will do nothing if the following line is error-free.",
);

const TS_IGNORE: &[u8] = b"@ts-ignore";

struct MatchedTsDirective<'a> {
    directive: &'static str,
    description: &'a [u8],
}

/// `/^\s*@ts-(?<directive>a|b)(?<description>.*)/` for the `directives` `a` and `b`, on text without line breaks after
/// the directive.
fn match_directive<'a>(text: &'a [u8], directives: [&'static str; 2]) -> Option<MatchedTsDirective<'a>> {
    directive_at(strings::trim_js_whitespace_start(text), &directives)
}

fn directive_at<'a>(text: &'a [u8], directives: &[&'static str]) -> Option<MatchedTsDirective<'a>> {
    let rest = text.strip_prefix(b"@ts-")?;
    directives.iter().find_map(|&directive| {
        Some(MatchedTsDirective {
            directive,
            description: rest.strip_prefix(directive.as_bytes())?,
        })
    })
}

fn find_directive_in_comment(comment: Token<'_>) -> Option<MatchedTsDirective<'_>> {
    const SUPPRESSIONS: [&str; 2] = ["expect-error", "ignore"];
    let value = comment.comment_value();
    if comment.kind() == TokenKind::Line {
        // A pragma has two or three slashes.
        let mut rest = value.strip_prefix(b"/").unwrap_or(value);
        if let Some(pragma) = match_directive(rest, ["check", "nocheck"]) {
            return Some(pragma);
        }
        while let [b'/', after @ ..] = rest {
            rest = after;
        }
        return match_directive(rest, SUPPRESSIONS);
    }
    let mut rest = strings::trim_js_whitespace_start(strings::js_lines(value).last()?);
    while let [b'/' | b'*', after @ ..] = rest {
        rest = after;
    }
    match_directive(rest, SUPPRESSIONS)
}

/// oxlint's `find_ts_comment_directive`, plus the matches it then ignores. Only a `\n` ends a line.
fn oxlint_find_directive_in_comment(comment: Token<'_>) -> Option<MatchedTsDirective<'_>> {
    let (value, kind) = (comment.comment_value(), comment.kind());
    if kind == TokenKind::Shebang {
        return None;
    }
    let line = match strings::last_index_of_char(value, b'\n').filter(|_| kind == TokenKind::Block) {
        Some(at) => value.get(at + 1..)?,
        None => value,
    };
    let found = directive_at(
        after_comment_decoration(line, kind),
        &["expect-error", "ignore", "nocheck", "check"],
    )?;
    // A pragma has two slashes.
    let is_not_pragma = kind == TokenKind::Block || strings::trim_unicode_whitespace_start(value).starts_with(b"/");
    (!(is_not_pragma && matches!(found.directive, "check" | "nocheck"))).then_some(found)
}

impl BanTsComment {
    fn check<'a>(&self, cx: &mut Cx<'a, Self>) {
        let file = cx.file();
        let tool = file.language().tool();
        for comment in file.comments() {
            let found = match tool {
                Tool::Oxlint => oxlint_find_directive_in_comment(comment),
                Tool::Eslint => find_directive_in_comment(comment),
            };
            let Some(MatchedTsDirective { directive, description }) = found else {
                continue;
            };
            // oxlint doesn't care where the comment is.
            if directive == "nocheck"
                && tool == Tool::Eslint
                && let Some(first_statement) = file.body().first()
            {
                let start = first_statement.export_span().unwrap_or_else(|| first_statement.span()).start;
                if file.line_of(start) <= file.line_of(comment.start()) {
                    continue;
                }
            }
            let option = match directive {
                "check" => &self.ts_check,
                "expect-error" => &self.ts_expect_error,
                "ignore" => &self.ts_ignore,
                _ => &self.ts_nocheck,
            };
            // oxlint points at the comment's content.
            let report_span = match cx.language().tool() {
                Tool::Oxlint => comment.comment_value_span(),
                Tool::Eslint => comment.span(),
            };
            match option {
                DirectiveConfig::Allowed => {}
                // In oxlint it's a fix. It rewrites the comment's content and replaces every `@ts-ignore` in it.
                DirectiveConfig::Banned if directive == "ignore" && cx.language().is_oxlint() => {
                    cx.report(report_span, TS_IGNORE_INSTEAD_OF_EXPECT_ERROR).fix(|fixer| {
                        let value = comment.comment_value();
                        let parts: Vec<&[u8]> = strings::split(value, TS_IGNORE).collect();
                        fixer.replace(report_span, parts.join(&b"@ts-expect-error"[..]))
                    });
                }
                DirectiveConfig::Banned if directive == "ignore" => {
                    cx.report(report_span, TS_IGNORE_INSTEAD_OF_EXPECT_ERROR).suggest_behavior_change(REPLACE_TS_IGNORE_WITH_TS_EXPECT_ERROR, &[],
                        |fixer| {
                            let value = comment.comment_value();
                            let at = strings::index_of(value, TS_IGNORE)?;
                            let is_line_comment = comment.kind() == TokenKind::Line;
                            let open: &[u8] = if is_line_comment { b"//" } else { b"/*" };
                            let close: &[u8] = if is_line_comment { b"" } else { b"*/" };
                            let after = &value[at + TS_IGNORE.len()..];
                            Some(fixer.replace(
                                comment,
                                [open, &value[..at], b"@ts-expect-error", after, close].concat(),
                            ))
                        },
                    );
                }
                DirectiveConfig::Banned => {
                    cx.report(report_span, TS_DIRECTIVE_COMMENT).data("directive", directive);
                }
                DirectiveConfig::AllowedWithDescription(format) => {
                    // oxlint counts bytes, and checks the format whatever the length is.
                    let length = match tool {
                        Tool::Oxlint => strings::trim_unicode_whitespace(description).len(),
                        Tool::Eslint => get_string_length(strings::trim_js_whitespace(description)),
                    };
                    let is_short = (length as f64) < self.minimum_description_length;
                    if is_short {
                        cx.report(report_span, TS_DIRECTIVE_COMMENT_REQUIRES_DESCRIPTION)
                            .data("directive", directive)
                            .data(
                                "minimumDescriptionLength",
                                number_to_string(self.minimum_description_length),
                            );
                    }
                    if (tool == Tool::Oxlint || !is_short)
                        && let Some(format) = format
                        && !format.test(description)
                    {
                        cx.report(report_span, TS_DIRECTIVE_COMMENT_DESCRIPTION_NOT_MATCH_PATTERN)
                            .data("directive", directive)
                            .data("format", format.source().to_vec());
                    }
                }
            }
        }
    }
}

impl Rule for BanTsComment {
    const META: Meta = Meta::typescript("ban-ts-comment", Kind::Problem)
        .has_suggestions()
        .presets(Presets::RECOMMENDED)
        .presets(Presets::STRICT);
    const ON: On = On::new().finish();
    type State<'a> = ();

    fn new(options: &Options) -> Self {
        let options = options.object(0);
        BanTsComment {
            minimum_description_length: options.number("minimumDescriptionLength").unwrap_or(3.0),
            ts_check: DirectiveConfig::new(options.get("ts-check"), DirectiveConfig::Allowed),
            ts_expect_error: DirectiveConfig::new(
                options.get("ts-expect-error"),
                DirectiveConfig::AllowedWithDescription(None),
            ),
            ts_ignore: DirectiveConfig::new(options.get("ts-ignore"), DirectiveConfig::Banned),
            ts_nocheck: DirectiveConfig::new(options.get("ts-nocheck"), DirectiveConfig::Banned),
        }
    }

    fn validate(options: &Options) -> Result<(), Vec<u8>> {
        (["ts-expect-error", "ts-ignore", "ts-nocheck", "ts-check"].iter())
            .try_for_each(|it| options.validate_patterns(options.object(0).object(it), &["descriptionFormat"], ""))
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        file.comments()
            .any(|it| strings::contains(it.text(), b"@ts-"))
            .then_some(())
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        self.check(cx);
    }
}
