//! <https://github.com/nodejs/node-gyp/blob/v13.1.0/lib/node-gyp.js>, which parses with
//! <https://github.com/npm/nopt/blob/v10.0.1/lib/nopt-lib.js>

use bun_core::strings;

use crate::value::{Dict, List, Value};

const BOOLEAN_OPTIONS: usize = 4;
/// The other options become variables of config.gypi.
const KNOWN_OPTIONS: [&[u8]; 20] = [
    b"help",
    b"debug",
    b"ensure",
    b"force-process-config",
    b"arch",
    b"cafile",
    b"directory",
    b"make",
    b"msvs-version",
    b"solution",
    b"proxy",
    b"noproxy",
    b"devdir",
    b"nodedir",
    b"loglevel",
    b"python",
    b"dist-url",
    b"tarball",
    b"jobs",
    b"thin",
];
const SHORTHANDS: [&[u8]; 8] = [
    b"release",
    b"C",
    b"debug",
    b"j",
    b"msvs_version",
    b"silly",
    b"verbose",
    b"silent",
];
const SHORTHAND_MEANINGS: [&[u8]; SHORTHANDS.len()] = [
    b"--no-debug",
    b"--directory",
    b"--debug",
    b"--jobs",
    b"--msvs-version",
    b"--loglevel=silly",
    b"--loglevel=verbose",
    b"--loglevel=silent",
];
const COMMAND_NAMES: [&[u8]; 9] = [
    b"build",
    b"clean",
    b"configure",
    b"rebuild",
    b"install",
    b"list",
    b"remove",
    b"ls",
    b"rm",
];

pub(crate) struct Options {
    pub(crate) values: Dict,
    /// The names from `npm_config_*`.
    of_package_manager: Vec<Vec<u8>>,
}

impl Options {
    /// `String(value)`, if JavaScript takes the value for true.
    pub(crate) fn text(&self, name: &[u8]) -> Option<Vec<u8>> {
        let to_string = |value: &Value| match value {
            Value::Bool(bool) => bool.to_string().into_bytes(),
            value => value.scalar().map(|it| it.to_vec()).unwrap_or_default(),
        };
        Some(match self.values.get(name).filter(Value::is_truthy)? {
            Value::List(list) => {
                (list.items().iter().map(to_string).collect::<Vec<_>>()).join(&b',')
            }
            value => to_string(&value),
        })
    }

    /// node-gyp writes these into config.gypi, including the credentials for the registry.
    pub(crate) fn is_private(&self, name: &[u8]) -> bool {
        let lowercase = name.to_ascii_lowercase();
        let is_address = |value: Vec<u8>| {
            strings::contains(&value, b"://") || strings::contains_char(&value, b'@')
        };
        self.of_package_manager.iter().any(|it| it == name)
            || ["auth", "key", "otp", "password", "secret", "token"]
                .iter()
                .any(|suffix| lowercase.ends_with(suffix.as_bytes()))
            || self.text(name).is_some_and(is_address)
    }

    pub(crate) fn is_verbose(&self) -> bool {
        matches!(
            self.text(b"loglevel").as_deref(),
            Some(b"verbose" | b"silly")
        )
    }

    pub(crate) fn is_known(name: &[u8]) -> bool {
        KNOWN_OPTIONS.contains(&name)
    }
}

pub(crate) struct Command {
    pub(crate) name: &'static [u8],
    pub(crate) args: Vec<Vec<u8>>,
}

fn unabbreviate(prefix: &[u8], names: &[&[u8]]) -> Option<usize> {
    names.iter().position(|name| *name == prefix).or_else(|| {
        let mut matches = (0..names.len()).filter(|&index| names[index].starts_with(prefix));
        matches.next().filter(|_| matches.next().is_none())
    })
}

fn resolve_shorthand(name: &[u8]) -> Option<&'static [u8]> {
    if Options::is_known(name) {
        return None;
    }
    let index = unabbreviate(name, &SHORTHANDS)?;
    (SHORTHANDS[index] == name || unabbreviate(name, &KNOWN_OPTIONS).is_none())
        .then_some(SHORTHAND_MEANINGS[index])
}

