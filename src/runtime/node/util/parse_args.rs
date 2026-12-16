//! `util.parseArgs`, step for step after
//! https://github.com/nodejs/node/tree/v26.12.1/lib/internal/util/parse_args

use core::ops::Range;
use std::borrow::Cow;

use bun_core::{EncodedSlice, String, StringView};
use bun_jsc::bindgen::{JsLocal, JsScope};
use bun_jsc::{
    ErrorCode, JSGlobalObject, JSPropertyIterator, JSPropertyIteratorOptions, JSType, JSValue,
    JsError, JsResult, MarkedArgumentBuffer, ProxyField, StringBuilder, StringJsc,
};

use crate::test_runner::pretty_format::{has_index, member};

const DASH: u16 = b'-' as u16;
const NEGATION: &[u8] = b"no-";

#[derive(Copy, Clone, PartialEq, Eq)]
enum OptionType {
    Boolean,
    String,
}

struct OptionDefinition<'a> {
    long: StringView<'a>,
    short: Option<u16>,
    r#type: OptionType,
    multiple: bool,
    default: Option<JSValue>,
}

struct Options<'a>(Vec<OptionDefinition<'a>>);

impl<'a> Options<'a> {
    fn get(&self, long: &String) -> Option<&OptionDefinition<'a>> {
        self.0.iter().find(|option| option.long.eql(long))
    }

    fn by_long(&self, long: Slice) -> Name<'_> {
        let option = self.get(&long.view());
        option.map_or(Name::Unknown(long), Name::Defined)
    }

    /// An unknown short option is its own long name.
    fn by_short(&self, short: Short) -> Name<'_> {
        let is_it = |option: &&OptionDefinition| option.short.is_some() && option.short == short.0;
        let option = self.0.iter().find(is_it);
        let option = option.or_else(|| self.get(&short.view()));
        option.map_or(Name::UnknownShort(short), Name::Defined)
    }
}

struct Config<'a> {
    options: Options<'a>,
    strict: bool,
    allow_positionals: bool,
    allow_negative: bool,
}

/// What `charAt()` gives: a code unit, or nothing past the end.
#[derive(Copy, Clone)]
struct Short(Option<u16>);

impl Short {
    fn view(&self) -> StringView<'_> {
        StringView::from_encoded(EncodedSlice::utf16(self.0.as_slice()))
    }
}

struct Slice {
    of: String,
    range: Range<usize>,
}

impl Slice {
    fn view(&self) -> StringView<'_> {
        self.of.substring_with_len(self.range.start, self.range.end)
    }
}

enum Name<'a> {
    Defined(&'a OptionDefinition<'a>),
    Unknown(Slice),
    UnknownShort(Short),
}

impl<'a> Name<'a> {
    fn view(&self) -> StringView<'_> {
        match self {
            Self::Defined(option) => StringView::new(&option.long),
            Self::Unknown(name) => name.view(),
            Self::UnknownShort(name) => name.view(),
        }
    }

    fn definition(&self) -> Option<&'a OptionDefinition<'a>> {
        match *self {
            Self::Defined(option) => Some(option),
            Self::Unknown(_) | Self::UnknownShort(_) => None,
        }
    }

    fn takes_string(&self) -> bool {
        matches!(self, Self::Defined(option) if option.r#type == OptionType::String)
    }
}

enum Arg {
    /// A string that does not start with a dash.
    Plain(JSValue),
    Dashed(JSValue, String),
    /// `-b` of `-abc`
    OfGroup(String),
    /// Node does not validate the elements. It reads `length` and hands them to the methods of
    /// `String.prototype`, each of which converts its receiver again.
    Other(JSValue),
}

/// `-a` for each ASCII character, so that a group is expanded without allocating.
static DASH_AND: [[u8; 2]; 128] = {
    let mut all = [[b'-', 0]; 128];
    let mut ascii = 0;
    while ascii < 128 {
        all[ascii as usize][1] = ascii;
        ascii += 1;
    }
    all
};

impl Arg {
    fn new(global: &JSGlobalObject, value: JSValue) -> JsResult<Self> {
        Ok(if !value.is_string_literal() {
            Self::Other(value)
        } else if value.to_js_string_view(global)?.starts_with_ascii(b"-") {
            Self::Dashed(value, value.to_bun_string(global)?)
        } else {
            Self::Plain(value)
        })
    }

