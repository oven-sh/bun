//! Node's command-line options: what `NODE_OPTIONS`, `--config-file` and the command line say
//! under Node's names. <https://github.com/nodejs/node/blob/v26.12.1/src/node_options-inl.h>

mod config_file;
mod help;
mod table;

use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};

use bstr::BStr;
use bun_core::{Global, Output, env_var, strings};
use bun_removable_features::{
    call_removable, removable_body, removable_body_behind_value, removable_definition,
};

use super::arguments::{AUTO_TABLE, NODE_SHORT_ALIASES};
use table::{ALIASES, IMPLICATIONS, OPTIONS};

/// The numbers are those of `internalBinding("options").types`.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
pub(crate) enum Kind {
    NoOp,
    V8Option,
    Boolean,
    Integer,
    UInteger,
    String,
    HostPort,
    StringList,
}

pub(crate) struct NodeOption {
    pub name: &'static str,
    pub kind: Kind,
    flags: u8,
    default: &'static str,
    help: &'static str,
}

impl NodeOption {
    pub(crate) fn is_allowed_in_environment(&self) -> bool {
        self.flags & table::ENV != 0
    }

    pub(crate) fn default_is_true(&self) -> bool {
        self.flags & table::TRUE != 0
    }

    fn takes_value(&self) -> bool {
        !matches!(self.kind, Kind::NoOp | Kind::V8Option | Kind::Boolean)
    }
}

pub(crate) use bun_core::node_module_flags::pretends_to_be_node as is_node;
pub(crate) use help::print_help;

pub(crate) fn all() -> &'static [NodeOption] {
    OPTIONS
}

pub(crate) fn aliases() -> &'static [(&'static str, &'static [&'static str])] {
    ALIASES
}

pub(crate) fn find(name: &[u8]) -> Option<&'static NodeOption> {
    OPTIONS
        .binary_search_by(|option| option.name.as_bytes().cmp(name))
        .ok()
        .map(|index| &OPTIONS[index])
}

fn find_alias(name: &[u8], suffix: &[u8]) -> Option<&'static [&'static str]> {
    ALIASES
        .iter()
        .find_map(|(from, to)| (from.as_bytes().strip_suffix(suffix) == Some(name)).then_some(*to))
}

#[derive(Clone)]
pub(crate) enum Value {
    Bool(bool),
    Text(Box<[u8]>),
}

#[derive(Clone)]
pub(crate) struct Setting {
    pub option: &'static NodeOption,
    pub value: Value,
    implied: bool,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Source {
    /// The process's `NODE_OPTIONS`. It is often written for another version of Node, so an
    /// option that this one does not know is skipped.
    Environment,
    /// Flags a config file spells out.
    ConfigFile,
    /// Bun's own flags are among these.
    CommandLine,
    WorkerEnvironment,
    WorkerExecArgv,
}

#[derive(Default)]
pub(crate) struct Parsed {
    pub settings: Vec<Setting>,
    /// What Node hands to V8: V8's options and the unknown ones.
    pub unhandled: Vec<Box<[u8]>>,
    pub error: Option<Vec<u8>>,
    /// Bun's own flags, each followed by its value.
    pub of_bun: Vec<Box<[u8]>>,
    /// How many words are flags, their values or the `--` after them.
    pub consumed: usize,
}

/// `ParseNodeOptionsEnvVar`
#[optimize(size)]
pub(crate) fn split_environment_variable(text: &[u8]) -> Result<Vec<Vec<u8>>, &'static str> {
    let mut words: Vec<Vec<u8>> = Vec::new();
    let mut is_in_string = false;
    let mut starts_word = true;
    let mut bytes = text.iter().copied();
    while let Some(mut byte) = bytes.next() {
        if byte == b'\\' && is_in_string {
            byte = bytes
                .next()
                .ok_or("invalid value for NODE_OPTIONS (invalid escape)\n")?;
        } else if byte == b' ' && !is_in_string {
            starts_word = true;
            continue;
        } else if byte == b'"' {
            is_in_string = !is_in_string;
            continue;
        }
        match words.last_mut() {
            Some(word) if !starts_word => word.push(byte),
            _ => {
                words.push(vec![byte]);
                starts_word = false;
            }
        }
    }
    if is_in_string {
        return Err("invalid value for NODE_OPTIONS (unterminated string)\n");
    }
    Ok(words)
}

fn bun_param(word: &[u8]) -> Option<&'static bun_clap::Param<usize>> {
    AUTO_TABLE.params().iter().find(|param| match word {
        [b'-', b'-', long @ ..] => param.names.long == Some(long),
        [b'-', short] => param.names.short == Some(*short),
        _ => false,
    })
}

fn bun_param_takes_next_word(word: &[u8]) -> Option<bool> {
    use bun_clap::Values;
    let word = NODE_SHORT_ALIASES
        .iter()
        .find_map(|(from, to)| (*from == word).then_some(*to))
        .unwrap_or(word);
    bun_param(word).map(|param| matches!(param.takes_value, Values::One | Values::Many))
}

/// Whether Node has the option that `word` names, and Bun's own parser has not.
pub(crate) fn is_flag_of_node_alone(word: &[u8]) -> bool {
    let name = without_value(word);
    if !name.starts_with(b"--") || bun_param(name).is_some() {
        return false;
    }
    let mut name = normalize(name);
    if name.starts_with(b"--no-") {
        name.drain(2..5);
    }
    find(&name).is_some() || ALIASES.iter().any(|it| it.0.as_bytes().starts_with(&name))
}

/// Flags that mean something else to `bun` than to `node`.
fn is_buns_own(name: &[u8], value: Option<&[u8]>) -> bool {
    if is_node() {
        return false;
    }
    match name {
        b"-c" | b"-i" | b"--check" => true,
        b"--loader" => value.is_some_and(maps_extension_to_loader),
        _ => false,
    }
}

/// `.ext:loader`
fn maps_extension_to_loader(value: &[u8]) -> bool {
    value.starts_with(b".")
        && strings::contains_char(value, b':')
        && !strings::contains_char(value, b'/')
}

/// Also through the `node` that `--bun` or a Docker image of Bun puts on the `PATH`.
fn runs_among_processes_of_bun() -> bool {
    !is_node()
        || (exec_path().and_then(bun_paths::dirname))
            .is_some_and(|directory| bun_paths::basename(directory).starts_with(b"bun-node"))
}

fn was_given_to_process(name: &[u8]) -> bool {
    let of_environment = (env_var::NODE_OPTIONS.get())
        .and_then(|text| split_environment_variable(text).ok())
        .unwrap_or_default();
    let exec_argv = process_exec_argv();
    (of_environment.iter().map(Vec::as_slice))
        .chain(exec_argv.iter().copied())
        .any(|word| matches!(normalize(word).strip_prefix(name), Some([] | [b'=', ..])))
}

/// Next.js puts `process.execArgv` into `NODE_OPTIONS`, and writes `-b` as `--b`. `resolved` is the
/// option that Node takes `written` for, and refuses.
fn may_come_from_exec_argv(written: &[u8], resolved: &[u8], source: Source) -> bool {
    let written = normalize(written);
    // `-e=code`
    if let [b'-', short, _, ..] = *written
        && bun_param_takes_next_word(&[b'-', short]) == Some(true)
        && runs_among_processes_of_bun()
    {
        return true;
    }
    let is_buns = bun_param_takes_next_word(&written).is_some()
        && !matches!(resolved, b"--help" | b"--version");
    let option = find(resolved);
    if is_buns && option.is_none() {
        return true;
    }
    runs_among_processes_of_bun()
        && (is_buns && !option.is_some_and(NodeOption::is_allowed_in_environment)
            || resolved == b"--env-file-if-exists"
            || source == Source::WorkerEnvironment
                && (written.len() <= b"--b".len() || was_given_to_process(&written)))
}