fn strip_prefix_in_any_case<'a>(text: &'a [u8], prefix: &[u8]) -> Option<&'a [u8]> {
    let (start, rest) = text.split_at_checked(prefix.len())?;
    start.eq_ignore_ascii_case(prefix).then_some(rest)
}

fn is_separator(arg: &[u8]) -> bool {
    arg.len() >= 2 && strings::index_of_not_char(arg, b'-').is_none()
}

fn parse_flags(mut args: Vec<Vec<u8>>) -> (Dict, Vec<Vec<u8>>) {
    let options = Dict::default();
    let mut positionals = Vec::new();
    args.reverse();
    while let Some(mut arg) = args.pop() {
        if is_separator(&arg) {
            positionals.extend(args.drain(..).rev());
            break;
        }
        if !matches!(arg[..], [b'-', _, ..]) {
            positionals.push(arg);
            continue;
        }

        let equals = strings::index_of_char_usize(&arg, b'=');
        if let Some(equals) = equals {
            args.push(arg[equals + 1..].to_vec());
            arg.truncate(equals);
        }
        let mut name = strings::trim_leading_char(&arg, b'-');
        if let Some(resolved) = resolve_shorthand(name) {
            args.push(resolved.to_vec());
            continue;
        }
        let mut negations = 0;
        while let Some(rest) = strip_prefix_in_any_case(name, b"no-") {
            name = rest;
            negations += 1;
        }
        let known = unabbreviate(name, &KNOWN_OPTIONS);
        let name = known.map_or(name, |index| KNOWN_OPTIONS[index]);

        let looks_like_option =
            |next: &[u8]| matches!(strings::index_of_not_char(next, b'-'), Some(1 | 2));
        let is_boolean = known.map_or_else(|| equals.is_none(), |index| index < BOOLEAN_OPTIONS);
        let value = if negations > 0 || is_boolean {
            let explicit = args.pop_if(|next| next == b"true" || next == b"false");
            Value::Bool(explicit.is_none_or(|it| it == b"true") == (negations % 2 == 0))
        } else if args.last().is_some_and(|next| is_separator(next)) {
            "true".into()
        } else if let Some(next) = args.pop_if(|next| known.is_none() || !looks_like_option(next)) {
            strings::trim_js_whitespace(&next).into()
        } else {
            "".into()
        };
        match options.get(name).filter(|_| known.is_none()) {
            Some(Value::List(list)) => list.push(value),
            Some(first) => options.set(name, Value::List(List::from_iter([first, value]))),
            None => options.set(name, value),
        }
    }
    (options, positionals)
}

pub(crate) fn parse_arguments(
    args: Vec<Vec<u8>>,
    env: &bun_dotenv::Map,
) -> (Options, Vec<Command>) {
    let (options, positionals) = parse_flags(args);

    // What precedes the first command belongs to none.
    let mut commands: Vec<Command> = Vec::new();
    for arg in positionals {
        if let Some(name) = COMMAND_NAMES.into_iter().find(|name| *name == arg) {
            let args = Vec::new();
            commands.push(Command { name, args });
        } else if let Some(command) = commands.last_mut() {
            command.args.push(arg);
        }
    }

    // The environment wins over the command line, except for `--loglevel`.
    let loglevel = options.get(b"loglevel").filter(Value::is_truthy);
    let set_from_environment = |prefix: &[u8]| {
        let mut names = Vec::new();
        for (key, value) in env.map.iter() {
            if let Some(name @ [_, ..]) = strip_prefix_in_any_case(key, prefix) {
                let mut name = name.to_ascii_lowercase();
                strings::replace_char_in_place(&mut name, b'_', b'-');
                options.set(&name, &value.value);
                names.push(name);
            }
        }
        names
    };
    let of_package_manager = set_from_environment(b"npm_config_");
    set_from_environment(b"npm_package_config_node_gyp_");
    if let Some(loglevel) = loglevel {
        options.set(b"loglevel", loglevel);
    }
    let options = Options {
        values: options,
        of_package_manager,
    };
    (options, commands)
}