    fn lone(short: Short) -> Self {
        match short.0.and_then(|unit| DASH_AND.get(usize::from(unit))) {
            Some(text) => Self::OfGroup(String::static_(text)),
            None => Self::of_group(&short.view()),
        }
    }

    fn of_group(after_dash: &String) -> Self {
        fn fill<T: Copy + From<u8>>((text, units): (String, &mut [T]), after_dash: &[T]) -> String {
            if let [dash, rest @ ..] = units {
                *dash = b'-'.into();
                rest.copy_from_slice(after_dash);
            }
            text
        }
        let length = after_dash.length() + 1;
        Self::OfGroup(if after_dash.is_utf16() {
            fill(
                String::create_uninitialized_utf16(length),
                after_dash.utf16(),
            )
        } else {
            fill(
                String::create_uninitialized_latin1(length),
                after_dash.latin1(),
            )
        })
    }

    fn to_js(&self, global: &JSGlobalObject) -> JsResult<JSValue> {
        match self {
            Self::Plain(value) | Self::Dashed(value, _) | Self::Other(value) => Ok(*value),
            Self::OfGroup(text) => text.to_js(global),
        }
    }

    #[inline]
    fn text(&self, global: &JSGlobalObject) -> JsResult<Cow<'_, String>> {
        Ok(match self {
            Self::Dashed(_, text) | Self::OfGroup(text) => Cow::Borrowed(text),
            Self::Plain(value) | Self::Other(value) => Cow::Owned(value.to_bun_string(global)?),
        })
    }

    /// `arg.length === expected`
    #[inline]
    fn length_is(&self, global: &JSGlobalObject, expected: usize) -> JsResult<bool> {
        Ok(match self {
            Self::Dashed(_, text) | Self::OfGroup(text) => text.length() == expected,
            Self::Plain(value) | Self::Other(value) => {
                get_length(global, *value)?.get_number() == Some(expected as f64)
            }
        })
    }

    /// `+arg.length`, as `<`, `>` and `-` take it
    #[inline]
    fn length(&self, global: &JSGlobalObject) -> JsResult<f64> {
        match self {
            Self::Dashed(_, text) | Self::OfGroup(text) => Ok(text.length() as f64),
            Self::Plain(value) | Self::Other(value) => {
                get_length(global, *value)?.to_number(global)
            }
        }
    }

    #[inline]
    fn char_at(&self, global: &JSGlobalObject, index: usize) -> JsResult<Short> {
        let text = self.text(global)?;
        let units = text.to_encoded_slice();
        Ok(Short((index < units.len).then(|| units.char_at(index))))
    }

    #[inline]
    fn starts_with_dash(&self, global: &JSGlobalObject) -> JsResult<bool> {
        match self {
            Self::Dashed(..) | Self::OfGroup(_) => Ok(true),
            Self::Plain(_) | Self::Other(_) => self.has_dash_at(global, 0),
        }
    }

    #[inline]
    fn has_dash_at(&self, global: &JSGlobalObject, index: usize) -> JsResult<bool> {
        Ok(self.char_at(global, index)?.0 == Some(DASH))
    }

    #[inline]
    fn slice(&self, global: &JSGlobalObject, start: usize, end: End) -> JsResult<Slice> {
        let of = self.text(global)?.into_owned();
        let length = of.length();
        let start = start.min(length);
        let end = match end {
            End::At(end) => end.min(length),
            End::OfText => length,
            End::BeforeLast => length.saturating_sub(1),
        };
        let range = start..end.max(start);
        Ok(Slice { of, range })
    }

    fn is_lone_short_option(&self, global: &JSGlobalObject) -> JsResult<bool> {
        Ok(self.length_is(global, 2)?
            && self.starts_with_dash(global)?
            && !self.has_dash_at(global, 1)?)
    }

    /// `-abc`, which is a group or an option and its value. Gives the `a`.
    fn first_short_option(&self, global: &JSGlobalObject) -> JsResult<Option<Short>> {
        if self.length(global)? <= 2.0
            || !self.starts_with_dash(global)?
            || self.has_dash_at(global, 1)?
        {
            return Ok(None);
        }
        self.char_at(global, 1).map(Some)
    }

    fn is_long_option(&self, global: &JSGlobalObject) -> JsResult<bool> {
        Ok(self.length(global)? > 2.0 && self.text(global)?.starts_with_ascii(b"--"))
    }

    fn has_inline_value(&self, global: &JSGlobalObject) -> JsResult<bool> {
        let text = self.text(global)?;
        Ok(text.substring(3).index_of_ascii_char(b'=').is_some())
    }
}