/// `new Worker(file, { execArgv: process.execArgv })`: what belongs to the process holds already.
fn repeats_exec_argv_of_process(word: &[u8], source: Source) -> bool {
    source == Source::WorkerExecArgv
        && !normalize(word).starts_with(b"--disallow-code-generation-from-strings")
        && runs_among_processes_of_bun()
        && process_exec_argv().contains(&word)
}

pub(crate) fn without_value(word: &[u8]) -> &[u8] {
    strings::index_of_char_usize(word, b'=').map_or(word, |end| &word[..end])
}

pub(crate) fn normalize(name: &[u8]) -> Vec<u8> {
    let mut name = name.to_vec();
    for byte in name.iter_mut().skip(2) {
        if *byte == b'_' {
            *byte = b'-';
        }
    }
    name
}

/// Whether `--name`, given without its dashes and without `=`, is an option of Node whose value
/// is the next argument.
pub(crate) fn long_flag_takes_value(name: &[u8]) -> bool {
    call_removable!(NodeOptions, ReturnDefault, takes_value_by_table, name)
}

#[inline(never)]
fn takes_value_by_table(name: &[u8]) -> bool {
    let name = normalize(&[b"--", name].concat());
    if config_file::is_bare_flag(&name) {
        return false;
    }
    let name = match find_alias(&name, b"") {
        Some([target]) => target.as_bytes(),
        Some(_) => return false,
        None => &name,
    };
    // `bun --run name` runs `name` too.
    (is_node() || name != b"--run") && find(name).is_some_and(NodeOption::takes_value)
}

/// Node ignores the value of its booleans. The flags that Bun 1.4 knew by this spelling go on refusing one.
#[optimize(size)]
fn unexpected_value_of_long_flag(name: &[u8]) -> bun_clap::UnexpectedValue {
    use bun_clap::UnexpectedValue::{IsIgnored, IsRefused, SkipsFlag};
    let dashed = normalize(name);
    match &*dashed {
        b"abort-on-uncaught-exception" | b"jitless" => SkipsFlag,
        b"enable-source-maps"
        | b"entry-url"
        | b"experimental-dtls"
        | b"experimental-print-required-tla"
        | b"experimental-shadow-realm"
        | b"experimental-vfs"
        | b"frozen-intrinsics"
        | b"permission"
        | b"permission-audit"
        | b"trace-sync-io" => IsIgnored,
        it if it.starts_with(b"allow-")
            || it.starts_with(b"report-")
            || it.ends_with(b"require-module") =>
        {
            IsIgnored
        }
        it if it == name => IsRefused,
        it if call_removable!(NodeOptions, ReturnDefault, is_boolean_by_table, it) => IsIgnored,
        _ => SkipsFlag,
    }
}

#[inline(never)]
fn is_boolean_by_table(name: &[u8]) -> bool {
    let positive = name.strip_prefix(b"no-").unwrap_or(name);
    find(&[b"--", positive].concat()).is_some_and(|option| option.kind == Kind::Boolean)
}

pub(crate) const FLAGS: bun_clap::NodeFlags = bun_clap::NodeFlags {
    takes_value: long_flag_takes_value,
    unexpected_value: unexpected_value_of_long_flag,
    reads_underscores: true,
};

/// The other one of `x` and `no-x`, if `--name` has the last word.
#[cold]
pub(crate) fn overruled_by(name: &[u8]) -> Option<Vec<u8>> {
    removable_body!(NodeOptions, ReturnDefault, {
        let name = normalize(&[b"--", name].concat());
        let (positive, opposite) = match name.strip_prefix(b"--no-") {
            Some(positive) => (positive, positive.to_vec()),
            None if is_node() => (&name[2..], [b"no-", &name[2..]].concat()),
            None => return None,
        };
        let option = find(&[b"--", positive].concat()).filter(|it| it.kind == Kind::Boolean)?;
        (process().flag(option.name) == (positive != opposite)).then_some(opposite)
    })
}

/// Whether the argument after `word` is its value.
pub(crate) fn takes_next_word(word: &[u8], next: Option<&[u8]>) -> bool {
    if matches!(word, b"-p" | b"--print") && matches!(next, Some(b"-e" | b"--eval")) {
        return false;
    }
    if let Some(takes) = bun_param_takes_next_word(word) {
        return takes;
    }
    match word.strip_prefix(b"--") {
        Some(name) if !strings::contains_char(name, b'=') => {
            if strings::contains_char(name, b'_')
                && let Some(takes) = bun_param_takes_next_word(&normalize(word))
            {
                return takes;
            }
            long_flag_takes_value(name) && next.is_some_and(|next| !next.starts_with(b"-"))
        }
        _ => false,
    }
}

/// The words of `argv` that `process.execArgv` lists.
pub(crate) fn exec_argv_words<'a>(argv: &[&'a [u8]]) -> Vec<&'a [u8]> {
    split_argv(argv).0
}

