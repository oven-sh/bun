//! Parses a callback's parameter list to find which test context properties it destructures.

use bun_ast::b::B;
use bun_ast::expr::Data;
use bun_ast::stmt::Data as StmtData;
use bun_ast::{G, Stmt};
use bun_core::strings;
use bun_jsc::{JSGlobalObject, JSValue, JsResult};

/// Parsed at most once. The rows of an `.each()` / `.for()` table share one.
pub(crate) type SharedContextParameter = std::rc::Rc<core::cell::OnceCell<ContextParameter>>;

pub(crate) enum ContextParameter {
    /// No parameter at that index, or a native function.
    Absent,
    /// `({ a, b: c, d = 1 }) => {}` gives `a`, `b`, `d`.
    Properties(Vec<Box<[u8]>>),
    RestProperty,
    /// Not an object pattern. Holds the name if it's a plain identifier.
    Other(Option<Box<[u8]>>),
    /// A function compiled ahead of time, in a build that holds no function source.
    TextLeftOut,
}

pub(crate) const TEXT_LEFT_OUT: &str = "fixtures are chosen by the properties that a callback destructures, and this build has no function source to read them from (--no-compile-function-source)";

unsafe extern "C" {
    safe fn Bun__JSFunction__behindBindingsAndProxies(function: JSValue) -> JSValue;
    safe fn Bun__JSFunction__sourceFromParameters(
        function: JSValue,
        is_arrow_function: &mut bool,
    ) -> bun_core::String;
    safe fn Bun__JSFunction__compiledSource(
        function: JSValue,
        is_text_left_out: &mut bool,
    ) -> bun_core::String;
}

impl ContextParameter {
    /// As in Vitest, a wrapper names the parameters of the function that it wraps with a `toString` of its own.
    #[optimize(size)]
    pub(crate) fn of(global: &JSGlobalObject, function: JSValue, index: usize) -> JsResult<ContextParameter> {
        let overridden = bun_jsc::cpp::Bun__JSFunction__overriddenSource(global, function)?;
        if overridden.is_undefined() {
            return Ok(Self::of_own_source(function, index));
        }
        let text = overridden.to_utf8(global)?;
        let text = text.slice();
        if let Some(parameter) = Self::parse_whole(text, index) {
            return Ok(parameter);
        }
        // What a compiled function without its text shows.
        if text.ends_with(b"{ [native code] }")
            && let left_out @ ContextParameter::TextLeftOut =
                Self::of_compiled(Bun__JSFunction__behindBindingsAndProxies(function), index)
        {
            return Ok(left_out);
        }
        // Not a function. Vitest reads from the first `(` to the next `)`.
        let Some(open) = strings::index_of_char_usize(text, b'(') else {
            return Ok(ContextParameter::Absent);
        };
        let parameters = &text[open + 1..];
        let parameters = &parameters[..strings::index_of_char_usize(parameters, b')').unwrap_or(parameters.len())];
        let text = [b"(function(", parameters, b"){})"].concat();
        Ok(Self::parse(&text, bun_ast::Loader::Js, false, index).unwrap_or(ContextParameter::Other(None)))
    }

    #[optimize(size)]
    fn of_own_source(function: JSValue, index: usize) -> ContextParameter {
        let mut is_arrow_function = false;
        let from_parameters = Bun__JSFunction__sourceFromParameters(function, &mut is_arrow_function);
        if from_parameters.is_dead() {
            return Self::of_compiled(function, index);
        }
        let from_parameters = from_parameters.to_utf8();
        // An async generator or async arrow accepts any body, except that `super.x` and `this.#x` need a class.
        // The class wrapper is tried second because class code is strict mode.
        let around: [(&[u8], &[u8]); 2] = if is_arrow_function {
            [(b"(async ", b")"), (b"(class{m(){(async ", b")}})")]
        } else {
            [(b"(async function*", b")"), (b"(class{async*m", b"})")]
        };
        around
            .iter()
            .find_map(|(before, after)| {
                let text = [before, from_parameters.slice(), after].concat();
                Self::parse(&text, bun_ast::Loader::Js, is_arrow_function, index)
            })
            .unwrap_or(ContextParameter::Other(None))
    }