fn get_length(global: &JSGlobalObject, value: JSValue) -> JsResult<JSValue> {
    if value.is_null() {
        return Err(cannot_read(global, "null", "length"));
    }
    if value.is_undefined() {
        return Err(cannot_read(global, "undefined", "length"));
    }
    member(global, value, "length")
}

#[cold]
fn cannot_read(global: &JSGlobalObject, value: &str, property: &str) -> JsError {
    global.throw_type_error(format_args!(
        "Cannot read properties of {value} (reading '{property}')"
    ))
}

#[derive(Copy, Clone)]
enum End {
    At(usize),
    OfText,
    /// `slice(start, -1)`
    BeforeLast,
}

enum RawName {
    Arg(Arg),
    Short(Short),
    Long,
}

enum Value {
    Inline(Slice),
    NextArg(Arg),
}

struct OptionToken<'a> {
    name: Name<'a>,
    raw_name: RawName,
    value: Option<Value>,
}

impl<'a> OptionToken<'a> {
    #[inline]
    fn new(name: Name<'a>, raw_name: RawName, value: Option<Value>) -> Box<Self> {
        Box::new(Self {
            name,
            raw_name,
            value,
        })
    }

    fn raw_name(&self, global: &JSGlobalObject) -> JsResult<JSValue> {
        match &self.raw_name {
            RawName::Arg(arg) => arg.to_js(global),
            RawName::Short(short) => join(global, &[&"-", &*short.view()]),
            RawName::Long => join(global, &[&"--", &*self.name.view()]),
        }
    }
}

enum Token<'a> {
    Option(Box<OptionToken<'a>>),
    Positional(JSValue),
    OptionTerminator,
    Hole,
}

trait Part {
    fn append_to(&self, builder: &mut StringBuilder);
}

impl Part for &str {
    fn append_to(&self, builder: &mut StringBuilder) {
        builder.append_latin1(self.as_bytes());
    }
}

impl Part for String {
    fn append_to(&self, builder: &mut StringBuilder) {
        builder.append_string(self);
    }
}

/// Not `format!`: a short option is one code unit, which can be half of a surrogate pair.
fn join(global: &JSGlobalObject, parts: &[&dyn Part]) -> JsResult<JSValue> {
    let mut builder = StringBuilder::init();
    for part in parts {
        part.append_to(&mut builder);
    }
    builder.to_string(global)
}

fn join_text(global: &JSGlobalObject, parts: &[&dyn Part]) -> JsResult<String> {
    join(global, parts)?.to_bun_string(global)
}

#[cold]
fn throw<T>(global: &JSGlobalObject, code: ErrorCode, message: &[&dyn Part]) -> JsResult<T> {
    let message = join_text(global, message)?;
    Err(global.throw_value(code.with_message(global, &message)))
}