/// The flags, whether `run` stands among them, and what follows.
pub(crate) fn split_argv<'a, 'b>(argv: &'b [&'a [u8]]) -> (Vec<&'a [u8]>, bool, &'b [&'a [u8]]) {
    if is_node() {
        let words = argv.get(1..).unwrap_or_default();
        let consumed =
            removable_body_behind_value!(Tools, { parse(words, Source::CommandLine).consumed });
        let (flags, rest) = words.split_at(consumed);
        let ([flags @ .., b"--"] | flags) = flags;
        return (flags.to_vec(), false, rest);
    }
    let mut words = Vec::new();
    let mut seen_run = false;
    let mut index = 1;
    while let Some(&word) = argv.get(index) {
        if word == b"--" {
            break;
        }
        if word.starts_with(b"-") && word != b"-" {
            words.push(word);
            if takes_next_word(word, argv.get(index + 1).copied())
                && let Some(&value) = argv.get(index + 1)
            {
                words.push(value);
                index += 1;
            }
        } else if !seen_run && word == b"run" {
            seen_run = true;
        } else {
            break;
        }
        index += 1;
    }
    (words, seen_run, argv.get(index..).unwrap_or_default())
}

#[optimize(size)]
fn message(parts: &[&[u8]]) -> Option<Vec<u8>> {
    Some(parts.concat())
}

/// Earlier versions of Node have these. To skip one like other unknown options is to run without it.
pub(crate) const REMOVED_RESTRICTIONS: [&[u8]; 3] = [
    b"experimental-permission",
    b"experimental-policy",
    b"policy-integrity",
];

/// `OptionsParser::Parse`
pub(crate) fn parse(words: &[&[u8]], source: Source) -> Parsed {
    parse_words(words, source, false)
}

/// Next to `--test` and `--bench`, which are Node's, every flag means what it means to Node.
#[optimize(size)]
fn parse_words(words: &[&[u8]], source: Source, mut runs_node_runner: bool) -> Parsed {
    let mut skipped_buns_own = false;
    let is_environment = matches!(source, Source::Environment | Source::WorkerEnvironment);
    let knows_process_options =
        !matches!(source, Source::WorkerEnvironment | Source::WorkerExecArgv);
    let has_bun_flags = matches!(source, Source::CommandLine | Source::WorkerExecArgv);
    let skips_unknown = source == Source::Environment;
    // Without quotes around it, the code of `-e` goes on for an unknown number of words.
    let mut may_be_code = false;

    let mut parsed = Parsed::default();
    let mut remaining: std::collections::VecDeque<&[u8]> = words.iter().copied().collect();

    while let Some(&word) = remaining.front() {
        let is_flag = word.len() > 1 && word[0] == b'-';
        if !is_flag && !is_environment {
            break;
        }
        remaining.pop_front();
        if !is_flag {
            continue;
        }
        if word == b"--" {
            if may_be_code {
                continue;
            }
            if is_environment {
                parsed.error = message(&[b"-- is not allowed in NODE_OPTIONS"]);
            }
            break;
        }

        let is_long = word[1] == b'-';
        let (written_name, mut attached) = match strings::index_of_char_usize(word, b'=') {
            Some(index) if is_long => (&word[..index], Some(&word[index + 1..])),
            _ => (word, None),
        };
        let original_name = &word[..written_name.len() + usize::from(attached.is_some())];
        let mut name = normalize(written_name);
        runs_node_runner |= matches!(&*name, b"--test" | b"--bench");

        if has_bun_flags {
            if !is_long && word.len() > 2 && word != b"-pe" && !is_node() {
                // `-e=code`, `-rfile`
                let value = word[2..].strip_prefix(b"=").unwrap_or_else(|| &word[2..]);
                match word[1] {
                    b'e' | b'r' | b'C' => {
                        name.truncate(2);
                        attached = Some(value);
                    }
                    b'p' => {
                        remaining.push_front(value);
                        name = b"-pe".to_vec();
                    }
                    _ if (bun_param(&word[..2]))
                        .is_some_and(|param| param.takes_value != bun_clap::Values::None) =>
                    {
                        continue;
                    }
                    _ => {}
                }
            }
            if name == b"--preload" {
                name = b"--require".to_vec();
            }
            if matches!(&*name, b"--test" | b"--bench") && skipped_buns_own {
                return parse_words(words, source, true);
            }
            if !runs_node_runner
                && is_buns_own(&name, attached.or_else(|| remaining.front().copied()))
            {
                skipped_buns_own = true;
                if attached.is_none() && bun_param_takes_next_word(&name) == Some(true) {
                    remaining.pop_front();
                }
                continue;
            }
        }
        if is_environment
            && name == b"--loader"
            && (attached.or_else(|| remaining.front().copied()))
                .is_some_and(maps_extension_to_loader)
            && runs_among_processes_of_bun()
        {
            continue;
        }
        if attached.is_none() && config_file::is_bare_flag(&name) {
            attached = Some(config_file::DEFAULT_NAME);
        }

        let is_negation = name.starts_with(b"--no-");
        if is_negation {
            name.drain(2..5);
        }

        loop {
            let has_argument = remaining
                .front()
                .is_some_and(|next| !next.is_empty() && next[0] != b'-');
            let Some(expansion) = find_alias(&name, b"")
                .or_else(|| attached.and_then(|_| find_alias(&name, b"=")))
                .or_else(|| has_argument.then(|| find_alias(&name, b" <arg>")).flatten())
            else {
                break;
            };
            for extra in expansion[1..].iter().rev() {
                remaining.push_front(extra.as_bytes());
            }
            if name == expansion[0].as_bytes() {
                break;
            }
            name = expansion[0].as_bytes().to_vec();
        }

        let found = find(&name)
            .filter(|option| knows_process_options || option.flags & table::PROCESS == 0);
        if is_environment && !found.is_some_and(NodeOption::is_allowed_in_environment) {
            may_be_code |= matches!(
                written_name,
                b"--eval" | b"--print" | b"--e" | b"--p" | [b'-', b'e' | b'p', ..]
            ) && runs_among_processes_of_bun();
            if may_be_code || may_come_from_exec_argv(written_name, &name, source) {
                if attached.is_none() && takes_next_word(written_name, remaining.front().copied()) {
                    remaining.pop_front();
                }
                continue;
            }
            if found.is_none()
                && skips_unknown
                && name.iter().all(u8::is_ascii_graphic)
                && !(is_node() && REMOVED_RESTRICTIONS.contains(&&name[2..]))
            {
                if attached.is_none() && remaining.front().is_some_and(|next| next[0] != b'-') {
                    remaining.pop_front();
                }
                continue;
            }
            parsed.error = message(&[original_name, b" is not allowed in NODE_OPTIONS"]);
            break;
        }

        // V8 refuses `--jitless=false`.
        if attached.is_some()
            && found.is_some_and(|option| option.kind == Kind::V8Option)
            && !name.starts_with(b"--max-")
            && name != b"--disallow-code-generation-from-strings"
        {
            if knows_process_options && !runs_among_processes_of_bun() {
                parsed.error = message(&[b"bad option: ", word]);
                break;
            }
            if !repeats_exec_argv_of_process(word, source) {
                parsed.unhandled.push(word.into());
            }
            continue;
        }

        for (cause, implied, value) in IMPLICATIONS {
            let cause = cause.as_bytes();
            let applies = match cause.strip_prefix(b"--no-") {
                Some(positive) => is_negation && positive == &name[2..],
                None => !is_negation && cause == name,
            };
            if applies && let Some(option) = find(implied.as_bytes()) {
                parsed.settings.push(Setting {
                    option,
                    value: Value::Bool(*value),
                    implied: true,
                });
            }
        }

        let Some(option) = found else {
            let bun_takes_value = (has_bun_flags && find(&name).is_none())
                .then(|| bun_param_takes_next_word(written_name))
                .flatten();
            match bun_takes_value {
                Some(takes_value) => {
                    parsed.of_bun.push(word.into());
                    if takes_value && attached.is_none() {
                        parsed.of_bun.extend(remaining.pop_front().map(Into::into));
                    }
                }
                None if repeats_exec_argv_of_process(word, source) => {
                    if takes_next_word(word, remaining.front().copied()) {
                        remaining.pop_front();
                    }
                }
                None => parsed.unhandled.push(word.into()),
            }
            continue;
        };

        if is_negation && !matches!(option.kind, Kind::Boolean | Kind::V8Option) {
            // `--no-experimental-fetch` and its kin were booleans in earlier versions.
            if option.kind == Kind::NoOp && (skips_unknown || runs_among_processes_of_bun()) {
                continue;
            }
            // `--no-env-file`
            if has_bun_flags && bun_param(&normalize(written_name)).is_some() {
                parsed.of_bun.push(word.into());
                continue;
            }
            parsed.error = message(&[
                word,
                b" is an invalid negation because it is not a boolean option",
            ]);
            break;
        }

        let value = if option.takes_value() {
            let is_optional = option.name == "--run";
            let value = match (attached, remaining.front().copied()) {
                (Some(value), _) => Some(value).filter(|value| is_optional || !value.is_empty()),
                (None, None) => is_optional.then_some(&b""[..]),
                (None, Some(next)) if next.starts_with(b"-") => {
                    if is_optional {
                        Some(&b""[..])
                    } else if source == Source::CommandLine
                        && !is_node()
                        && bun_param_takes_next_word(written_name) == Some(true)
                    {
                        remaining.pop_front()
                    } else {
                        None
                    }
                }
                (None, Some(next)) => {
                    remaining.pop_front();
                    Some(match next {
                        [b'\\', b'-', ..] => &next[1..],
                        _ => next,
                    })
                }
            };
            let Some(value) = value else {
                parsed.error = message(&[original_name, b" requires an argument"]);
                break;
            };
            if option.flags & table::STRICT != 0 && strings::parse_int::<u64>(value, 10).is_err() {
                parsed.error = message(&[b"invalid value for ", &name]);
                break;
            }
            if option.kind == Kind::HostPort && split_host_port(value).is_none() {
                parsed.error = message(&[b"must be 0 or in range 1024 to 65535."]);
                break;
            }
            Value::Text(value.into())
        } else if option.kind == Kind::V8Option {
            if !repeats_exec_argv_of_process(word, source) {
                parsed.unhandled.push(word.into());
            }
            match attached {
                Some(value) => Value::Text(value.into()),
                None => Value::Bool(!is_negation),
            }
        } else {
            Value::Bool(!is_negation)
        };
        if option.name == "--stack-trace-limit" && !repeats_exec_argv_of_process(word, source) {
            parsed.unhandled.push(word.into());
        }
        parsed.settings.push(Setting {
            option,
            value,
            implied: false,
        });
    }
    parsed.consumed = words.len().saturating_sub(remaining.len());
    parsed
}

/// `SplitHostPort`. An empty host or a port of `None` leaves that part as it was.
#[optimize(size)]
fn split_host_port(text: &[u8]) -> Option<(&[u8], Option<u16>)> {
    fn without_brackets(host: &[u8]) -> &[u8] {
        match host {
            [b'[', inner @ .., b']'] => inner,
            _ => host,
        }
    }
    #[optimize(size)]
    fn port(text: &[u8]) -> Option<u16> {
        let digits = text.iter().take_while(|byte| byte.is_ascii_digit()).count();
        if digits == 0 {
            return Some(0);
        }
        strings::parse_int::<u16>(&text[..digits], 10)
            .ok()
            .filter(|&port| port == 0 || port >= 1024)
    }
    let host = without_brackets(text);
    if host.len() < text.len() {
        return Some((host, Some(9229)));
    }
    match strings::last_index_of_char(text, b':') {
        None if text.iter().all(u8::is_ascii_digit) => Some((b"", Some(port(text)?))),
        None => Some((text, Some(9229))),
        Some(colon) => Some((
            without_brackets(&text[..colon]),
            Some(port(&text[colon + 1..])?),
        )),
    }
}

/// `<execPath>: <message>` and exit code 9, as Node reports a bad command line.
#[cold]
#[inline(never)]
#[optimize(size)]
pub(crate) fn exit_with_error(message: &[u8]) -> ! {
    print_error(message);
    Global::exit(9);
}

#[optimize(size)]
fn print_error(message: &[u8]) {
    let exec_path = exec_path().unwrap_or(b"bun");
    const EOL: &str = if cfg!(windows) { "\r\n" } else { "\n" };
    Output::print_error(format_args!(
        "{}: {}{EOL}",
        BStr::new(exec_path),
        BStr::new(message)
    ));
    Output::flush();
}

// ─── the options of this process ─────────────────────────────────────────────

static IGNORES_ENVIRONMENT: AtomicBool = AtomicBool::new(false);
static ARGV: OnceLock<&'static [&'static bun_core::ZStr]> = OnceLock::new();
/// From `NODE_OPTIONS` and from the config file.
static PRESET: OnceLock<Vec<Setting>> = OnceLock::new();
static PRESET_WORDS: OnceLock<Vec<Box<[u8]>>> = OnceLock::new();
static PRESET_WORD_SLICES: OnceLock<Vec<&'static [u8]>> = OnceLock::new();

