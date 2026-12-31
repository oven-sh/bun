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

#[derive(Clone, Copy)]
pub(crate) struct NodeOption {
    pub name: &'static str,
    pub kind: Kind,
    flags: u8,
    help: &'static str,
}

impl NodeOption {
    pub(crate) fn is_allowed_in_environment(&self) -> bool {
        self.flags & table::ENV != 0
    }

    pub(crate) fn default_is_true(&self) -> bool {
        self.flags & table::TRUE != 0
    }

    fn default_value(&self) -> &'static str {
        table::DEFAULTS
            .iter()
            .find(|(name, _)| *name == self.name)
            .map_or("", |(_, value)| value)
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
        // strip_suffix() calls memcmp even for an empty suffix, where it is slow.
        .filter(|(from, _)| from.len() == name.len() + suffix.len())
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
    pub bun_args: Vec<Box<[u8]>>,
    /// How many args are flags, their values or the `--` after them.
    pub consumed: usize,
}

/// `ParseNodeOptionsEnvVar`
#[optimize(size)]
pub(crate) fn split_environment_variable(text: &[u8]) -> Result<Vec<Vec<u8>>, &'static str> {
    let mut args: Vec<Vec<u8>> = Vec::new();
    let mut is_in_string = false;
    let mut starts_arg = true;
    let mut bytes = text.iter().copied();
    while let Some(mut byte) = bytes.next() {
        if byte == b'\\' && is_in_string {
            byte = bytes
                .next()
                .ok_or("invalid value for NODE_OPTIONS (invalid escape)\n")?;
        } else if byte == b' ' && !is_in_string {
            starts_arg = true;
            continue;
        } else if byte == b'"' {
            is_in_string = !is_in_string;
            continue;
        }
        match args.last_mut() {
            Some(arg) if !starts_arg => arg.push(byte),
            _ => {
                args.push(vec![byte]);
                starts_arg = false;
            }
        }
    }
    if is_in_string {
        return Err("invalid value for NODE_OPTIONS (unterminated string)\n");
    }
    Ok(args)
}

fn bun_param(arg: &[u8]) -> Option<&'static bun_clap::Param<usize>> {
    AUTO_TABLE.params().iter().find(|param| match arg {
        [b'-', b'-', long @ ..] => param.names.long == Some(long),
        [b'-', short] => param.names.short == Some(*short),
        _ => false,
    })
}

fn bun_param_takes_next_arg(arg: &[u8]) -> Option<bool> {
    use bun_clap::Values;
    let arg = NODE_SHORT_ALIASES
        .iter()
        .find_map(|(from, to)| (*from == arg).then_some(*to))
        .unwrap_or(arg);
    bun_param(arg).map(|param| matches!(param.takes_value, Values::One | Values::Many))
}