/// What a message calls the value that is wrong.
#[derive(Copy, Clone)]
enum Subject<'a> {
    Argument(&'static str),
    Option(&'a String),
    Property(&'a String, &'static str),
    DefaultElement(&'a String, u32),
}

impl Part for Subject<'_> {
    fn append_to(&self, builder: &mut StringBuilder) {
        let option = match *self {
            Self::Argument(name) => return name.append_to(builder),
            Self::Option(option) | Self::Property(option, _) | Self::DefaultElement(option, _) => {
                option
            }
        };
        builder.append_latin1(b"options.");
        builder.append_string(option);
        match *self {
            Self::Argument(_) | Self::Option(_) => {}
            Self::Property(_, property) => {
                builder.append_lchar(b'.');
                property.append_to(builder);
            }
            Self::DefaultElement(_, index) => {
                builder.append_latin1(b".default[");
                builder.append_usize(index as usize);
                builder.append_lchar(b']');
            }
        }
    }
}

#[cold]
fn invalid_type<T>(
    global: &JSGlobalObject,
    subject: Subject,
    expected: &'static str,
    value: JSValue,
) -> JsResult<T> {
    let kind = match subject {
        Subject::Argument(_) => "\" argument must be ",
        _ => "\" property must be ",
    };
    let received = JSGlobalObject::determine_specific_type(global, value)?;
    throw(
        global,
        ErrorCode::INVALID_ARG_TYPE,
        &[
            &"The \"",
            &subject,
            &kind,
            &expected,
            &". Received ",
            &received,
        ],
    )
}

/// Node.js validates with `Array.isArray()`, which is also true for a Proxy around an array.
fn is_array(global: &JSGlobalObject, mut value: JSValue) -> JsResult<bool> {
    while value.js_type() == JSType::ProxyObject {
        if value
            .get_proxy_internal_field(ProxyField::Handler)
            .is_null()
        {
            return Err(global.throw_type_error(format_args!(
                "Cannot perform 'IsArray' on a proxy that has been revoked"
            )));
        }
        value = value.get_proxy_internal_field(ProxyField::Target);
    }
    Ok(value.is_array())
}

fn validate_array(global: &JSGlobalObject, value: JSValue, subject: Subject) -> JsResult<()> {
    if is_array(global, value)? {
        return Ok(());
    }
    invalid_type(global, subject, "an instance of Array", value)
}

fn validate_object(global: &JSGlobalObject, value: JSValue, subject: Subject) -> JsResult<()> {
    if !is_array(global, value)? && value.is_object() && !value.is_callable() {
        return Ok(());
    }
    invalid_type(global, subject, "of type object", value)
}

fn validate_boolean(global: &JSGlobalObject, value: JSValue, subject: Subject) -> JsResult<bool> {
    OptionType::Boolean.validate(global, value, subject)?;
    Ok(value.as_boolean())
}

impl OptionType {
    fn validate(self, global: &JSGlobalObject, value: JSValue, subject: Subject) -> JsResult<()> {
        match self {
            Self::Boolean if !value.is_boolean() => {
                invalid_type(global, subject, "of type boolean", value)
            }
            Self::String if !value.is_string_literal() => {
                invalid_type(global, subject, "of type string", value)
            }
            Self::Boolean | Self::String => Ok(()),
        }
    }
}

/// Atoms, which are not hashed again for each option.
struct PropertyNames {
    r#type: String,
    short: String,
    multiple: String,
    default: String,
}

impl PropertyNames {
    fn new() -> Self {
        Self {
            r#type: String::create_atom(b"type"),
            short: String::create_atom(b"short"),
            multiple: String::create_atom(b"multiple"),
            default: String::create_atom(b"default"),
        }
    }
}

impl<'a> OptionDefinition<'a> {
    fn from_js(
        global: &JSGlobalObject,
        names: &PropertyNames,
        long: StringView<'a>,
        config: JSValue,
    ) -> JsResult<Self> {
        validate_object(global, config, Subject::Option(&long))?;

        let value = config
            .get_own(global, &names.r#type)?
            .unwrap_or(JSValue::UNDEFINED);
        let name = value
            .is_string_literal()
            .then(|| value.to_js_string_view(global));
        let r#type = match name.transpose()? {
            Some(name) if name.eq_ascii(b"string") => OptionType::String,
            Some(name) if name.eq_ascii(b"boolean") => OptionType::Boolean,
            _ => {
                let subject = Subject::Property(&long, "type");
                return invalid_type(global, subject, "('string|boolean')", value);
            }
        };

        let short = match config.get_own(global, &names.short)? {
            Some(value) => {
                let subject = Subject::Property(&long, "short");
                OptionType::String.validate(global, value, subject)?;
                let short = value.to_js_string_view(global)?;
                if short.length() != 1 {
                    let received = JSGlobalObject::inspect_for_error_message(global, value)?;
                    let reason = "' must be a single character. Received ";
                    let message: [&dyn Part; _] = [&"The property '", &subject, &reason, &received];
                    return throw(global, ErrorCode::INVALID_ARG_VALUE, &message);
                }
                Some(short.char_at(0))
            }
            None => None,
        };

        let multiple = match config.get_own(global, &names.multiple)? {
            Some(value) => validate_boolean(global, value, Subject::Property(&long, "multiple"))?,
            None => false,
        };

        let default = config
            .get_own(global, &names.default)?
            .filter(|it| !it.is_undefined());
        match default {
            Some(list) if multiple => {
                validate_array(global, list, Subject::Property(&long, "default"))?;
                let mut elements = list.array_iterator(global)?;
                while let Some(element) = elements.next()? {
                    let subject = Subject::DefaultElement(&long, elements.i - 1);
                    r#type.validate(global, element, subject)?;
                }
            }
            Some(value) => r#type.validate(global, value, Subject::Property(&long, "default"))?,
            None => {}
        }

        Ok(Self {
            long,
            short,
            r#type,
            multiple,
            default,
        })
    }
}

fn has_eval_option(global: &JSGlobalObject) -> JsResult<bool> {
    let vm = global.bun_vm();
    if vm.worker_ref().is_none() {
        return Ok(match vm.module_loader.interactive_eval_script.get() {
            Some(script) => !script.is_empty(),
            None => super::process::main_is_eval(vm),
        });
    }
    // A Worker has the options of the process, or those that it was given.
    let exec_argv = super::process::get_exec_argv(global)?;
    if !exec_argv.is_array() {
        return Ok(false);
    }
    let mut options = exec_argv.array_iterator(global)?;
    while let Some(option) = options.next()? {
        if option.is_string_literal() {
            let option = option.to_js_string_view(global)?;
            if (["-e", "--eval", "-p", "--print"].iter()).any(|it| option.eq_ascii(it.as_bytes())) {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

/// The arguments of the program in `process.argv`.
fn get_main_args(global: &JSGlobalObject, roots: &mut MarkedArgumentBuffer) -> JsResult<Args> {
    let start = if has_eval_option(global)? { 1 } else { 2 };
    let argv = super::process::get_argv(global)?;
    if !argv.is_array() {
        return Ok(Args::Whole(Vec::new()));
    }
    copy_args(global, argv, start, roots)
}

enum ArgsSource {
    Config(JSValue),
    /// Copied before a getter of the config can change `process.argv`.
    Process(Args),
}

enum Args {
    Whole(Vec<Arg>),
    /// Nothing after a hole is used, and a sparse array can have 2^32 - 1 of them.
    UpToHole(Vec<Arg>),
}

fn copy_args(
    global: &JSGlobalObject,
    args: JSValue,
    start: u32,
    roots: &mut MarkedArgumentBuffer,
) -> JsResult<Args> {
    let mut elements = args.array_iterator(global)?;
    elements.i = start;
    let mut copy = Vec::with_capacity(if elements.is_fast() {
        elements.len as usize
    } else {
        0
    });
    while let Some(element) = elements.next()? {
        if element.is_undefined() && !has_index(global, args, elements.i - 1)? {
            return Ok(Args::UpToHole(copy));
        }
        roots.append(element);
        copy.push(Arg::new(global, element)?);
    }
    Ok(Args::Whole(copy))
}

fn check_option_like_value(global: &JSGlobalObject, token: &OptionToken) -> JsResult<()> {
    let Some(Value::NextArg(Arg::Dashed(_, value) | Arg::OfGroup(value))) = &token.value else {
        return Ok(());
    };
    if value.length() == 1 {
        return Ok(());
    }
    let raw_name = token.raw_name(global)?;
    let raw_name = || raw_name.to_bun_string(global);
    let example = if raw_name()?.starts_with_ascii(b"--") {
        join_text(global, &[&"'", &raw_name()?, &"=-XYZ'"])?
    } else {
        let name = token.name.view();
        join_text(
            global,
            &[&"'--", &*name, &"=-XYZ' or '", &raw_name()?, &"-XYZ'"],
        )?
    };
    throw(
        global,
        ErrorCode::PARSE_ARGS_INVALID_OPTION_VALUE,
        &[
            &"Option '",
            &raw_name()?,
            &"' argument is ambiguous.\nDid you forget to specify the option argument for '",
            &raw_name()?,
            &"'?\nTo specify an option argument starting with a dash use ",
            &example,
            &".",
        ],
    )
}

#[cold]
fn unknown_option(global: &JSGlobalObject, config: &Config, token: &OptionToken) -> JsResult<()> {
    let raw_name = token.raw_name(global)?;
    let suggestion = if config.allow_positionals {
        let json = raw_name.json_stringify_fast(global)?;
        join_text(
            global,
            &[
                &". To specify a positional argument starting with a '-', place it at the end of \
                  the command after '--', as in '-- ",
                if json.is_empty() { &"undefined" } else { &json },
            ],
        )?
    } else {
        String::EMPTY
    };
    let raw_name = raw_name.to_bun_string(global)?;
    throw(
        global,
        ErrorCode::PARSE_ARGS_UNKNOWN_OPTION,
        &[&"Unknown option '", &raw_name, &"'", &suggestion],
    )
}

#[cold]
fn unexpected_positional<T>(global: &JSGlobalObject, value: JSValue) -> JsResult<T> {
    let text = if value.is_string_literal() || value.is_object() {
        value.to_bun_string(global)?
    } else {
        JSGlobalObject::inspect_for_error_message(global, value)?
    };
    throw(
        global,
        ErrorCode::PARSE_ARGS_UNEXPECTED_POSITIONAL,
        &[
            &"Unexpected argument '",
            &text,
            &"'. This command does not take positional arguments",
        ],
    )
}

impl Config<'_> {
    /// `foo` for `no-foo`
    fn negated<'n>(&self, name: &'n String) -> Option<StringView<'n>> {
        (self.allow_negative && name.starts_with_ascii(NEGATION))
            .then(|| name.substring(NEGATION.len()))
    }
}

fn check_option_usage(
    global: &JSGlobalObject,
    config: &Config,
    token: &OptionToken,
) -> JsResult<()> {
    let option = token.name.definition().or_else(|| {
        (config.negated(&token.name.view()))
            .and_then(|name| config.options.get(&name))
            .filter(|option| option.r#type == OptionType::Boolean)
    });
    let Some(option) = option else {
        return unknown_option(global, config, token);
    };

    let problem = match (option.r#type, &token.value) {
        (OptionType::String, None | Some(Value::NextArg(Arg::Other(_)))) => {
            " <value>' argument missing"
        }
        (OptionType::Boolean, Some(_)) => "' does not take an argument",
        (OptionType::String, Some(_)) | (OptionType::Boolean, None) => return Ok(()),
    };
    let (code, long) = (ErrorCode::PARSE_ARGS_INVALID_OPTION_VALUE, &*option.long);
    match option.short {
        None => throw(global, code, &[&"Option '--", long, &problem]),
        short => throw(
            global,
            code,
            &[&"Option '-", &*Short(short).view(), &", --", long, &problem],
        ),
    }
}

/// Gives the name that the token ends up with.
fn store_option<'n>(
    global: &JSGlobalObject,
    config: &Config,
    values: JSValue,
    long: &'n String,
    option: Option<&OptionDefinition>,
    value: Option<JSValue>,
) -> JsResult<StringView<'n>> {
    if long.eq_ascii(b"__proto__") {
        return Ok(StringView::new(long));
    }
    let (long, option, value) = match (value, config.negated(long)) {
        (None, Some(negated)) => {
            let option = config.options.get(&negated);
            (negated, option, JSValue::FALSE)
        }
        (value, _) => (
            StringView::new(long),
            option,
            value.unwrap_or(JSValue::TRUE),
        ),
    };
    if !option.is_some_and(|option| option.multiple) {
        values.put_may_be_index(global, &long, value)?;
    } else if let Some(list) = values.get_own(global, &long)? {
        list.push(global, value)?;
    } else {
        let list = JSValue::create_array_from_slice(global, &[value])?;
        values.put_may_be_index(global, &long, list)?;
    }
    Ok(long)
}

fn args_to_tokens<'a>(
    global: &JSGlobalObject,
    args: Args,
    options: &'a Options,
    roots: &mut MarkedArgumentBuffer,
) -> JsResult<Vec<(u32, Token<'a>)>> {
    let (mut remaining, hole) = match args {
        Args::Whole(args) => (args, None),
        Args::UpToHole(args) => (args, Some(Token::Hole)),
    };
    let mut tokens = Vec::with_capacity(remaining.len());
    let mut seen = 0;
    let mut group_count = 0;
    let mut positional = |arg: Arg| -> JsResult<Token> {
        let value = arg.to_js(global)?;
        if let Arg::OfGroup(_) = arg {
            roots.append(value);
        }
        Ok(Token::Positional(value))
    };

    remaining.reverse();
    while let Some(arg) = remaining.pop() {
        if group_count > 0 {
            group_count -= 1;
        } else {
            seen += 1;
        }
        let index = seen - 1;

        match &arg {
            Arg::Plain(value) => {
                tokens.push((index, Token::Positional(*value)));
                continue;
            }
            Arg::Dashed(_, text) | Arg::OfGroup(text) if text.eq_ascii(b"--") => {
                tokens.push((index, Token::OptionTerminator));
                for (index, arg) in (seen..).zip(remaining.into_iter().rev()) {
                    tokens.push((index, positional(arg)?));
                }
                tokens.extend(hole.map(|hole| (index, hole)));
                return Ok(tokens);
            }
            _ => {}
        }

        let mut take_value = |name: &Name| {
            let is_value = |next: &mut Arg| {
                name.takes_string() && !matches!(next, Arg::Other(it) if it.is_undefined_or_null())
            };
            remaining.pop_if(is_value).map(Value::NextArg)
        };

        let option = if arg.is_lone_short_option(global)? {
            let name = options.by_short(arg.char_at(global, 1)?);
            let value = take_value(&name);
            OptionToken::new(name, RawName::Arg(arg), value)
        } else if let Some(first) = arg.first_short_option(global)?
            && !options.by_short(first).takes_string()
        {
            let start = remaining.len();
            expand_group(global, &arg, options, &mut remaining)?;
            remaining[start..].reverse();
            group_count = remaining.len() - start;
            continue;
        } else if let Some(first) = arg.first_short_option(global)?
            && options.by_short(first).takes_string()
        {
            let short = arg.char_at(global, 1)?;
            let value = Value::Inline(arg.slice(global, 2, End::OfText)?);
            OptionToken::new(options.by_short(short), RawName::Short(short), Some(value))
        } else if arg.is_long_option(global)? && !arg.has_inline_value(global)? {
            let name = options.by_long(arg.slice(global, 2, End::OfText)?);
            let value = take_value(&name);
            OptionToken::new(name, RawName::Arg(arg), value)
        } else if arg.is_long_option(global)? && arg.has_inline_value(global)? {
            let equal = arg.text(global)?.index_of_ascii_char(b'=');
            let name = arg.slice(global, 2, equal.map_or(End::BeforeLast, End::At))?;
            let value = arg.slice(global, equal.map_or(0, |at| at + 1), End::OfText)?;
            let value = Value::Inline(value);
            OptionToken::new(options.by_long(name), RawName::Long, Some(value))
        } else {
            tokens.push((index, positional(arg)?));
            continue;
        };

        if let Some(Value::NextArg(_)) = option.value {
            seen += 1;
        }
        tokens.push((index, Token::Option(option)));
    }
    match hole {
        Some(_) => Err(cannot_read(global, "undefined", "length")),
        None => Ok(tokens),
    }
}