/// A compiled executable is not configured through Node's environment variable or files, and its
/// arguments are the program's. `argv` has its name, the embedded flags and `BUN_OPTIONS`.
pub(crate) fn read_only(argv: &'static [&'static bun_core::ZStr]) {
    IGNORES_ENVIRONMENT.store(true, Ordering::Relaxed);
    let _ = ARGV.set(argv);
}

fn process_argv() -> Vec<&'static [u8]> {
    let argv =
        ARGV.get()
            .copied()
            .unwrap_or_else(|| match bun_standalone_graph::Graph::get_ref() {
                Some(_) => &[],
                None => bun_core::argv().as_slice(),
            });
    argv.iter().map(|word| word.as_bytes()).collect()
}

fn process_exec_argv() -> Vec<&'static [u8]> {
    exec_argv_words(&process_argv())
}

/// Reads `NODE_OPTIONS` and the files the command line names, unless the process `only_launches`
/// others. Returns the flags to parse before those of the command line, each one word.
#[inline]
pub(crate) fn load(only_launches: impl FnOnce() -> bool) -> &'static [&'static [u8]] {
    let argv = bun_core::argv().as_slice();
    let _ = ARGV.set(argv);
    if IGNORES_ENVIRONMENT.load(Ordering::Relaxed) {
        return &[];
    }
    let variable = env_var::NODE_OPTIONS.get();
    let names_file = argv.iter().skip(1).any(|word| {
        let word = word.as_bytes();
        word.starts_with(b"--env-file") || config_file::is_flag(word)
    });
    if (variable.is_none() && !names_file) || only_launches() {
        return &[];
    }
    load_preset(variable)
}

/// What the files of `--env-file` and `--env-file-if-exists` define, by Node's rules.
#[optimize(size)]
fn env_files_of_node(exec_argv: &[&[u8]]) -> &'static [(Box<[u8]>, Box<[u8]>)] {
    ENV_FILES_OF_NODE.get_or_init(|| {
        let mut loader = bun_dotenv::env_loader::Loader::init();
        let mut has_error = false;
        for setting in parse(exec_argv, Source::CommandLine).settings {
            let (name @ ("--env-file" | "--env-file-if-exists"), Value::Text(path)) =
                (setting.option.name, &setting.value)
            else {
                continue;
            };
            let mut contents = Vec::new();
            let flags = bun_sys::O::RDONLY | bun_sys::O::CLOEXEC;
            match bun_sys::File::openat(bun_sys::Fd::cwd(), path, flags, 0) {
                Ok(file) if file.read_to_end_into(&mut contents).is_ok() => {
                    loader.load_from_string::<true, false>(&contents);
                }
                Ok(_) => {
                    has_error = true;
                    print_error(&[path, &b": invalid format"[..]].concat());
                }
                Err(_) if name == "--env-file" => {
                    has_error = true;
                    print_error(&[path, &b": not found"[..]].concat());
                }
                Err(_) => Output::print_errorln(format_args!(
                    "{} not found. Continuing without it.",
                    BStr::new(path)
                )),
            }
        }
        if has_error {
            Global::exit(9);
        }
        (loader.map.map.iter())
            .map(|(name, value)| (Box::from(&name[..]), Box::from(&value.value[..])))
            .collect()
    })
}

static ENV_FILES_OF_NODE: OnceLock<Vec<(Box<[u8]>, Box<[u8]>)>> = OnceLock::new();

#[optimize(size)]
pub(crate) fn apply_env_files_of_node(loader: &mut bun_dotenv::env_loader::Loader) {
    for (name, value) in ENV_FILES_OF_NODE.get().into_iter().flatten() {
        loader.map.put_default(name, value);
    }
}

