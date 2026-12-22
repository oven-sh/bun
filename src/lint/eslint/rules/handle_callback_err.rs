use bun_lint::prelude::*;
use bun_lint::regex::SyntaxError;

/// Require error handling in callbacks.
pub struct HandleCallbackErr {
    error_argument: ErrorArgument,
}

enum ErrorArgument {
    Name(Box<str>),
    /// The option starts with `^`.
    Pattern(Box<Result<Regex, SyntaxError>>),
}

const EXPECTED: &Message = &Message::new("expected", "Expected error to be handled.");

/// Returns the first identifier that `func`'s parameters bind.
fn first_parameter(func: Func<'_>) -> Option<Pat<'_>> {
    let mut first = None;
    for param in func.params_with_this() {
        param.pat().for_each_binding(&mut |pat| {
            first.get_or_insert(pat);
        });
        if first.is_some() {
            break;
        }
    }
    first
}

impl HandleCallbackErr {
    fn matches_configured_error_name(&self, name: &[u8]) -> Result<bool, &SyntaxError> {
        match &self.error_argument {
            ErrorArgument::Name(expected) => Ok(expected.as_bytes() == name),
            ErrorArgument::Pattern(pattern) => (**pattern).as_ref().map(|it| it.test(name)),
        }
    }
}

impl Rule for HandleCallbackErr {
    const META: Meta = Meta::eslint("handle-callback-err", Kind::Suggestion).deprecated();
    const ON: On = On::new().funcs();
    type State<'a> = ();

    fn new(options: &Options) -> Self {
        let argument = options.str(0).filter(|it| !it.is_empty()).unwrap_or("err");
        HandleCallbackErr {
            error_argument: match argument.starts_with('^') {
                true => ErrorArgument::Pattern(Box::new(Regex::from_option(argument.as_bytes(), "u"))),
                false => ErrorArgument::Name(argument.into()),
            },
        }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        (!matches!(&self.error_argument, ErrorArgument::Name(name) if !file.mentions(name))).then_some(())
    }

    fn func<'a>(&self, func: Func<'a>, cx: &mut Cx<'a, Self>) {
        if !func.has_body() || func.kind() == FnKind::StaticBlock {
            return;
        }
        let Some(parameter) = first_parameter(func) else {
            return;
        };
        match parameter.as_ident().map(|it| self.matches_configured_error_name(it.bytes())) {
            Some(Ok(true)) if parameter.symbol().is_none_or(|it| it.references().next().is_none()) => {
                cx.report(func.estree_span(), EXPECTED);
            }
            Some(Err(error)) => cx.throw_for_pattern(func.estree_span(), error),
            _ => {}
        }
    }
}