/// `-abfFILE` is `-a -b -fFILE`
fn expand_group(
    global: &JSGlobalObject,
    group: &Arg,
    options: &Options,
    expanded: &mut Vec<Arg>,
) -> JsResult<()> {
    let mut index = 1;
    while (index as f64) < group.length(global)? {
        let short = group.char_at(global, index)?;
        if options.by_short(short).takes_string() && index as f64 != group.length(global)? - 1.0 {
            expanded.push(Arg::of_group(
                &group.slice(global, index, End::OfText)?.view(),
            ));
            break;
        }
        expanded.push(Arg::lone(short));
        index += 1;
    }
    Ok(())
}

struct TokenList {
    array: JSValue,
    option: JSValue,
    positional: JSValue,
}

impl TokenList {
    fn push(
        &self,
        global: &JSGlobalObject,
        kind: JSValue,
        properties: &[(&'static str, JSValue)],
    ) -> JsResult<()> {
        let token = JSValue::create_empty_object(global, properties.len() + 1);
        token.put(global, b"kind", kind);
        for &(name, value) in properties {
            token.put(global, name.as_bytes(), value);
        }
        self.array.push(global, token)
    }
}

pub(crate) fn parse_args<'a>(cx: &mut JsScope<'a>, config: JsLocal<'a>) -> JsResult<JSValue> {
    let global = cx.global();
    MarkedArgumentBuffer::new(|roots| parse_args_impl(global, config.to_js(), roots))
}

fn parse_args_impl(
    global: &JSGlobalObject,
    config: JSValue,
    roots: &mut MarkedArgumentBuffer,
) -> JsResult<JSValue> {
    let get = |name: &'static str| -> JsResult<Option<JSValue>> {
        if config.is_undefined() {
            return Ok(None);
        }
        let value = config.get_own(global, &String::static_(name))?;
        Ok(value.filter(|it| !it.is_undefined_or_null()))
    };
    let args = match get("args")? {
        Some(args) => ArgsSource::Config(args),
        None => ArgsSource::Process(get_main_args(global, roots)?),
    };
    let strict = get("strict")?.unwrap_or(JSValue::TRUE);
    let allow_positionals =
        get("allowPositionals")?.unwrap_or_else(|| JSValue::from(!strict.to_boolean()));
    let return_tokens = get("tokens")?.unwrap_or(JSValue::FALSE);
    let allow_negative = get("allowNegative")?.unwrap_or(JSValue::FALSE);
    let options = get("options")?;