#[optimize(size)]
fn node_options_of_env_files(exec_argv: &[&[u8]]) -> Option<Vec<u8>> {
    if is_node() {
        return (env_files_of_node(exec_argv).iter())
            .find_map(|(name, value)| (**name == *b"NODE_OPTIONS").then(|| value.to_vec()));
    }
    let mut found = None;
    let skips_optional = exec_argv.contains(&&b"--no-env-file"[..]);
    for setting in parse(exec_argv, Source::CommandLine).settings {
        if let (name @ ("--env-file" | "--env-file-if-exists"), Value::Text(path)) =
            (setting.option.name, &setting.value)
            && (name == "--env-file" || !skips_optional)
            // A pipe can be read once, which is left to the loader of the environment.
            && bun_sys::stat(&bun_core::ZBox::from_bytes(path))
                .is_ok_and(|stat| bun_sys::S::ISREG(stat.st_mode as _))
            && let Ok(contents) = bun_sys::File::read_from(bun_sys::Fd::cwd(), path)
        {
            let mut loader = bun_dotenv::env_loader::Loader::init();
            loader.load_from_string::<true, false>(&contents);
            if let Some(value) = loader.map.get(b"NODE_OPTIONS") {
                found = Some(value.to_vec());
            }
        }
    }
    found
}

#[cold]
#[inline(never)]
#[optimize(size)]
fn load_preset(variable: Option<&[u8]>) -> &'static [&'static [u8]] {
    removable_definition!(Tools, load_preset);
    let exec_argv = process_exec_argv();
    if is_node() {
        env_files_of_node(&exec_argv);
    }
    let config = config_file::load(&exec_argv);

    let split = |text: &[u8]| {
        split_environment_variable(text).unwrap_or_else(|error| exit_with_error(error.as_bytes()))
    };
    let mut words = split(&config.node_options);
    let of_environment = variable.map(<[u8]>::to_vec);
    if let Some(text) = of_environment.or_else(|| node_options_of_env_files(&exec_argv)) {
        let more = split(&text);
        let mut more: Vec<&[u8]> = more.iter().map(Vec::as_slice).collect();
        // Next.js puts the `process.execArgv` of `bun --watch` here, for children that have to end.
        // A `--watch-path` without a value stays to be reported: `without` would drop the flag after it.
        if runs_among_processes_of_bun() && parse(&more, Source::Environment).error.is_none() {
            more = super::watch_mode::without(&more, &["--watch"], &["--watch-path"]);
        }
        words.extend(more.into_iter().map(<[u8]>::to_vec));
    }

    let mut preset = Vec::new();
    for (words, source) in [
        (&words, Source::Environment),
        (&config.namespace_flags, Source::ConfigFile),
    ] {
        let words: Vec<&[u8]> = words.iter().map(Vec::as_slice).collect();
        let parsed = parse(&words, source);
        if let Some(error) = parsed.error {
            exit_with_error(&error);
        }
        preset.extend(parsed.settings);
    }

    let words = PRESET_WORDS.get_or_init(|| as_words(&preset));
    let _ = PRESET.set(preset);
    let words = PRESET_WORD_SLICES.get_or_init(|| words.iter().map(|word| &**word).collect());
    if words.iter().any(|word| bun_core::is_bootstrap_flag(word)) {
        bun_core::set_has_preset_bootstrap_flag();
    }
    words
}

static LINK_NAMED_NODE: OnceLock<Box<[u8]>> = OnceLock::new();

/// Looks for the symbolic link that the process was started through. On Windows the link is a hard
/// one, which the path of the executable names already.
#[cfg(not(windows))]
#[inline(never)]
#[optimize(size)]
pub(crate) fn find_link_named_node() {
    let (Some(argv0), Ok(executable)) = (bun_core::argv().get(0), bun_core::self_exe_path()) else {
        return;
    };
    if bun_paths::basename(argv0.as_bytes()) != b"node" {
        return;
    }
    let mut buffer = bun_paths::path_buffer_pool::get();
    let cwd = super::getcwd_or_exe_dir(&mut buffer);
    let path = env_var::PATH.get().unwrap_or_default();
    let Some(found) = bun_which::which(path, cwd, argv0.as_bytes()) else {
        return;
    };
    let link = bun_paths::Path::resolve(&[cwd, found.as_bytes()]);
    if let (Ok(a), Ok(b)) = (bun_sys::stat(&link), bun_sys::stat(executable))
        && (a.st_dev, a.st_ino) == (b.st_dev, b.st_ino)
    {
        let _ = LINK_NAMED_NODE.set(link.as_bytes().into());
    }
}

pub(crate) fn is_link_named_node(path: &[u8]) -> bool {
    LINK_NAMED_NODE.get().is_some_and(|link| **link == *path)
}

/// `process.execPath`
pub(crate) fn exec_path() -> Option<&'static [u8]> {
    (LINK_NAMED_NODE.get().map(|link| &**link))
        .or_else(|| Some(bun_core::self_exe_path().ok()?.as_bytes()))
}

const SELECT_WHAT_RUNS: &[&[u8]] = &[
    b"--check",
    b"--eval",
    b"--help",
    b"--interactive",
    b"--print",
    b"--version",
];

/// The first word after the flags, unless a flag makes it something else than the file to run.
pub(crate) fn script_among<'a>(words: &[&'a [u8]]) -> Option<&'a [u8]> {
    let first = *words.first()?;
    if !first.starts_with(b"-") {
        return Some(first);
    }
    let parsed = parse(words, Source::CommandLine);
    let is_argument = parsed.settings.iter().any(|setting| {
        SELECT_WHAT_RUNS.contains(&setting.option.name.as_bytes())
            || matches!(
                setting.option.name,
                "--test" | "--bench" | "--run" | "--vfs-load"
            )
    });
    if is_argument || parsed.error.is_some() || words[..parsed.consumed].ends_with(&[b"--"]) {
        return None;
    }
    words.get(parsed.consumed).copied()
}

/// Whether V8 takes the flag, which is then not a mistake.
fn is_v8_flag(word: &[u8]) -> bool {
    let name = word.strip_prefix(b"-").unwrap_or(word);
    let name = without_value(name.strip_prefix(b"-").unwrap_or(name));
    let name = &normalize(&[b"--", name].concat())[2..];
    let positive = (name.strip_prefix(b"no-")).or_else(|| name.strip_prefix(b"no"));
    strings::split(include_bytes!("v8_flags.txt"), b"\n")
        .any(|flag| !flag.is_empty() && (flag == name || Some(flag) == positive))
}

pub(crate) struct CommandLineOfNode {
    /// Those of [`load`] and those of the command line, for Bun's own parser.
    pub flags: &'static [&'static [u8]],
    /// The script and its arguments.
    pub rest: Vec<Box<[u8]>>,
}

