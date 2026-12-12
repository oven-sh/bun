//! Configuration diagnostics that don't depend on the program: 5051 5052 5053 5059 5061 5062 5063 5066 5067 5069 5074 5089 5090 5091
//! 5095 5096 5102 5108 5109 5110 5116 6266 6304 6379 18035.
//!
//! A port of `verifyCompilerOptions` (TypeScript 7.1, compiler/program.go) without the checks that depend on output paths.

use crate::check::spans::{line_end, unescaped_identifier};
use crate::config::{
    Project, is_network_path_value, resolve_config_file_name_of_project_reference,
    starts_with_config_dir_template,
};
use crate::json::{Json, TsConfigSourceFile};
use crate::resolve::{
    CaseSensitivity, JsxEmit, ModuleKind, Options, combine_paths, displayed_path,
    ensure_path_is_non_module_name, get_relative_path_from_directory, get_root_length,
    parent_directory, path_is_relative, to_path,
};
use crate::util::{FxHashMap, FxHashSet};
use bun_core::lexer;
use bun_core::strings;
use std::borrow::Cow;

/// `hasZeroOrOneAsteriskCharacter`
fn has_at_most_one_asterisk(text: &[u8]) -> bool {
    bun_core::strings::count_char(text, b'*') <= 1
}

/// `PathIsAbsolute`
fn path_is_absolute(path: &[u8]) -> bool {
    get_root_length(path) != 0
}

/// Returns a list option's elements as tsoptions parses them. `None` is Go's nil slice: `value` isn't an array, or it's a non-empty
/// array of only `null`s.
fn parsed_list(value: &Json) -> Option<&[Json]> {
    value
        .as_array()
        .filter(|items| items.is_empty() || items.iter().any(|item| !matches!(item, Json::Null)))
}

/// `IsIdentifierText`
pub(crate) fn is_identifier_text(text: &[u8]) -> bool {
    let (first, size) = lexer::char_and_size(text, 0);
    lexer::is_identifier_start(first as u32)
        && lexer::end_of_run(text, size, lexer::is_type_script_identifier_part) == text.len()
}

/// The token kinds that `parseEntityName` distinguishes.
#[derive(PartialEq, Eq)]
enum Token {
    /// `KindIdentifier`, or a keyword.
    Identifier,
    PrivateIdentifier,
    Dot,
    EndOfFile,
}

/// The part of `Scanner` that `ParseIsolatedEntityName` depends on.
struct Scanner<'a> {
    text: &'a [u8],
    token_start: usize,
    pos: usize,
}

impl<'a> Scanner<'a> {
    /// `scanIdentifier`, plus what `Scan` does at a `\`. Returns the end of the identifier that starts
    /// at `at`, if there is one.
    fn scan_identifier(&self, at: usize) -> Option<usize> {
        let (first, size) = match self.text.get(at)? {
            b'\\' => lexer::peek_unicode_escape(self.text, at)?,
            _ => lexer::char_and_size(self.text, at),
        };
        lexer::is_identifier_start(first as u32)
            .then(|| lexer::scan_identifier_parts(self.text, at + size))
    }

    /// `Scan`. Returns `None` for a token that can't be part of an entity name, or on a scanner error.
    fn scan(&mut self) -> Option<Token> {
        let text = self.text;
        loop {
            self.token_start = self.pos;
            let rest = &text[self.pos..];
            match rest {
                [] => return Some(Token::EndOfFile),
                [b'.', b'0'..=b'9', ..] | [b'.', b'.', b'.', ..] => return None,
                [b'.', ..] => {
                    self.pos += 1;
                    return Some(Token::Dot);
                }
                [b'/', b'/', ..] => self.pos = line_end(text, self.pos + 2),
                [b'/', b'*', ..] => self.pos += strings::index_of(&rest[2..], b"*/")? + 4,
                [b'#', b'!', ..] if self.pos == 0 => self.pos = line_end(text, 2),
                [b'#', b'!', ..] => return None,
                [b'#', ..] => {
                    self.pos = self.scan_identifier(self.pos + 1)?;
                    return Some(Token::PrivateIdentifier);
                }
                _ => {
                    if let Some(end) = self.scan_identifier(self.pos) {
                        self.pos = end;
                        return Some(Token::Identifier);
                    }
                    let (ch, size) = lexer::char_and_size(text, self.pos);
                    let is_trivia = lexer::is_white_space_single_line(ch)
                        || lexer::starts_with_line_break(rest);
                    if !is_trivia {
                        return None;
                    }
                    self.pos += size;
                }
            }
        }
    }