    if let ArgsSource::Config(args) = args {
        validate_array(global, args, Subject::Argument("args"))?;
    }
    let flag = |value, name| validate_boolean(global, value, Subject::Argument(name));
    let strict = flag(strict, "strict")?;
    let allow_positionals = flag(allow_positionals, "allowPositionals")?;
    let return_tokens = flag(return_tokens, "tokens")?;
    let allow_negative = flag(allow_negative, "allowNegative")?;

    let entries = match options {
        Some(options) => {
            validate_object(global, options, Subject::Argument("options"))?;
            let with_values = JSPropertyIteratorOptions::with_values();
            let options = options.to_object(global)?;
            Some(JSPropertyIterator::init(global, options, with_values)?)
        }
        None => None,
    };
    let mut definitions = Vec::with_capacity(entries.as_ref().map_or(0, |it| it.len));
    if let Some(entries) = &entries {
        let names = PropertyNames::new();
        while let Some((long, config)) = entries.next()? {
            let option = OptionDefinition::from_js(global, &names, long, config)?;
            if let Some(default) = option.default {
                roots.append(default);
            }
            definitions.push(option);
        }
    }
    let config = Config {
        options: Options(definitions),
        strict,
        allow_positionals,
        allow_negative,
    };

    let args = match args {
        ArgsSource::Config(args) => copy_args(global, args, 0, roots)?,
        ArgsSource::Process(args) => args,
    };
    let tokens = args_to_tokens(global, args, &config.options, roots)?;