/// Whether `arg` is a Node option that Bun's own parser does not know.
pub(crate) fn is_node_only_flag(arg: &[u8]) -> bool {
    let name = without_value(arg);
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
fn is_bun_specific_flag(name: &[u8], value: Option<&[u8]>) -> bool {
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

/// Whether this runs as `bun`, or as the `node` shim that `--bun` or a Docker image of Bun puts on the `PATH`.
fn is_bun_or_node_shim() -> bool {
    !is_node()
        || (exec_path().and_then(bun_paths::dirname))
            .is_some_and(|directory| bun_paths::basename(directory).starts_with(b"bun-node"))
}

fn was_given_to_process(name: &[u8]) -> bool {
    let from_environment = (env_var::NODE_OPTIONS.get())
        .and_then(|text| split_environment_variable(text).ok())
        .unwrap_or_default();
    let exec_argv = process_exec_argv();
    (from_environment.iter().map(Vec::as_slice))
        .chain(exec_argv.iter().copied())
        .any(|arg| matches!(normalize(arg).strip_prefix(name), Some([] | [b'=', ..])))
}

/// Next.js puts `process.execArgv` into `NODE_OPTIONS`, and writes `-b` as `--b`. `resolved` is the
/// option that Node takes `written` for, and refuses.
fn may_come_from_exec_argv(written: &[u8], resolved: &[u8], source: Source) -> bool {
    let written = normalize(written);
    // `-e=code`
    if let [b'-', short, _, ..] = *written
        && bun_param_takes_next_arg(&[b'-', short]) == Some(true)
        && is_bun_or_node_shim()
    {
        return true;
    }
    let is_bun_flag = bun_param_takes_next_arg(&written).is_some()
        && !matches!(resolved, b"--help" | b"--version");
    let option = find(resolved);
    if is_bun_flag && option.is_none() {
        return true;
    }
    is_bun_or_node_shim()
        && (is_bun_flag && !option.is_some_and(NodeOption::is_allowed_in_environment)
            || resolved == b"--env-file-if-exists"
            || source == Source::WorkerEnvironment
                && (written.len() <= b"--b".len() || was_given_to_process(&written)))
}

/// `new Worker(file, { execArgv: process.execArgv })`: process-wide flags already apply.
fn repeats_process_exec_argv(arg: &[u8], source: Source) -> bool {
    source == Source::WorkerExecArgv
        && !normalize(arg).starts_with(b"--disallow-code-generation-from-strings")
        && is_bun_or_node_shim()
        && process_exec_argv().contains(&arg)
}

pub(crate) fn without_value(arg: &[u8]) -> &[u8] {
    strings::index_of_char_usize(arg, b'=').map_or(arg, |end| &arg[..end])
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
    call_removable!(NodeOptions, ReturnDefault, node_option_takes_value, name)
}

#[inline(never)]
fn node_option_takes_value(name: &[u8]) -> bool {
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
fn unexpected_value_policy(name: &[u8]) -> bun_clap::UnexpectedValue {
    use bun_clap::UnexpectedValue::{Ignore, Reject, SkipFlag};
    let dashed = normalize(name);
    match &*dashed {
        b"abort-on-uncaught-exception" | b"jitless" => SkipFlag,
        b"enable-source-maps"
        | b"entry-url"
        | b"experimental-dtls"
        | b"experimental-print-required-tla"
        | b"experimental-shadow-realm"
        | b"experimental-vfs"
        | b"frozen-intrinsics"
        | b"permission"
        | b"permission-audit"
        | b"trace-sigint"
        | b"trace-sync-io" => Ignore,
        it if it.starts_with(b"allow-")
            || it.starts_with(b"report-")
            || it.ends_with(b"require-module") =>
        {
            Ignore
        }
        it if it == name => Reject,
        it if call_removable!(NodeOptions, ReturnDefault, is_boolean_node_option, it) => Ignore,
        _ => SkipFlag,
    }
}

#[inline(never)]
fn is_boolean_node_option(name: &[u8]) -> bool {
    let positive = name.strip_prefix(b"no-").unwrap_or(name);
    find(&[b"--", positive].concat()).is_some_and(|option| option.kind == Kind::Boolean)
}

pub(crate) const FLAGS: bun_clap::NodeFlags = bun_clap::NodeFlags {
    takes_value: long_flag_takes_value,
    unexpected_value: unexpected_value_policy,
    accepts_underscores: true,
};

/// The opposite flag (`x` for `no-x`, and the reverse), if `--name` overrides it.
#[cold]
pub(crate) fn overridden_flag(name: &[u8]) -> Option<Vec<u8>> {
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

/// Whether the argument after `arg` is its value.
pub(crate) fn takes_next_arg(arg: &[u8], next: Option<&[u8]>) -> bool {
    if matches!(arg, b"-p" | b"--print") && matches!(next, Some(b"-e" | b"--eval")) {
        return false;
    }
    if let Some(takes) = bun_param_takes_next_arg(arg) {
        return takes;
    }
    match arg.strip_prefix(b"--") {
        Some(name) if !strings::contains_char(name, b'=') => {
            if strings::contains_char(name, b'_')
                && let Some(takes) = bun_param_takes_next_arg(&normalize(arg))
            {
                return takes;
            }
            long_flag_takes_value(name) && next.is_some_and(|next| !next.starts_with(b"-"))
        }
        _ => false,
    }
}

/// The args of `argv` that `process.execArgv` lists.
pub(crate) fn collect_exec_argv<'a>(argv: &[&'a [u8]]) -> Vec<&'a [u8]> {
    split_argv(argv).0
}

/// These describe this process's entry point. `fork()` would run its child as a cron job.
pub(crate) fn without_cron_flags<'a>(mut args: &[&'a [u8]]) -> Vec<&'a [u8]> {
    let mut kept = Vec::with_capacity(args.len());
    while let Some(&arg) = args.first() {
        let has_value = (args.get(1)).is_some_and(|&next| takes_next_arg(arg, Some(next)));
        let (flag, rest) = args.split_at(1 + usize::from(has_value));
        let name = normalize(without_value(arg));
        if !matches!(&*name, b"--cron-title" | b"--cron-period") {
            kept.extend_from_slice(flag);
        }
        args = rest;
    }
    kept
}