    /// `TokenValue`
    fn token_value(&self) -> Cow<'a, [u8]> {
        unescaped_identifier(&self.text[self.token_start..self.pos])
    }
}

/// `ParseIsolatedEntityName`: returns the identifiers in `text`, from left to right, or `None` if
/// `text` is neither an identifier nor a qualified name.
pub(crate) fn parse_isolated_entity_name(text: &[u8]) -> Option<Vec<Cow<'_, [u8]>>> {
    let mut scanner = Scanner {
        text,
        token_start: 0,
        pos: 0,
    };
    // `tokenIsIdentifierOrKeyword` is true for a private identifier, so `parseEntityName` accepts
    // `#a` as the first name. `parseRightSideOfDot` rejects it after a dot. Its look-ahead rejects a
    // name followed by another name, which fails here anyway because the text doesn't end there.
    let first = scanner.scan()?;
    if first != Token::Identifier && first != Token::PrivateIdentifier {
        return None;
    }
    let mut entity = vec![scanner.token_value()];
    loop {
        match scanner.scan()? {
            Token::EndOfFile => return Some(entity),
            Token::Dot => {}
            _ => return None,
        }
        if scanner.scan()? != Token::Identifier {
            return None;
        }
        entity.push(scanner.token_value());
    }
}

/// Where in the configuration file an options diagnostic is reported.
#[derive(Clone, PartialEq, Eq, Debug, Default)]
pub enum ConfigLocation {
    /// `NewCompilerDiagnostic`
    #[default]
    Nowhere,
    /// `createCompilerOptionsDiagnostic`: at the property name `compilerOptions`.
    CompilerOptions,
    /// `createDiagnosticForOption`: at the name of whichever of two options appears first in the
    /// file. The second may be `""`.
    Key(&'static [u8], &'static [u8]),
    /// At the option's value.
    Value(&'static [u8]),
    /// `createDiagnosticForOptionPaths`: at a pattern in `paths`, or at its list of substitutions.
    PathsKey(Vec<u8>),
    PathsValue(Vec<u8>),
    /// `createDiagnosticForOptionPathKeyValue`: at one of those substitutions.
    PathsElement(Vec<u8>, usize),
    /// `ForEachTsConfigPropArray`: at the value of a property that is a sibling of
    /// `compilerOptions`.
    Top(&'static [u8]),
    /// `GetTsConfigPropArrayElementValue`: at the string in that array. No location if it isn't in
    /// this file.
    TopElement(&'static [u8], Vec<u8>),
    /// `CreateDiagnosticAtReferenceSyntax`: at an element of `references`. No location if the index
    /// is out of range.
    Reference(usize),
    /// `createDiagnosticAtProjectReferenceProperty`: at the value of a property of an element of `references`, or at
    /// the element if it has no such property. No location if the element isn't an object.
    ReferenceProperty(usize, &'static [u8]),
    /// `GetOptionsSyntaxByArrayElementValue`: at the string in the array that is the option's value.
    /// No location if the array doesn't contain it.
    Element(&'static [u8], Vec<u8>),
    /// `getContentMappersKeySyntax`: at the property name `contentMappers`.
    ContentMappersKey,
    /// `getContentMapperSyntax`: at the value of a property of an element of `contentMappers`, or at the element if
    /// the name is `""` or the element has no such property.
    ContentMapper(usize, &'static [u8]),
    /// `getContentMapperExtensionSyntax`: at the string in the `extensions` of an element of `contentMappers`.
    ContentMapperExtension(usize, Vec<u8>),
}

/// A diagnostic about the options.
#[derive(Clone, PartialEq, Eq, Debug, Default)]
pub struct Problem {
    pub code: u32,
    pub args: Vec<Vec<u8>>,
    /// `AddMessageChain`: the chained messages below it, each as indentation level, code and message
    /// arguments.
    pub chain: Vec<(u32, u32, Vec<Vec<u8>>)>,
    pub at: ConfigLocation,
    /// `RelatedInformation`: the file, which can be `IN_CONFIGURATION`, the span, and the code of a
    /// message without arguments.
    pub related: Vec<(crate::program::FileId, u32, u32, u32)>,
}

/// Returns what `Problem::span_in` finds for `ConfigLocation::TopElement(name, spec)`, for every `spec` in
/// one pass. `files` can have thousands of entries that each need a lookup.
pub fn spans_of_top_elements(
    file: &TsConfigSourceFile,
    name: &[u8],
) -> FxHashMap<Vec<u8>, (u32, u32)> {
    let mut spans = FxHashMap::default();
    let root = file.object_literal_expression();
    let list = root.and_then(|root| file.property(root, name, None));
    for e in list
        .into_iter()
        .flat_map(|p| file.elements(file.initializer(p)))
    {
        if let Some(spec) = file.convert_property_value_to_json(e).into_string() {
            spans.entry(spec).or_insert_with(|| file.span(e));
        }
    }
    spans
}

/// `getContentMapperSyntax`: returns the value of the property `sub_key` of the element of `contentMappers` at `index`.
/// Falls back to the element, and then to the value of `contentMappers`.
fn content_mapper_syntax(
    file: &TsConfigSourceFile,
    index: usize,
    sub_key: &[u8],
) -> Option<crate::hir::ExprId> {
    let root = file.object_literal_expression()?;
    let mappers = file.initializer(file.property(root, b"contentMappers", None)?);
    let Some(element) = file.elements(mappers).nth(index) else {
        return Some(mappers);
    };
    let property = (!sub_key.is_empty())
        .then(|| file.property(element, sub_key, None))
        .flatten();
    Some(property.map_or(element, |property| file.initializer(property)))
}

/// `GetContentMapperOptionDiagnosticLocation`: returns the span of the value that `path` leads to, from the `options` of
/// the element of `contentMappers` at `index`. Stops at the last value that exists.
pub fn content_mapper_option_span(
    file: &TsConfigSourceFile,
    index: usize,
    path: &[crate::content_mapper::OptionPathSegment],
) -> Option<(u32, u32)> {
    use crate::content_mapper::OptionPathSegment;
    let mut node = content_mapper_syntax(file, index, b"options")?;
    for segment in path {
        let next = match segment {
            OptionPathSegment::Index(index) => file.elements(node).nth(*index),
            OptionPathSegment::Property(name) => file
                .property(node, name, None)
                .map(|property| file.initializer(property)),
        };
        match next {
            Some(next) => node = next,
            None => break,
        }
    }
    Some(file.span(node))
}

impl Problem {
    pub fn new(code: u32, args: &[&[u8]], at: ConfigLocation) -> Problem {
        Problem {
            code,
            args: args.iter().map(|&a| a.to_vec()).collect(),
            chain: Vec::new(),
            at,
            related: Vec::new(),
        }
    }

    /// Appends `code` to the message chain at indentation `level`.
    pub fn with(mut self, level: u32, code: u32, args: &[&[u8]]) -> Problem {
        self.chain
            .push((level, code, args.iter().map(|&a| a.to_vec()).collect()));
        self
    }

    /// Returns its span in the configuration file, or `None` if it has no location there.
    pub fn span_in(&self, file: &TsConfigSourceFile) -> Option<(u32, u32)> {
        if self.at == ConfigLocation::Nowhere {
            return None;
        }
        let root = file.object_literal_expression()?;
        let value_of =
            |object, name: &[u8]| Some(file.initializer(file.property(object, name, None)?));
        if let ConfigLocation::Reference(index) = self.at {
            let list = value_of(root, b"references")?;
            return file.elements(list).nth(index).map(|e| file.span(e));
        }
        if let ConfigLocation::ReferenceProperty(index, name) = self.at {
            let list = value_of(root, b"references")?;
            let reference = file.elements(list).nth(index)?;
            let reference = Some(reference).filter(|&it| file.is_object_literal(it))?;
            return Some(file.span(value_of(reference, name).unwrap_or(reference)));
        }
        if let ConfigLocation::ContentMappersKey = self.at {
            let mappers = file.property(root, b"contentMappers", None)?;
            return Some(file.name_span(mappers));
        }
        if let ConfigLocation::ContentMapper(index, sub_key) = self.at {
            return Some(file.span(content_mapper_syntax(file, index, sub_key)?));
        }
        if let ConfigLocation::ContentMapperExtension(index, extension) = &self.at {
            let list = content_mapper_syntax(file, *index, b"extensions")?;
            let is_match =
                |&e: &_| file.convert_property_value_to_json(e).as_str() == Some(extension);
            let element = file.elements(list).find(is_match);
            return Some(file.span(element.unwrap_or(list)));
        }
        if let ConfigLocation::Top(name) | ConfigLocation::TopElement(name, _) = &self.at {
            let list = value_of(root, name)?;
            let ConfigLocation::TopElement(_, specified) = &self.at else {
                return Some(file.span(list));
            };
            let is_match =
                |&e: &_| file.convert_property_value_to_json(e).as_str() == Some(specified);
            return file.elements(list).find(is_match).map(|e| file.span(e));
        }
        let options = file.property(root, b"compilerOptions", None)?;
        let options_object = file.initializer(options);
        if let ConfigLocation::Element(name, specified) = &self.at {
            let is_match =
                |&e: &_| file.convert_property_value_to_json(e).as_str() == Some(specified);
            let mut elements = file.elements(value_of(options_object, name)?);
            return elements.find(is_match).map(|e| file.span(e));
        }
        let in_paths =
            |key: &[u8], key2| file.property(value_of(options_object, b"paths")?, key, key2);
        // `createOptionDiagnosticInObjectLiteralSyntax` always passes a second key.
        let empty_key2 = Some(&b""[..]);
        let name_span = |p| file.name_span(p);
        let value_span = |p| file.span(file.initializer(p));
        let found = match &self.at {
            ConfigLocation::Nowhere
            | ConfigLocation::CompilerOptions
            | ConfigLocation::Top(_)
            | ConfigLocation::TopElement(..)
            | ConfigLocation::Reference(_)
            | ConfigLocation::ReferenceProperty(..)
            | ConfigLocation::Element(..)
            | ConfigLocation::ContentMappersKey
            | ConfigLocation::ContentMapper(..)
            | ConfigLocation::ContentMapperExtension(..) => None,
            ConfigLocation::Key(name, other) => file
                .property(options_object, name, Some(*other))
                .map(name_span),
            ConfigLocation::Value(name) => file
                .property(options_object, name, empty_key2)
                .map(value_span),
            ConfigLocation::PathsKey(key) => in_paths(key, empty_key2).map(name_span),
            ConfigLocation::PathsValue(key) => in_paths(key, empty_key2).map(value_span),
            ConfigLocation::PathsElement(key, index) => in_paths(key, None)
                .and_then(|p| file.elements(file.initializer(p)).nth(*index))
                .map(|e| file.span(e)),
        };
        Some(found.unwrap_or_else(|| file.name_span(options)))
    }
}

/// `GetRelativePathFromFile` for two absolute, normalized paths.
pub(crate) fn relative_from_file(
    from: &[u8],
    to: &[u8],
    case_sensitivity: CaseSensitivity,
) -> Vec<u8> {
    let from_directory = parent_directory(from);
    let relative = get_relative_path_from_directory(from_directory, to, case_sensitivity);
    ensure_path_is_non_module_name(relative)
}

/// `verifyProjectReferences`: returns the diagnostics for the projects `root` references, directly
/// or transitively, each with the configuration file that references it. `resolved` is
/// `configToProjectReference`: it maps a configuration file's `tspath.Path` to its project, if the
/// file can be read. `is_build` is true under `tsc -b`.
pub fn verify_project_references<'a>(
    root: &'a Project,
    is_build: bool,
    resolved: &dyn Fn(&[u8]) -> Option<&'a Project>,
) -> Vec<(&'a [u8], Problem)> {
    // `GetBuildInfoFileName`
    let has_build_info = |project: &Project| is_build || project.options.is_incremental;
    let build_info_file_name = if root.options.suppress_output_path_check || !has_build_info(root) {
        Vec::new()
    } else {
        root.get_build_info_file_name()
    };
    let mut out = Vec::new();
    let case_sensitivity = root.options.case_sensitivity;
    let path_of = |file_name: &[u8]| to_path(file_name, case_sensitivity).into_owned();
    // `rangeResolvedReferenceWorker`: a project and the index of its next reference.
    let mut seen_ref = FxHashSet::from_iter([path_of(&root.config_path)]);
    let mut pending = vec![(root, 0)];
    while let Some((parent, index)) = pending.pop() {
        let Some(reference) = parent.references.get(index).map(|r| r.path.as_slice()) else {
            continue;
        };
        pending.push((parent, index + 1));
        let path = path_of(&resolve_config_file_name_of_project_reference(reference));
        let config = resolved(&path);
        if !seen_ref.insert(path) {
            continue;
        }
        let mut report = |code, args: &[&[u8]]| {
            let problem = Problem::new(code, args, ConfigLocation::Reference(index));
            out.push((parent.config_path.as_slice(), problem));
        };
        let reference = displayed_path(reference);
        let Some(config) = config else {
            report(6053, &[&reference]);
            continue;
        };
        if !parent.files.is_empty() {
            if !config.options.composite {
                report(6306, &[&reference]);
            }
            if config.options.no_emit {
                report(6310, &[&reference]);
            }
        }
        if !build_info_file_name.is_empty()
            && has_build_info(config)
            && build_info_file_name == config.get_build_info_file_name()
        {
            report(6377, &[&displayed_path(&build_info_file_name), &reference]);
        }
        pending.push((config, 0));
    }
    out
}

/// `ModuleResolutionKind`: the values that `GetModuleResolutionKind` returns.
#[derive(Copy, Clone, PartialEq, Eq)]
enum ModuleResolutionKind {
    Node16,
    NodeNext,
    Bundler,
}

impl ModuleResolutionKind {
    /// `ModuleResolutionKind.String`
    fn name(self) -> &'static [u8] {
        match self {
            ModuleResolutionKind::Node16 => b"Node16",
            ModuleResolutionKind::NodeNext => b"NodeNext",
            ModuleResolutionKind::Bundler => b"Bundler",
        }
    }
}

/// `verifyCompilerOptions`. `options` was built from `compiler`, the raw `compilerOptions` of the
/// configuration file at `config_path`, which is empty if there's no file.
pub fn verify_compiler_options(
    compiler: &Json,
    options: &Options,
    config_path: &[u8],
) -> Vec<Problem> {
    let mut out: Vec<Problem> = Vec::new();
    let flag = |name: &[u8]| compiler.get(name).and_then(Json::as_bool);
    let is_true = |name: &[u8]| flag(name) == Some(true);
    let is_false = |name: &[u8]| flag(name) == Some(false);
    let text = |name: &[u8]| compiler.get(name).and_then(Json::as_str).unwrap_or(b"");
    let lower = |name: &[u8]| text(name).to_ascii_lowercase();
    let specified = |name: &[u8]| !text(name).is_empty();
    // `createDiagnosticForOptionName`
    fn about(
        out: &mut Vec<Problem>,
        code: u32,
        one: &'static [u8],
        other: &'static [u8],
        more: &[&[u8]],
    ) {
        let mut args = vec![one, other];
        args.extend_from_slice(more);
        out.push(Problem::new(code, &args, ConfigLocation::Key(one, other)));
    }
    // `createRemovedOptionDiagnostic`
    fn removed(out: &mut Vec<Problem>, name: &'static [u8], value: &[u8], use_instead: &[u8]) {
        let problem = if value.is_empty() {
            Problem::new(5102, &[name], ConfigLocation::Key(name, b""))
        } else {
            Problem::new(5108, &[name, value], ConfigLocation::Value(name))
        };
        out.push(if use_instead.is_empty() {
            problem
        } else {
            problem.with(1, 5106, &[use_instead])
        });
    }

    // Removed options.
    if specified(b"baseUrl") {
        let mut use_instead = Vec::new();
        if !config_path.is_empty() {
            let base_url = text(b"baseUrl");
            let case_sensitivity = options.case_sensitivity;
            let mut relative = relative_from_file(config_path, base_url, case_sensitivity);
            // So `..` becomes `./..`.
            if !(relative.starts_with(b"./") || relative.starts_with(b"../")) {
                relative.splice(0..0, *b"./");
            }
            let suggestion = Json::String(combine_paths(&relative, b"*"));
            use_instead.extend_from_slice(b"\"paths\": {\"*\": [");
            suggestion.stringify(&mut use_instead);
            use_instead.extend_from_slice(b"]}");
        }
        removed(&mut out, b"baseUrl", b"", &use_instead);
    }
    if specified(b"outFile") {
        removed(&mut out, b"outFile", b"", b"");
    }
    if lower(b"target") == b"es5" {
        removed(&mut out, b"target", b"ES5", b"");
    }
    match lower(b"module").as_slice() {
        b"amd" => removed(&mut out, b"module", b"AMD", b""),
        b"system" => removed(&mut out, b"module", b"System", b""),
        b"umd" => removed(&mut out, b"module", b"UMD", b""),
        _ => {}
    }
    let resolution_reported = lower(b"moduleResolution");
    if resolution_reported == b"classic" {
        removed(&mut out, b"moduleResolution", b"Classic", b"");
    }
    if is_false(b"alwaysStrict") {
        removed(&mut out, b"alwaysStrict", b"false", b"");
    }
    if is_false(b"esModuleInterop") {
        removed(&mut out, b"esModuleInterop", b"false", b"");
    }
    if is_false(b"allowSyntheticDefaultImports") {
        removed(&mut out, b"allowSyntheticDefaultImports", b"false", b"");
    }
    if matches!(resolution_reported.as_slice(), b"node10" | b"node") {
        removed(&mut out, b"moduleResolution", b"node10", b"");
    }
    if flag(b"downlevelIteration").is_some() {
        removed(&mut out, b"downlevelIteration", b"", b"");
    }

    for name in [
        b"strictPropertyInitialization".as_slice(),
        b"exactOptionalPropertyTypes",
    ] {
        if is_true(name) && !options.strict_null_checks {
            about(&mut out, 5052, name, b"strictNullChecks", &[]);
        }
    }
    // `GetEmitDeclarations`
    let emits_declarations = is_true(b"declaration") || is_true(b"composite");
    let needs_declarations = [b"declaration".as_slice(), b"composite"];
    if is_true(b"isolatedDeclarations") {
        if options.allow_js {
            about(&mut out, 5053, b"allowJs", b"isolatedDeclarations", &[]);
        }
        if !emits_declarations {
            about(
                &mut out,
                5069,
                b"isolatedDeclarations",
                b"declaration",
                &[b"composite"],
            );
        }
    }
    if is_true(b"inlineSourceMap") {
        if is_true(b"sourceMap") {
            about(&mut out, 5053, b"sourceMap", b"inlineSourceMap", &[]);
        }
        if specified(b"mapRoot") {
            about(&mut out, 5053, b"mapRoot", b"inlineSourceMap", &[]);
        }
    }
    if is_true(b"composite") {
        if is_false(b"declaration") {
            about(&mut out, 6304, b"declaration", b"", &[]);
        }
        if is_false(b"incremental") {
            about(&mut out, 6379, b"declaration", b"", &[]);
        }
    }
    if !specified(b"tsBuildInfoFile") && is_true(b"incremental") && config_path.is_empty() {
        out.push(Problem::new(5074, &[], ConfigLocation::CompilerOptions));
    }
    if let Some(paths) = compiler.get(b"paths").and_then(Json::as_object) {
        for (pattern, value) in paths {
            if !has_at_most_one_asterisk(pattern) {
                out.push(Problem::new(
                    5061,
                    &[pattern],
                    ConfigLocation::PathsKey(pattern.clone()),
                ));
            }
            let Some(items) = parsed_list(value) else {
                out.push(Problem::new(
                    5063,
                    &[pattern],
                    ConfigLocation::PathsValue(pattern.clone()),
                ));
                continue;
            };
            // `options.Paths` keeps only the strings in each list.
            let substitutions: Vec<&[u8]> = items.iter().filter_map(Json::as_str).collect();
            if substitutions.is_empty() {
                out.push(Problem::new(
                    5066,
                    &[pattern],
                    ConfigLocation::PathsValue(pattern.clone()),
                ));
            }
            for (index, substitution) in substitutions.into_iter().enumerate() {
                let at = || ConfigLocation::PathsElement(pattern.clone(), index);
                if !has_at_most_one_asterisk(substitution) {
                    out.push(Problem::new(5062, &[substitution, pattern], at()));
                }
                if !path_is_relative(substitution)
                    && !path_is_absolute(substitution)
                    && !starts_with_config_dir_template(substitution)
                {
                    out.push(Problem::new(5090, &[], at()));
                } else if is_network_path_value(substitution, &options.paths_base_dir) {
                    out.push(Problem::new(5116, &[substitution], at()));
                }
            }
        }
    }
    if !is_true(b"sourceMap") && !is_true(b"inlineSourceMap") {
        if is_true(b"inlineSources") {
            about(&mut out, 5051, b"inlineSources", b"", &[]);
        }
        if specified(b"sourceRoot") {
            about(&mut out, 5051, b"sourceRoot", b"", &[]);
        }
    }
    if specified(b"mapRoot") && !(is_true(b"sourceMap") || is_true(b"declarationMap")) {
        about(
            &mut out,
            5069,
            b"mapRoot",
            b"sourceMap",
            &[b"declarationMap"],
        );
    }
    if specified(b"declarationDir") && !emits_declarations {
        about(
            &mut out,
            5069,
            b"declarationDir",
            needs_declarations[0],
            &needs_declarations[1..],
        );
    }
    if is_true(b"declarationMap") && !emits_declarations {
        about(
            &mut out,
            5069,
            b"declarationMap",
            needs_declarations[0],
            &needs_declarations[1..],
        );
    }
    // `options.Lib != nil`
    if compiler.get(b"lib").and_then(parsed_list).is_some() && is_true(b"noLib") {
        about(&mut out, 5053, b"lib", b"noLib", &[]);
    }
    if (is_true(b"isolatedModules") || is_true(b"verbatimModuleSyntax"))
        && is_false(b"preserveConstEnums")
    {
        let by: &[u8] = if is_true(b"verbatimModuleSyntax") {
            b"verbatimModuleSyntax"
        } else {
            b"isolatedModules"
        };
        about(&mut out, 5091, by, b"preserveConstEnums", &[]);
    }
    if is_true(b"checkJs") && !options.allow_js {
        about(&mut out, 5052, b"checkJs", b"allowJs", &[]);
    }
    if is_true(b"emitDeclarationOnly") && !emits_declarations {
        about(
            &mut out,
            5069,
            b"emitDeclarationOnly",
            needs_declarations[0],
            &needs_declarations[1..],
        );
    }
    if is_true(b"emitDecoratorMetadata") && !is_true(b"experimentalDecorators") {
        about(
            &mut out,
            5052,
            b"emitDecoratorMetadata",
            b"experimentalDecorators",
            &[],
        );
    }
    // `JsxEmit.String`. 5089 passes it to `createDiagnosticForOptionName` as the second option.
    let jsx: &'static [u8] = match options.jsx {
        JsxEmit::ReactJsx => b"react-jsx",
        JsxEmit::ReactJsxDev => b"react-jsxdev",
        JsxEmit::React => b"react",
        _ => b"",
    };
    let is_automatic = matches!(options.jsx, JsxEmit::ReactJsx | JsxEmit::ReactJsxDev);
    if specified(b"jsxFactory") {
        if specified(b"reactNamespace") {
            about(&mut out, 5053, b"reactNamespace", b"jsxFactory", &[]);
        }
        if is_automatic {
            about(&mut out, 5089, b"jsxFactory", jsx, &[]);
        }
        if parse_isolated_entity_name(text(b"jsxFactory")).is_none() {
            out.push(Problem::new(
                5067,
                &[text(b"jsxFactory")],
                ConfigLocation::Value(b"jsxFactory"),
            ));
        }
    } else if specified(b"reactNamespace") && !is_identifier_text(text(b"reactNamespace")) {
        out.push(Problem::new(
            5059,
            &[text(b"reactNamespace")],
            ConfigLocation::Value(b"reactNamespace"),
        ));
    }
    if specified(b"jsxFragmentFactory") {
        if !specified(b"jsxFactory") {
            about(&mut out, 5052, b"jsxFragmentFactory", b"jsxFactory", &[]);
        }
        if is_automatic {
            about(&mut out, 5089, b"jsxFragmentFactory", jsx, &[]);
        }
        if parse_isolated_entity_name(text(b"jsxFragmentFactory")).is_none() {
            out.push(Problem::new(
                18035,
                &[text(b"jsxFragmentFactory")],
                ConfigLocation::Value(b"jsxFragmentFactory"),
            ));
        }
    }
    if specified(b"reactNamespace") && is_automatic {
        about(&mut out, 5089, b"reactNamespace", jsx, &[]);
    }
    if specified(b"jsxImportSource") && options.jsx == JsxEmit::React {
        about(&mut out, 5089, b"jsxImportSource", jsx, &[]);
    }
    if is_true(b"allowImportingTsExtensions")
        && !(is_true(b"noEmit")
            || is_true(b"emitDeclarationOnly")
            || is_true(b"rewriteRelativeImportExtensions"))
    {
        out.push(Problem::new(
            5096,
            &[],
            ConfigLocation::Value(b"allowImportingTsExtensions"),
        ));
    }
    // `GetModuleResolutionKind`: `classic` and `node10` are treated as unspecified.
    let module = options.module;
    let resolution = match resolution_reported.as_slice() {
        b"node16" => ModuleResolutionKind::Node16,
        b"nodenext" => ModuleResolutionKind::NodeNext,
        b"bundler" => ModuleResolutionKind::Bundler,
        _ if module == ModuleKind::NodeNext => ModuleResolutionKind::NodeNext,
        _ if module.is_node() => ModuleResolutionKind::Node16,
        _ => ModuleResolutionKind::Bundler,
    };
    if resolution == ModuleResolutionKind::Bundler
        && !(module >= ModuleKind::Es2015 && module <= ModuleKind::EsNext)
        && module != ModuleKind::Preserve
        && module != ModuleKind::CommonJs
    {
        out.push(Problem::new(
            5095,
            &[b"bundler".as_slice()],
            ConfigLocation::Value(b"moduleResolution"),
        ));
    }
    let resolves_like_node = resolution != ModuleResolutionKind::Bundler;
    if module.is_node() && !resolves_like_node {
        // `ModuleKindToModuleResolutionKind`
        let expected: &[u8] = if module == ModuleKind::NodeNext {
            b"NodeNext"
        } else {
            b"Node16"
        };
        out.push(Problem::new(
            5109,
            &[expected, module.name()],
            ConfigLocation::Value(b"moduleResolution"),
        ));
    } else if resolves_like_node && !module.is_node() {
        out.push(Problem::new(
            5110,
            &[resolution.name(), resolution.name()],
            ConfigLocation::Value(b"module"),
        ));
    }
    out
}