/// Reads the command line the way `node` does.
#[inline(never)]
pub(crate) fn load_as_node() -> CommandLineOfNode {
    removable_definition!(Tools, load_as_node);
    let preset = load(|| false);
    let words: Vec<&'static [u8]> = bun_core::argv().iter().skip(1).collect();
    let owned = |words: &[&[u8]]| words.iter().map(|&word| word.into()).collect();
    if preset.is_empty() && !words.first().is_some_and(|word| word.starts_with(b"-")) {
        return CommandLineOfNode {
            flags: &[],
            rest: owned(&words),
        };
    }

    let parsed = parse(&words, Source::CommandLine);
    if let Some(error) = parsed.error {
        exit_with_error(&error);
    }
    check_command_line();
    let of_bun_options = &words[..bun_core::bun_options_argc().min(words.len())];
    let is_known = |word: &[u8]| {
        let name = without_value(word);
        is_v8_flag(word) || find(&normalize(name)).is_some() || of_bun_options.contains(&word)
    };
    let mut bad = (parsed.unhandled.iter())
        .filter(|word| !is_known(word))
        .peekable();
    if bad.peek().is_some() {
        bad.for_each(|word| print_error(&[b"bad option: ", &**word].concat()));
        Global::exit(9);
    }

    let mut flags = preset.to_vec();
    flags.extend(
        (parsed.of_bun.into_iter())
            .chain(words_without(&parsed.settings, SELECT_WHAT_RUNS))
            .filter(|word| !word.starts_with(b"--env-file="))
            .map(|word| super::cli_dupe(&word)),
    );
    CommandLineOfNode {
        flags: super::cli_arena().alloc_slice_copy(&flags),
        rest: owned(&words[parsed.consumed..]),
    }
}