/// The flags, whether `run` stands among them, and what follows.
pub(crate) fn split_argv<'a, 'b>(argv: &'b [&'a [u8]]) -> (Vec<&'a [u8]>, bool, &'b [&'a [u8]]) {
    if is_node() {
        let args = argv.get(1..).unwrap_or_default();
        let consumed =
            removable_body_behind_value!(Tools, { parse(args, Source::CommandLine).consumed });
        let (flags, rest) = args.split_at(consumed);
        let ([flags @ .., b"--"] | flags) = flags;
        return (flags.to_vec(), false, rest);
    }
    let mut args = Vec::new();
    let mut seen_run = false;
    let mut index = 1;
    while let Some(&arg) = argv.get(index) {
        if arg == b"--" {
            break;
        }
        if arg.starts_with(b"-") && arg != b"-" {
            args.push(arg);
            if takes_next_arg(arg, argv.get(index + 1).copied())
                && let Some(&value) = argv.get(index + 1)
            {
                args.push(value);
                index += 1;
            }
        } else if !seen_run && arg == b"run" {
            seen_run = true;
        } else {
            break;
        }
        index += 1;
    }
    (args, seen_run, argv.get(index..).unwrap_or_default())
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
pub(crate) fn parse(args: &[&[u8]], source: Source) -> Parsed {
    parse_args(args, source, false)
}

/// Next to `--test` and `--bench`, which are Node's, every flag means what it means to Node.
#[optimize(size)]
fn parse_args(args: &[&[u8]], source: Source, mut runs_node_runner: bool) -> Parsed {
    let mut skipped_bun_specific_flag = false;
    let is_environment = matches!(source, Source::Environment | Source::WorkerEnvironment);
    let knows_process_options =
        !matches!(source, Source::WorkerEnvironment | Source::WorkerExecArgv);
    let has_bun_flags = matches!(source, Source::CommandLine | Source::WorkerExecArgv);
    let skips_unknown = source == Source::Environment;
    // Without quotes around it, the code of `-e` goes on for an unknown number of args.
    let mut may_be_eval_code = false;

    let mut parsed = Parsed::default();
    let mut remaining: std::collections::VecDeque<&[u8]> = args.iter().copied().collect();

    while let Some(&arg) = remaining.front() {
        let is_flag = matches!(arg, [b'-', _, ..]);
        if !is_flag && !is_environment {
            break;
        }
        remaining.pop_front();
        if !is_flag {
            continue;
        }
        if arg == b"--" {
            if may_be_eval_code {
                continue;
            }
            if is_environment {
                parsed.error = message(&[b"-- is not allowed in NODE_OPTIONS"]);
            }
            break;
        }

        let is_long = arg.starts_with(b"--");
        let (written_name, mut attached) = match strings::index_of_char_usize(arg, b'=') {
            Some(index) if is_long => (&arg[..index], Some(&arg[index + 1..])),
            _ => (arg, None),
        };
        let original_name = &arg[..written_name.len() + usize::from(attached.is_some())];
        let mut name = normalize(written_name);
        runs_node_runner |= matches!(&*name, b"--test" | b"--bench");

        if has_bun_flags {
            if !is_long
                && let Some((flag, rest @ [_, ..])) = arg.split_first_chunk::<2>()
                && arg != b"-pe"
                && !is_node()
            {
                // `-e=code`, `-rfile`
                let value = rest.strip_prefix(b"=").unwrap_or(rest);
                match flag[1] {
                    b'e' | b'r' | b'C' => {
                        name.truncate(2);
                        attached = Some(value);
                    }
                    b'p' => {
                        remaining.push_front(value);
                        name = b"-pe".to_vec();
                    }
                    _ if bun_param(flag)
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
            if matches!(&*name, b"--test" | b"--bench") && skipped_bun_specific_flag {
                return parse_args(args, source, true);
            }
            if !runs_node_runner
                && is_bun_specific_flag(&name, attached.or_else(|| remaining.front().copied()))
            {
                skipped_bun_specific_flag = true;
                if attached.is_none() && bun_param_takes_next_arg(&name) == Some(true) {
                    remaining.pop_front();
                }
                continue;
            }
        }
        if is_environment
            && name == b"--loader"
            && (attached.or_else(|| remaining.front().copied()))
                .is_some_and(maps_extension_to_loader)
            && is_bun_or_node_shim()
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
                .is_some_and(|next| next.first().is_some_and(|&first| first != b'-'));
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
        if found.is_none()
            && !knows_process_options
            && is_removed_feature_flag(arg)
            && is_bun_or_node_shim()
        {
            continue;
        }
        if is_environment && !found.is_some_and(NodeOption::is_allowed_in_environment) {
            may_be_eval_code |= matches!(
                written_name,
                b"--eval" | b"--print" | b"--e" | b"--p" | [b'-', b'e' | b'p', ..]
            ) && is_bun_or_node_shim();
            if may_be_eval_code || may_come_from_exec_argv(written_name, &name, source) {
                if attached.is_none() && takes_next_arg(written_name, remaining.front().copied()) {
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
            if knows_process_options && !is_bun_or_node_shim() {
                parsed.error = message(&[b"bad option: ", arg]);
                break;
            }
            if !repeats_process_exec_argv(arg, source) {
                parsed.unhandled.push(arg.into());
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
                .then(|| bun_param_takes_next_arg(written_name))
                .flatten();
            match bun_takes_value {
                Some(takes_value) => {
                    parsed.bun_args.push(arg.into());
                    if takes_value && attached.is_none() {
                        parsed
                            .bun_args
                            .extend(remaining.pop_front().map(Into::into));
                    }
                }
                None if repeats_process_exec_argv(arg, source) => {
                    if takes_next_arg(arg, remaining.front().copied()) {
                        remaining.pop_front();
                    }
                }
                None => parsed.unhandled.push(arg.into()),
            }
            continue;
        };

        if is_negation && !matches!(option.kind, Kind::Boolean | Kind::V8Option) {
            // `--no-experimental-fetch` and its kin were booleans in earlier versions.
            if option.kind == Kind::NoOp && (skips_unknown || is_bun_or_node_shim()) {
                continue;
            }
            // `--no-env-file`
            if has_bun_flags && bun_param(&normalize(written_name)).is_some() {
                parsed.bun_args.push(arg.into());
                continue;
            }
            parsed.error = message(&[
                arg,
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
                        && bun_param_takes_next_arg(written_name) == Some(true)
                    {
                        remaining.pop_front()
                    } else {
                        None
                    }
                }
                (None, Some(next)) => {
                    remaining.pop_front();
                    Some(match next {
                        [b'\\', rest @ ..] if rest.starts_with(b"-") => rest,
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
            if !repeats_process_exec_argv(arg, source) {
                parsed.unhandled.push(arg.into());
            }
            match attached {
                Some(value) => Value::Text(value.into()),
                None => Value::Bool(!is_negation),
            }
        } else {
            Value::Bool(!is_negation)
        };
        if option.name == "--stack-trace-limit" && !repeats_process_exec_argv(arg, source) {
            parsed.unhandled.push(arg.into());
        }
        parsed.settings.push(Setting {
            option,
            value,
            implied: false,
        });
    }
    parsed.consumed = args.len().saturating_sub(remaining.len());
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
static PRESET_ARGS: OnceLock<Vec<Box<[u8]>>> = OnceLock::new();
static PRESET_ARG_SLICES: OnceLock<Vec<&'static [u8]>> = OnceLock::new();

/// A compiled executable is not configured through Node's environment variable or files, and its
/// arguments are the program's. `argv` has its name, the embedded flags and `BUN_OPTIONS`.
pub(crate) fn set_standalone_argv(argv: &'static [&'static bun_core::ZStr]) {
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
    argv.iter().map(|arg| arg.as_bytes()).collect()
}

fn process_exec_argv() -> Vec<&'static [u8]> {
    collect_exec_argv(&process_argv())
}

/// Reads `NODE_OPTIONS` and the files the command line names, unless `is_launcher_only`.
/// Returns the flags to parse before those of the command line, one argument each.
#[inline]
pub(crate) fn load(is_launcher_only: impl FnOnce() -> bool) -> &'static [&'static [u8]] {
    let argv = bun_core::argv().as_slice();
    let _ = ARGV.set(argv);
    if IGNORES_ENVIRONMENT.load(Ordering::Relaxed) {
        return &[];
    }
    let variable = env_var::NODE_OPTIONS.get();
    let has_file_flag = argv.iter().skip(1).any(|arg| {
        let arg = arg.as_bytes();
        arg.starts_with(b"--env-file") || config_file::is_flag(arg)
    });
    if (variable.is_none() && !has_file_flag) || is_launcher_only() {
        return &[];
    }
    load_preset(variable)
}

/// What the files of `--env-file` and `--env-file-if-exists` define, by Node's rules.
#[optimize(size)]
fn node_env_file_vars(exec_argv: &[&[u8]]) -> &'static [(Box<[u8]>, Box<[u8]>)] {
    NODE_ENV_FILE_VARS.get_or_init(|| {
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

static NODE_ENV_FILE_VARS: OnceLock<Vec<(Box<[u8]>, Box<[u8]>)>> = OnceLock::new();

#[optimize(size)]
pub(crate) fn apply_node_env_files(loader: &mut bun_dotenv::env_loader::Loader) {
    for (name, value) in NODE_ENV_FILE_VARS.get().into_iter().flatten() {
        loader.map.put_default(name, value);
    }
}

#[optimize(size)]
fn node_options_from_env_files(exec_argv: &[&[u8]]) -> Option<Vec<u8>> {
    if is_node() {
        return (node_env_file_vars(exec_argv).iter())
            .find_map(|(name, value)| (**name == *b"NODE_OPTIONS").then(|| value.to_vec()));
    }
    let mut found = None;
    let skips_optional = exec_argv.contains(&&b"--no-env-file"[..]);
    for setting in parse(exec_argv, Source::CommandLine).settings {
        // The loader of the environment opens the file again and decides what a failure means.
        #[cfg_attr(mordant, allow(error_taken_as_absent))]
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
        node_env_file_vars(&exec_argv);
    }
    let config = config_file::load(&exec_argv);

    let split = |text: &[u8]| {
        split_environment_variable(text).unwrap_or_else(|error| exit_with_error(error.as_bytes()))
    };
    let mut args = split(&config.node_options);
    let from_environment = variable.map(<[u8]>::to_vec);
    if let Some(text) = from_environment.or_else(|| node_options_from_env_files(&exec_argv)) {
        let more = split(&text);
        let mut more: Vec<&[u8]> = more.iter().map(Vec::as_slice).collect();
        // Next.js puts the `process.execArgv` of `bun --watch` here, for children that have to end.
        // A `--watch-path` without a value stays to be reported: `without_flags` would drop the flag after it.
        if is_bun_or_node_shim() && parse(&more, Source::Environment).error.is_none() {
            more = super::watch_mode::without_flags(&more, &["--watch"], &["--watch-path"]);
        }
        args.extend(more.into_iter().map(<[u8]>::to_vec));
    }

    let mut preset = Vec::new();
    for (args, source) in [
        (&args, Source::Environment),
        (&config.namespace_flags, Source::ConfigFile),
    ] {
        let args: Vec<&[u8]> = args.iter().map(Vec::as_slice).collect();
        let parsed = parse(&args, source);
        if let Some(error) = parsed.error {
            exit_with_error(&error);
        }
        preset.extend(parsed.settings);
    }

    let args = PRESET_ARGS.get_or_init(|| to_args(&preset));
    let _ = PRESET.set(preset);
    let args = PRESET_ARG_SLICES.get_or_init(|| args.iter().map(|arg| &**arg).collect());
    if args.iter().any(|arg| bun_core::is_bootstrap_flag(arg)) {
        bun_core::set_has_preset_bootstrap_flag();
    }
    args
}

static NODE_SYMLINK: OnceLock<Box<[u8]>> = OnceLock::new();

/// Looks for the symbolic link that the process was started through. On Windows the link is a hard
/// one, which the path of the executable names already.
#[cfg(not(windows))]
#[inline(never)]
#[optimize(size)]
pub(crate) fn find_node_symlink() {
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
        let _ = NODE_SYMLINK.set(link.as_bytes().into());
    }
}

pub(crate) fn is_node_symlink(path: &[u8]) -> bool {
    NODE_SYMLINK.get().is_some_and(|link| **link == *path)
}

/// `process.execPath`
pub(crate) fn exec_path() -> Option<&'static [u8]> {
    (NODE_SYMLINK.get().map(|link| &**link))
        .or_else(|| Some(bun_core::self_exe_path().ok()?.as_bytes()))
}

const RUN_MODE_FLAGS: &[&[u8]] = &[
    b"--check",
    b"--eval",
    b"--help",
    b"--interactive",
    b"--print",
    b"--version",
];

/// The first arg after the flags, unless a flag makes it something else than the file to run.
pub(crate) fn find_script_arg<'a>(args: &[&'a [u8]]) -> Option<&'a [u8]> {
    let first = *args.first()?;
    if !first.starts_with(b"-") {
        return Some(first);
    }
    let parsed = parse(args, Source::CommandLine);
    let is_argument = parsed.settings.iter().any(|setting| {
        RUN_MODE_FLAGS.contains(&setting.option.name.as_bytes())
            || matches!(
                setting.option.name,
                "--test" | "--bench" | "--run" | "--vfs-load"
            )
    });
    if is_argument || parsed.error.is_some() || args[..parsed.consumed].ends_with(&[b"--"]) {
        return None;
    }
    args.get(parsed.consumed).copied()
}

// Read while a program starts, where `embed_compressed!` must not be used.
#[cfg_attr(mordant, allow(compressible_embed))]
fn v8_flags() -> impl Iterator<Item = &'static [u8]> {
    strings::split(include_bytes!("v8_flags.txt"), b"\n").filter(|flag| !flag.is_empty())
}

/// `node --v8-options`. The `v8flags` package reads the names that follow "\nOptions:".
#[cold]
pub(crate) fn print_v8_options() {
    Output::print(format_args!(
        "Bun accepts these V8 options. Most have no effect on JavaScriptCore.\n\nOptions:\n"
    ));
    for flag in v8_flags() {
        Output::print(format_args!("  --{}\n", BStr::new(flag)));
    }
}

/// With one of these, Node never runs a program from stdin or starts the REPL.
#[cold]
pub(crate) fn reject_unsupported_modes() {
    for (name, builds_executable) in [
        ("--build-sea", true),
        ("--experimental-sea-config", true),
        ("--build-snapshot", false),
        ("--prof-process", false),
    ] {
        if is_on_command_line(name) {
            let config = "--build-snapshot-config";
            let is_implied = name == "--build-snapshot" && is_on_command_line(config);
            let name = if is_implied { config } else { name };
            Output::err_generic("Bun does not support {}", (name,));
            if builds_executable {
                bun_core::note!("use \"bun build --compile\" to build a single-file executable");
            }
            Global::exit(1);
        }
    }
}

/// Whether V8 takes the flag, which is then not a mistake.
fn is_v8_flag(arg: &[u8]) -> bool {
    let name = arg.strip_prefix(b"-").unwrap_or(arg);
    let name = without_value(name.strip_prefix(b"-").unwrap_or(name));
    let name = &normalize(&[b"--", name].concat())[2..];
    let positive = (name.strip_prefix(b"no-")).or_else(|| name.strip_prefix(b"no"));
    v8_flags().any(|flag| flag == name || Some(flag) == positive)
}

/// Earlier versions of Node have these, and the scripts that `--bun` runs are often written for one.
#[cold]
fn is_removed_feature_flag(arg: &[u8]) -> bool {
    let mut arg = normalize(arg);
    if matches!(
        &*arg,
        b"--experimental-default-type=commonjs" | b"--experimental-default-type=module"
    ) {
        return true;
    }
    if arg.starts_with(b"--no-") {
        arg.drain(2..5);
    }
    // Node ignores the value of its booleans. V8 refuses one.
    matches!(
        without_value(&arg),
        b"--experimental-async-context-frame"
            | b"--experimental-network-imports"
            | b"--experimental-transform-types"
            | b"--trace-atomics-wait"
    ) || matches!(
        &*arg,
        b"--experimental-wasm-bigint"
            | b"--experimental-wasm-imported-strings"
            | b"--experimental-wasm-jspi"
            | b"--experimental-wasm-simd"
            | b"--experimental-wasm-stack-switching"
            | b"--experimental-wasm-threads"
            | b"--harmony-import-assertions"
            | b"--harmony-top-level-await"
            | b"--huge-max-old-generation-size"
    )
}

pub(crate) struct NodeCommandLine {
    /// Those of [`load`] and those of the command line, for Bun's own parser.
    pub flags: &'static [&'static [u8]],
    /// The script and its arguments.
    pub rest: Vec<Box<[u8]>>,
}

/// Reads the command line the way `node` does.
#[inline(never)]
pub(crate) fn load_as_node() -> NodeCommandLine {
    removable_definition!(Tools, load_as_node);
    let preset = load(|| false);
    let args: Vec<&'static [u8]> = bun_core::argv().iter().skip(1).collect();
    let owned = |args: &[&[u8]]| args.iter().map(|&arg| arg.into()).collect();
    if preset.is_empty() && !args.first().is_some_and(|arg| arg.starts_with(b"-")) {
        return NodeCommandLine {
            flags: &[],
            rest: owned(&args),
        };
    }

    let parsed = parse(&args, Source::CommandLine);
    if let Some(error) = parsed.error {
        exit_with_error(&error);
    }
    check_command_line();
    let bun_options_args = &args[..bun_core::bun_options_argc().min(args.len())];
    let is_known = |arg: &[u8]| {
        let name = without_value(arg);
        is_v8_flag(arg)
            || find(&normalize(name)).is_some()
            || bun_options_args.contains(&arg)
            || is_removed_feature_flag(arg) && is_bun_or_node_shim()
    };
    let mut bad = (parsed.unhandled.iter())
        .filter(|arg| !is_known(arg))
        .peekable();
    if bad.peek().is_some() {
        bad.for_each(|arg| print_error(&[b"bad option: ", &**arg].concat()));
        Global::exit(9);
    }
    let mut bun_args = parsed.bun_args.iter();
    while let Some(arg) = bun_args.next() {
        if **arg == *b"--revision" && !is_on_command_line("--version") {
            super::print_revision_and_exit();
        }
        if bun_param_takes_next_arg(arg) == Some(true) {
            bun_args.next();
        }
    }

    let mut flags = preset.to_vec();
    let settings = to_args_excluding(&parsed.settings, RUN_MODE_FLAGS)
        .into_iter()
        .filter(|arg| !arg.starts_with(b"--env-file="));
    flags.extend(
        (parsed.bun_args.into_iter())
            .chain(settings)
            .map(|arg| super::cli_dupe(&arg)),
    );
    NodeCommandLine {
        flags: super::cli_arena().alloc_slice_copy(&flags),
        rest: owned(&args[parsed.consumed..]),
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

pub(crate) fn to_args(settings: &[Setting]) -> Vec<Box<[u8]>> {
    // The processes a watched program starts inherit its environment.
    to_args_excluding(settings, &[b"--watch"])
}

#[optimize(size)]
fn to_args_excluding(settings: &[Setting], excluded: &[&[u8]]) -> Vec<Box<[u8]>> {
    let mut args = Vec::with_capacity(settings.len());
    for setting in settings {
        let name = setting.option.name.as_bytes();
        let Some(bare_name) = name.strip_prefix(b"--") else {
            continue;
        };
        if setting.implied || excluded.contains(&name) {
            continue;
        }
        args.push(
            match &setting.value {
                Value::Bool(true) => name.to_vec(),
                Value::Bool(false) => [b"--no-", bare_name].concat(),
                Value::Text(text) => [name, b"=", text].concat(),
            }
            .into_boxed_slice(),
        );
    }
    args
}

/// [`to_args`] leaves the flag out.
pub(crate) fn preset_enables_watch() -> bool {
    !preset().is_empty() && process_flag("--watch") == Flag::On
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
pub(crate) fn has_node_only_watch_flag() -> bool {
    removable_body!(NodeOptions, ReturnDefault, {
        needs_node_watch_mode() || process().flag("--watch-preserve-output")
    })
}

/// A process that starts itself again knows no `--watch-path`, and would hand a config file that asks to watch to its children.
#[cold]
pub(crate) fn needs_node_watch_mode() -> bool {
    removable_body!(NodeOptions, ReturnDefault, {
        Options(preset()).flag("--watch") || process().list("--watch-path").next().is_some()
    })
}

/// Reports what Node refuses among the flags that Bun's own parser skipped.
#[cold]
#[inline(never)]
pub(crate) fn check_command_line() {
    call_removable!(NodeOptions, ReturnDefault, check_node_flags);
}

#[inline(never)]
#[optimize(size)]
fn check_node_flags() {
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
    let has_invalid_value = |name: &'static str, allowed: &[&[u8]]| {
        (options.text(name)).is_some_and(|value| !allowed.contains(&value))
    };
    if let Some(error) = check_process_timeout(options) {
        return Some(error);
    }
    if has_invalid_value("--use-largepages", &[b"off", b"on", b"silent"]) {
        return message(&[b"invalid value for --use-largepages"]);
    }
    if has_invalid_value("--disable-proto", &[b"delete", b"throw"]) {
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
    if has_invalid_value("--input-type", &input_types) {
        return message(&[
            b"--input-type must be \"module\",\"commonjs\", \"module-typescript\" or \"commonjs-typescript\"",
        ]);
    }
    if (options.text("--heapsnapshot-near-heap-limit")).is_some_and(|it| it.starts_with(b"-")) {
        return message(&[b"--heapsnapshot-near-heap-limit must not be negative"]);
    }
    if has_invalid_value("--trace-require-module", &[b"all", b"no-node-modules"]) {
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
    if is_node() && has_invalid_value("--unhandled-rejections", &modes) {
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
pub(crate) fn parse_duration_ms(text: &[u8]) -> Option<u64> {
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
    if parse_duration_ms(value).is_none() {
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
    let is_valid_isolation =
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
            bench && !is_valid_isolation("--bench-isolation"),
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
            test && !is_valid_isolation("--test-isolation"),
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

pub(crate) fn preset_args() -> &'static [&'static [u8]] {
    (PRESET_ARG_SLICES.get().map(Vec::as_slice)).unwrap_or_default()
}

/// What holds in a Worker whose `NODE_OPTIONS` or `execArgv` replace those of the process.
#[optimize(size)]
pub(crate) fn worker_settings(
    environment: Option<Vec<Setting>>,
    exec_argv: Option<Vec<Setting>>,
) -> Vec<Setting> {
    let (preset, command_line) = process_settings().split_at(preset().len());
    let mut settings = Vec::new();
    for (inherited, own) in [(preset, environment), (command_line, exec_argv)] {
        let is_kept = |it: &&Setting| {
            own.is_none()
                || it.option.flags & (table::PROCESS | table::PERMISSION) != 0
                || it.option.name.starts_with("--report-exclude-")
        };
        settings.extend(inherited.iter().filter(is_kept).cloned());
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
    for (index, &arg) in rest.iter().enumerate().take_while(|(_, it)| **it != b"--") {
        let name = &*normalize(without_value(arg));
        let negated = name.strip_prefix(b"--no-").map(|it| [b"--", it].concat());
        let positive = negated.as_deref().unwrap_or(name);
        if !is_node()
            && name.starts_with(b"--")
            && !matches!(positive, b"--watch" | b"--eval" | b"--print" | b"--preload")
            && (bun_param(name).is_some()
                || bun_param(positive).is_some()
                || name == b"--env-file-if-exists")
        {
            let len = 1 + usize::from(takes_next_arg(arg, rest.get(index + 1).copied()));
            let args = rest.get(index..index + len).unwrap_or_default();
            settings.extend(parse(args, Source::CommandLine).settings);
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
    is_enabled: &dyn Fn(&'static str) -> bool,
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
        let mut given = flags.iter().filter(|it| is_enabled(it.0));
        let from_command_line = given.clone().find(|it| is_on_command_line(it.0));
        (from_command_line.or_else(|| given.next())).map_or(0, |it| it.1)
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

pub(crate) fn process_flag(name: &'static str) -> Flag {
    removable_body!(NodeOptions, ReturnDefault, {
        if process().flag(name) {
            Flag::On
        } else {
            Flag::Off
        }
    })
}

pub(crate) fn process_flag_value(name: &'static str) -> Option<&'static [u8]> {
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
                            option.default_is_true() || option.default_value() == "1"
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
        self.text(option.name)
            .unwrap_or_else(|| option.default_value().as_bytes())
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