    /// The whole function as written, without its types, if `bun test --aot` compiled it.
    #[cold]
    fn of_compiled(function: JSValue, index: usize) -> ContextParameter {
        let mut is_text_left_out = false;
        let whole = Bun__JSFunction__compiledSource(function, &mut is_text_left_out);
        if whole.is_dead() {
            return match is_text_left_out {
                true => ContextParameter::TextLeftOut,
                false => ContextParameter::Absent,
            };
        }
        Self::parse_whole(whole.to_utf8().slice(), index).unwrap_or(ContextParameter::Other(None))
    }

    #[cold]
    fn parse_whole(whole: &[u8], index: usize) -> Option<ContextParameter> {
        // A method parses in an object or a class and nowhere else. `this.#x` needs a class.
        let around: [(&[u8], &[u8], bool); 4] = [
            (b"(", b")", false),
            (b"({", b"})", false),
            (b"(class{", b"})", false),
            (b"(class{m(){(", b")}})", true),
        ];
        around.iter().find_map(|&(before, after, is_arrow_in_method)| {
            let text = [before, whole, after].concat();
            Self::parse(&text, bun_ast::Loader::Jsx, is_arrow_in_method, index)
        })
    }

    fn parse(text: &[u8], loader: bun_ast::Loader, is_arrow_function: bool, index: usize) -> Option<ContextParameter> {
        let arena = bun_alloc::Arena::new();
        let mut ast_memory_allocator = bun_ast::ASTMemoryAllocator::borrowing(&arena);
        let _ast_scope = ast_memory_allocator.enter();
        let source = bun_ast::Source::init_path_string(&b"function.js"[..], text);
        let mut options = bun_js_parser::ParserOptions::init(Default::default(), loader);
        options.features.no_macros = true;
        options.suppress_warnings_about_weird_code = true;
        let define = bun_js_parser::Define::default();
        let log = bun_ast::Log::init();
        bun_js_parser::Parser::init(options, &log, &source, &define, &arena)
            .and_then(|parser| {
                parser.parse_only(|parsed| {
                    let [Stmt { data: StmtData::SExpr(only), .. }] = parsed.stmts else {
                        return None;
                    };
                    let mut function = &only.value.data;
                    if let Data::EObject(object) = function
                        && let [G::Property { value: Some(method), .. }] = object.properties.as_slice()
                    {
                        function = &method.data;
                    }
                    if let Data::EClass(class) = function
                        && let [G::Property { value: Some(method), .. }] = class.properties.slice()
                    {
                        function = match &method.data {
                            Data::EFunction(m) if is_arrow_function => match m.func.body.stmts.slice() {
                                [Stmt { data: StmtData::SExpr(arrow), .. }] => &arrow.value.data,
                                _ => return None,
                            },
                            method => method,
                        };
                    }
                    let (args, has_rest_arg): (&[G::Arg], bool) = match function {
                        Data::EArrow(arrow) => (arrow.args.slice(), arrow.has_rest_arg),
                        Data::EFunction(function) => (
                            function.func.args.slice(),
                            function.func.flags.contains(bun_ast::flags::Function::HasRestArg),
                        ),
                        _ => return None,
                    };
                    let Some(arg) = args.get(index) else {
                        return Some(ContextParameter::Absent);
                    };
                    Some(match &arg.binding.data {
                        B::BObject(_) if has_rest_arg && index + 1 == args.len() => ContextParameter::Other(None),
                        B::BObject(object) => Self::properties(object.properties.slice(), &arena),
                        B::BIdentifier(id) if !(has_rest_arg && index + 1 == args.len()) => {
                            ContextParameter::Other(Some(parsed.name_of(id.r#ref).into()))
                        }
                        _ => ContextParameter::Other(None),
                    })
                })
            })
            .ok()
            .flatten()
    }

    #[optimize(size)]
    fn properties(properties: &[bun_ast::b::Property], arena: &bun_alloc::Arena) -> ContextParameter {
        let mut names = Vec::with_capacity(properties.len());
        for property in properties {
            if property.flags.contains(bun_ast::flags::Property::IsSpread) {
                return ContextParameter::RestProperty;
            }
            if property.flags.contains(bun_ast::flags::Property::IsComputed) {
                continue;
            }
            match &property.key.data {
                Data::EString(name) => {
                    let name = name.string(arena);
                    names.push(name.into());
                }
                // `({ 0: first }) => {}`
                Data::ENumber(index)
                    if index.value() >= 0.0 && index.value() <= f64::from(u32::MAX) && index.value().fract() == 0.0 =>
                {
                    names.push((index.value() as u32).to_string().into_bytes().into());
                }
                _ => {}
            }
        }
        ContextParameter::Properties(names)
    }
}