/// `GetBashCompletion`
#[optimize(size)]
pub(crate) fn bash_completion() -> String {
    let names = (OPTIONS.iter().map(|option| option.name)).chain(ALIASES.iter().map(|it| it.0));
    let names: Vec<&str> = names.filter(|name| !name.starts_with('[')).collect();
    format!(
        "_node_complete() {{
  local cur_word options
  cur_word=\"${{COMP_WORDS[COMP_CWORD]}}\"
  if [[ \"${{cur_word}}\" == -* ]] ; then
    COMPREPLY=( $(compgen -W '{}' -- \"${{cur_word}}\") )
    return 0
  else
    COMPREPLY=( $(compgen -f \"${{cur_word}}\") )
    return 0
  fi
}}
complete -o filenames -o nospace -o bashdefault -F _node_complete node node_g",
        names.join(" ")
    )
}

pub(crate) fn as_words(settings: &[Setting]) -> Vec<Box<[u8]>> {
    // The processes a watched program starts inherit its environment.
    words_without(settings, &[b"--watch"])
}

#[optimize(size)]
fn words_without(settings: &[Setting], left_out: &[&[u8]]) -> Vec<Box<[u8]>> {
    let mut words = Vec::with_capacity(settings.len());
    for setting in settings {
        let name = setting.option.name.as_bytes();
        if setting.implied || !name.starts_with(b"--") || left_out.contains(&name) {
            continue;
        }
        words.push(
            match &setting.value {
                Value::Bool(true) => name.to_vec(),
                Value::Bool(false) => [b"--no-", &name[2..]].concat(),
                Value::Text(text) => [name, b"=", text].concat(),
            }
            .into_boxed_slice(),
        );
    }
    words
}

/// [`as_words`] leaves the flag out.
pub(crate) fn preset_asks_to_watch() -> bool {
    !preset().is_empty() && flag_of_process("--watch") == Flag::On
}

#[cold]
pub(crate) fn add_optional_env_files(env_files: &mut Vec<Box<[u8]>>) {
    removable_body!(NodeOptions, ReturnDefault, {
        let mut required = core::mem::take(env_files).into_iter();
        for setting in process_settings() {
            match (setting.option.name, &setting.value) {
                ("--env-file", Value::Text(_)) => env_files.extend(required.next()),
                ("--env-file-if-exists", Value::Text(path)) if bun_sys::exists(path) => {
                    env_files.push(Box::from(&**path));
                }
                _ => {}
            }
        }
        env_files.extend(required);
    })
}

#[cold]
pub(crate) fn only_node_asks_to_watch() -> bool {
    removable_body!(NodeOptions, ReturnDefault, {
        needs_watch_mode_of_node() || process().flag("--watch-preserve-output")
    })
}

/// A process that starts itself again knows no `--watch-path`, and would hand a config file that asks to watch to its children.
#[cold]
pub(crate) fn needs_watch_mode_of_node() -> bool {
    removable_body!(NodeOptions, ReturnDefault, {
        Options(preset()).flag("--watch") || process().list("--watch-path").next().is_some()
    })
}

/// Reports what Node refuses among the flags that Bun's own parser skipped.
#[cold]
#[inline(never)]
pub(crate) fn check_command_line() {
    call_removable!(NodeOptions, ReturnDefault, check_flags_of_node);
}

#[inline(never)]
#[optimize(size)]
fn check_flags_of_node() {
    if let Some(error) = parse(&process_exec_argv(), Source::CommandLine).error {
        exit_with_error(&error);
    }
    if let Some(error) = check_values(process()) {
        exit_with_error(&error);
    }
    // No revert is defined for this release line.
    if let Some(cve) = process().list("--security-revert").next() {
        print_error(&[b"Error: Attempt to revert an unknown CVE [", cve, b"]"].concat());
        Global::exit(12);
    }
    if process().text("--use-largepages") == Some(b"on") {
        print_error(b"--use-largepages is no longer supported.");
    }
    set_heap_limits();
}

#[optimize(size)]
fn set_heap_limits() {
    unsafe extern "C" {
        safe fn Bun__setHeapLimitFlags(old: f64, old_percentage: f64, semi: f64, heap: f64);
    }
    let number = |name| {
        (process().text(name))
            .and_then(|text| core::str::from_utf8(text.trim_ascii_start()).ok())
            .and_then(|text| text.parse::<f64>().ok())
            .unwrap_or(0.0)
    };
    Bun__setHeapLimitFlags(
        number("--max-old-space-size"),
        number("--max-old-space-size-percentage"),
        number("--max-semi-space-size"),
        number("--max-heap-size"),
    );
}

/// The system store adds to the bundled roots, so the two flags go together.
pub(crate) fn set_ca_store_from_flags(has_flag: impl Fn(&'static [u8]) -> bool) {
    if has_flag(b"--use-openssl-ca") {
        for other in [&b"--use-bundled-ca"[..], b"--use-system-ca"] {
            if has_flag(other) {
                exit_with_error(
                    &[
                        b"either --use-openssl-ca or ",
                        other,
                        b" can be used, not both",
                    ]
                    .concat(),
                );
            }
        }
    }
    Global::set_ca_store_from_flags(|flag| {
        has_flag(flag) && !(flag == b"--use-bundled-ca" && has_flag(b"--use-system-ca"))
    });
}

/// `CheckOptions`, for the options that Bun's own parser does not know.
#[optimize(size)]
fn check_values(options: Options<'_>) -> Option<Vec<u8>> {
    let is_none_of = |name: &'static str, allowed: &[&[u8]]| {
        (options.text(name)).is_some_and(|value| !allowed.contains(&value))
    };
    if let Some(error) = check_process_timeout(options) {
        return Some(error);
    }
    if is_none_of("--use-largepages", &[b"off", b"on", b"silent"]) {
        return message(&[b"invalid value for --use-largepages"]);
    }
    if is_none_of("--disable-proto", &[b"delete", b"throw"]) {
        return message(&[b"invalid mode passed to --disable-proto"]);
    }
    if let Some(value) = options.text("--max-old-space-size-percentage") {
        let percentage = (core::str::from_utf8(value.trim_ascii_start()).ok())
            .and_then(|value| value.parse::<f64>().ok());
        if !percentage.is_some_and(|percentage| percentage > 0.0 && percentage <= 100.0) {
            return message(&[
                b"--max-old-space-size-percentage must be greater than 0 and up to 100. Got: ",
                value,
            ]);
        }
    }
    let input_types: [&[u8]; 4] = [
        b"commonjs",
        b"module",
        b"commonjs-typescript",
        b"module-typescript",
    ];
    if is_none_of("--input-type", &input_types) {
        return message(&[
            b"--input-type must be \"module\",\"commonjs\", \"module-typescript\" or \"commonjs-typescript\"",
        ]);
    }
    if (options.text("--heapsnapshot-near-heap-limit")).is_some_and(|it| it.starts_with(b"-")) {
        return message(&[b"--heapsnapshot-near-heap-limit must not be negative"]);
    }
    if is_none_of("--trace-require-module", &[b"all", b"no-node-modules"]) {
        return message(&[b"invalid value for --trace-require-module"]);
    }
    if let Some(error) = check_runner_values(options) {
        return message(&[error.as_bytes()]);
    }
    if options.text("--vfs-load").is_some() && !options.flag("--experimental-vfs") {
        return message(&[b"--vfs-load requires --experimental-vfs"]);
    }
    if options.list("--vfs-load").nth(1).is_some() {
        return message(&[b"--vfs-load may only be given once"]);
    }
    if is_node() && options.flag("--check") && options.flag("[has_eval_string]") {
        return message(&[b"either --check or --eval can be used, not both"]);
    }
    let modes: [&[u8]; 5] = [
        b"warn-with-error-code",
        b"throw",
        b"strict",
        b"warn",
        b"none",
    ];
    if is_node() && is_none_of("--unhandled-rejections", &modes) {
        return message(&[b"invalid value for --unhandled-rejections"]);
    }
    if (is_node() && options.flag("--debug")) || options.flag("--debug-brk") {
        return message(&[
            b"[DEP0062]: `node --debug` and `node --debug-brk` are invalid. Please use `node --inspect` and `node --inspect-brk` instead.",
        ]);
    }
    if let Some(destinations) = options.text("--inspect-publish-uid")
        && strings::split(destinations, b",").any(|it| it != b"stderr" && it != b"http")
    {
        return message(&[b"--inspect-publish-uid destination can be stderr or http"]);
    }
    None
}

/// `ParseDurationMilliseconds`
#[optimize(size)]
pub(crate) fn duration_in_milliseconds(text: &[u8]) -> Option<u64> {
    let digits = text.iter().take_while(|byte| byte.is_ascii_digit()).count();
    let multiplier: u64 = match &text[digits..] {
        b"ms" => 1,
        b"s" => 1000,
        b"m" => 60 * 1000,
        b"h" => 60 * 60 * 1000,
        _ => return None,
    };
    let amount = strings::parse_int::<u64>(&text[..digits], 10).ok()?;
    (amount > 0 && amount <= u64::MAX / 2 / 1_000_000 / multiplier).then(|| amount * multiplier)
}

#[optimize(size)]
fn check_process_timeout(options: Options<'_>) -> Option<Vec<u8>> {
    let Some(value) = options.text("--process-timeout") else {
        return (options.flag("--report-on-process-timeout"))
            .then(|| b"--report-on-process-timeout must be used with --process-timeout".to_vec());
    };
    if duration_in_milliseconds(value).is_none() {
        return message(&[
            b"invalid value for --process-timeout: '",
            value,
            b"'. Expected a positive integer followed by a unit (ms, s, m or h), e.g. 30s",
        ]);
    }
    let is_set = |name: &'static str| match name {
        "--inspect-port" => (options.text(name).and_then(split_host_port))
            .is_some_and(|it| !matches!(it, (b"" | b"127.0.0.1", None | Some(9229)))),
        "--inspect-publish-uid" => options.text(name).is_some_and(|it| it != b"stderr,http"),
        _ => options.flag(name),
    };
    let conflicts = [
        "--inspect-brk-node",
        "--inspect-brk",
        "--inspect-wait",
        "--inspect",
        "--inspect-port",
        "--inspect-publish-uid",
        "--run",
        "--build-snapshot",
    ];
    if let Some(name) = conflicts.into_iter().find(|name| is_set(name)) {
        return message(&[
            b"either --process-timeout or ",
            name.as_bytes(),
            b" can be used, not both",
        ]);
    }
    let argv: Vec<&[u8]> = bun_core::argv().iter().collect();
    (split_argv(&argv).2.first() == Some(&&b"inspect"[..]))
        .then(|| b"--process-timeout cannot be used with `node inspect`".to_vec())
}

#[optimize(size)]
fn check_runner_values(options: Options<'_>) -> Option<&'static str> {
    let is_isolation =
        |name: &'static str| matches!(options.text(name), None | Some(b"none" | b"process"));
    let (test, bench) = (options.flag("--test"), options.flag("--bench"));
    let check = options.flag("--check");
    let eval = options.flag("[has_eval_string]");
    let interactive = options.flag("--interactive");
    let watch = options.flag("--watch");
    let checks = [
        (
            bench && test,
            "either --bench or --test can be used, not both",
        ),
        (
            bench && !is_isolation("--bench-isolation"),
            "invalid value for --bench-isolation",
        ),
        (
            bench && options.text("--bench-samples") == Some(b"0"),
            "--bench-samples must be greater than 0",
        ),
        (
            bench && check,
            "either --bench or --check can be used, not both",
        ),
        (
            bench && eval,
            "either --bench or --eval can be used, not both",
        ),
        (
            bench && interactive,
            "either --bench or --interactive can be used, not both",
        ),
        (
            bench && watch,
            "either --bench or --watch can be used, not both",
        ),
        (
            test && !is_isolation("--test-isolation"),
            "invalid value for --test-isolation",
        ),
        (
            test && check,
            "either --test or --check can be used, not both",
        ),
        (
            test && eval,
            "either --test or --eval can be used, not both",
        ),
        (
            test && interactive,
            "either --test or --interactive can be used, not both",
        ),
        (
            test && options.list("--watch-path").next().is_some(),
            "--watch-path cannot be used in combination with --test",
        ),
        (
            watch && options.flag("--test-force-exit"),
            "either --watch or --test-force-exit can be used, not both",
        ),
        (
            options.flag("[has_bench_options]") && !options.flag("--experimental-bench"),
            "--experimental-bench is required to use --bench or related options",
        ),
    ];
    (checks.into_iter()).find_map(|(fails, error)| fails.then_some(error))
}

fn preset() -> &'static [Setting] {
    PRESET.get().map(Vec::as_slice).unwrap_or_default()
}

pub(crate) fn preset_words() -> &'static [&'static [u8]] {
    (PRESET_WORD_SLICES.get().map(Vec::as_slice)).unwrap_or_default()
}

/// What holds in a Worker whose `NODE_OPTIONS` or `execArgv` replace those of the process.
#[optimize(size)]
pub(crate) fn worker_settings(
    environment: Option<Vec<Setting>>,
    exec_argv: Option<Vec<Setting>>,
) -> Vec<Setting> {
    let (preset, command_line) = process_settings().split_at(preset().len());
    let mut settings = Vec::new();
    for (of_process, own) in [(preset, environment), (command_line, exec_argv)] {
        let is_kept = |it: &&Setting| {
            own.is_none()
                || it.option.flags & (table::PROCESS | table::PERMISSION) != 0
                || it.option.name.starts_with("--report-exclude-")
        };
        settings.extend(of_process.iter().filter(is_kept).cloned());
        let own = own.into_iter().flatten();
        settings.extend(own.filter(|it| it.option.flags & table::PERMISSION == 0));
    }
    settings
}

/// Every option that was set, in the order of rising precedence.
fn process_settings() -> &'static [Setting] {
    static SETTINGS: OnceLock<Vec<Setting>> = OnceLock::new();
    SETTINGS.get_or_init(|| {
        let mut settings = preset().to_vec();
        settings.extend(parse(&process_exec_argv(), Source::CommandLine).settings);
        settings.extend(settings_after_command());
        settings
    })
}

/// Of `bun test` and `bun repl`, where `process.execArgv` ends. Only the flags that Bun's parser applies.
fn settings_after_command() -> Vec<Setting> {
    let argv = process_argv();
    let [b"test" | b"repl", rest @ ..] = split_argv(&argv).2 else {
        return Vec::new();
    };
    let mut settings = Vec::new();
    for (index, &word) in rest.iter().enumerate().take_while(|(_, it)| **it != b"--") {
        let name = &*normalize(without_value(word));
        let negated = name.strip_prefix(b"--no-").map(|it| [b"--", it].concat());
        let positive = negated.as_deref().unwrap_or(name);
        if !is_node()
            && name.starts_with(b"--")
            && !matches!(positive, b"--watch" | b"--eval" | b"--print" | b"--preload")
            && (bun_param(name).is_some() || bun_param(positive).is_some())
        {
            let len = 1 + usize::from(takes_next_word(word, rest.get(index + 1).copied()));
            let words = rest.get(index..index + len).unwrap_or_default();
            settings.extend(parse(words, Source::CommandLine).settings);
        }
    }
    settings
}

#[derive(Clone, Copy)]
pub(crate) struct Options<'a>(pub &'a [Setting]);