    let values = JSValue::create_empty_object_with_null_prototype(global);
    let mut positionals = Vec::with_capacity(tokens.len());
    let token_list = if return_tokens {
        Some(TokenList {
            array: JSValue::create_empty_array(global, 0)?,
            option: String::static_("option").to_js(global)?,
            positional: String::static_("positional").to_js(global)?,
        })
    } else {
        None
    };

    for (index, token) in tokens {
        let index = ("index", JSValue::js_number_from_uint64(index.into()));
        match token {
            Token::Option(token) => {
                if config.strict {
                    check_option_usage(global, &config, &token)?;
                    check_option_like_value(global, &token)?;
                }
                let value = match &token.value {
                    Some(Value::Inline(value)) => Some(value.view().to_js(global)?),
                    Some(Value::NextArg(value)) => Some(value.to_js(global)?),
                    None => None,
                };
                let (name, option) = (token.name.view(), token.name.definition());
                let name = store_option(global, &config, values, &name, option, value)?;
                if let Some(list) = &token_list {
                    let inline_value = match token.value {
                        Some(Value::Inline(_)) => JSValue::TRUE,
                        Some(Value::NextArg(_)) => JSValue::FALSE,
                        None => JSValue::UNDEFINED,
                    };
                    let properties = [
                        ("name", name.to_js(global)?),
                        ("rawName", token.raw_name(global)?),
                        index,
                        ("value", value.unwrap_or(JSValue::UNDEFINED)),
                        ("inlineValue", inline_value),
                    ];
                    list.push(global, list.option, &properties)?;
                }
            }
            Token::Positional(value) => {
                if !config.allow_positionals {
                    return unexpected_positional(global, value);
                }
                positionals.push(value);
                if let Some(list) = &token_list {
                    list.push(global, list.positional, &[index, ("value", value)])?;
                }
            }
            Token::OptionTerminator => {
                if let Some(list) = &token_list {
                    let kind = String::static_("option-terminator").to_js(global)?;
                    list.push(global, kind, &[index])?;
                }
            }
            Token::Hole => return Err(cannot_read(global, "undefined", "kind")),
        }
    }

    for option in &config.options.0 {
        if let Some(default) = option.default
            && !option.long.eq_ascii(b"__proto__")
            && values.get_own(global, &option.long)?.is_none()
        {
            values.put_may_be_index(global, &option.long, default)?;
        }
    }

    let result = JSValue::create_empty_object(global, if return_tokens { 3 } else { 2 });
    result.put(global, b"values", values);
    let positionals = JSValue::create_array_from_slice(global, &positionals)?;
    result.put(global, b"positionals", positionals);
    if let Some(list) = token_list {
        result.put(global, b"tokens", list.array);
    }
    Ok(result)
}