/// The options of the process. A Worker's `execArgv` is not among them.
pub(crate) fn process() -> Options<'static> {
    Options(process_settings())
}

pub(crate) const TLS_VERSIONS: [&str; 6] = [
    "--tls-min-v1.0",
    "--tls-min-v1.1",
    "--tls-min-v1.2",
    "--tls-min-v1.3",
    "--tls-max-v1.2",
    "--tls-max-v1.3",
];

/// The minimum and the maximum, 0 without a flag. The widest bound wins, and one on the command line takes the
/// place of the one in `NODE_OPTIONS`.
#[optimize(size)]
pub(crate) fn tls_versions(
    is_on: &dyn Fn(&'static str) -> bool,
    is_on_command_line: &dyn Fn(&'static str) -> bool,
) -> [u16; 2] {
    use bun_boringssl_sys::{TLS1_1_VERSION, TLS1_2_VERSION, TLS1_3_VERSION, TLS1_VERSION};
    let [min0, min1, min2, min3, max2, max3] = TLS_VERSIONS;
    let minimums = [
        (min0, TLS1_VERSION),
        (min1, TLS1_1_VERSION),
        (min2, TLS1_2_VERSION),
        (min3, TLS1_3_VERSION),
    ];
    let maximums = [(max3, TLS1_3_VERSION), (max2, TLS1_2_VERSION)];
    [&minimums[..], &maximums].map(|flags| {
        let mut given = flags.iter().filter(|it| is_on(it.0));
        let of_command_line = given.clone().find(|it| is_on_command_line(it.0));
        (of_command_line.or_else(|| given.next())).map_or(0, |it| it.1)
    })
}

#[cold]
pub(crate) fn is_on_command_line(name: &'static str) -> bool {
    removable_body!(NodeOptions, ReturnDefault, {
        Options(&process_settings()[preset().len()..]).flag(name)
    })
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub(crate) enum Flag {
    On,
    Off,
    /// `--trim` removed Node's options: the executable reads Bun's own flags alone.
    #[default]
    Removed,
}

pub(crate) fn flag_of_process(name: &'static str) -> Flag {
    removable_body!(NodeOptions, ReturnDefault, {
        if process().flag(name) {
            Flag::On
        } else {
            Flag::Off
        }
    })
}

pub(crate) fn text_of_process(name: &'static str) -> Option<&'static [u8]> {
    removable_body!(NodeOptions, ReturnDefault, { process().text(name) })
}

impl<'a> Options<'a> {
    fn values(self, name: &'a str) -> impl DoubleEndedIterator<Item = &'a Value> {
        debug_assert!(find(name.as_bytes()).is_some(), "{name} is not an option");
        (self.0.iter())
            .filter(move |setting| setting.option.name == name)
            .map(|setting| &setting.value)
    }

    pub(crate) fn has(self, name: &'a str) -> bool {
        self.values(name).next().is_some()
    }

    pub(crate) fn flag(self, name: &'a str) -> bool {
        match self.values(name).next_back() {
            Some(Value::Bool(value)) => *value,
            Some(Value::Text(_)) => true,
            None => {
                let variable = match name {
                    "--pending-deprecation" => env_var::NODE_PENDING_DEPRECATION.get(),
                    "--preserve-symlinks" => env_var::NODE_PRESERVE_SYMLINKS.get(),
                    "--use-env-proxy" => env_var::NODE_USE_ENV_PROXY.get(),
                    "--preserve-symlinks-main" => {
                        return env_var::NODE_PRESERVE_SYMLINKS_MAIN.get().unwrap_or(false);
                    }
                    "--use-system-ca" => return env_var::NODE_USE_SYSTEM_CA.get().unwrap_or(false),
                    _ => {
                        return find(name.as_bytes()).is_some_and(|option| {
                            option.default_is_true() || option.default == "1"
                        });
                    }
                };
                variable == Some(b"1")
            }
        }
    }

    pub(crate) fn list(self, name: &'a str) -> impl DoubleEndedIterator<Item = &'a [u8]> {
        self.values(name).filter_map(|value| match value {
            Value::Text(text) => Some(&**text),
            Value::Bool(_) => None,
        })
    }

    /// The value that was given. `None` without one, whatever the default.
    pub(crate) fn text(self, name: &'a str) -> Option<&'a [u8]> {
        self.list(name).next_back()
    }

    pub(crate) fn text_or_default(self, option: &'a NodeOption) -> &'a [u8] {
        self.text(option.name).unwrap_or(option.default.as_bytes())
    }

    /// `atoll` or `strtoull` of the value.
    pub(crate) fn number(self, option: &'a NodeOption) -> f64 {
        let text = self.text_or_default(option).trim_ascii_start();
        let (is_negative, digits) = match text {
            [b'-', rest @ ..] => (true, rest),
            [b'+', rest @ ..] => (false, rest),
            _ => (false, text),
        };
        let magnitude =
            (digits.iter().take_while(|byte| byte.is_ascii_digit())).fold(0u64, |number, digit| {
                number
                    .saturating_mul(10)
                    .saturating_add(u64::from(digit - b'0'))
            });
        match (option.kind, is_negative) {
            (Kind::UInteger, true) => magnitude.wrapping_neg() as f64,
            (_, true) => -(magnitude as f64),
            (_, false) => magnitude as f64,
        }
    }

    #[optimize(size)]
    pub(crate) fn inspect_host_and_port(self) -> (&'a [u8], u16) {
        let (mut host, mut port) = (&b"127.0.0.1"[..], 9229);
        for (new_host, new_port) in self.list("--inspect-port").filter_map(split_host_port) {
            if !new_host.is_empty() {
                host = new_host;
            }
            port = new_port.unwrap_or(port);
        }
        (host, port)
    }
}
