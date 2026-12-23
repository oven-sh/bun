//! `node --help`: https://github.com/nodejs/node/blob/v26.12.1/lib/internal/main/print_help.js

use bun_core::{Output, strings};
use bun_sort::SharedSort;

use super::table::{ALIASES, ENVIRONMENT_VARIABLES, OPTIONS};
use super::{Kind, NodeOption, find, process};

const CURRENTLY_SET: &str = " (currently set)";

#[optimize(size)]
fn styled(styles: &[(u8, u8)], text: &str) -> String {
    let styles = match Output::enable_ansi_colors_stdout() {
        true => styles,
        false => &[],
    };
    let open = styles.iter().map(|(on, _)| format!("\x1b[{on}m"));
    let close = styles.iter().rev().map(|(_, off)| format!("\x1b[{off}m"));
    open.chain([text.to_owned()]).chain(close).collect()
}

const BOLD: (u8, u8) = (1, 22);

#[optimize(size)]
fn value_placeholder(kind: Kind) -> Option<&'static str> {
    match kind {
        Kind::HostPort => Some("[host:]port"),
        Kind::Integer | Kind::UInteger | Kind::String | Kind::StringList => Some("..."),
        Kind::NoOp | Kind::V8Option | Kind::Boolean => None,
    }
}

#[optimize(size)]
fn display_name(option: &NodeOption) -> String {
    match option.default_is_true() {
        true => format!("--no-{}", &option.name[2..]),
        false => option.name.to_owned(),
    }
}

#[optimize(size)]
fn option_row(option: &NodeOption) -> (String, String) {
    let mut name = display_name(option);
    if let Some(argument) = value_placeholder(option.kind) {
        name = format!("{name}={argument}");
    }
    for (from, to) in ALIASES {
        if *to == [option.name] {
            name = format!("{from}, {name}");
        }
        let argument = find(to[0].as_bytes()).map_or(Some("..."), |it| value_placeholder(it.kind));
        match (from.strip_prefix(option.name), argument) {
            (Some("="), Some(argument)) => name = format!("{name}[={argument}]"),
            (Some(" <arg>"), Some(argument)) => name = format!("{name} [{argument}]"),
            _ => {}
        }
    }
    let is_set =
        option.kind == Kind::Boolean && process().flag(option.name) != option.default_is_true();
    let suffix = if is_set { CURRENTLY_SET } else { "" };
    (name, [option.help, suffix].concat())
}

#[optimize(size)]
fn print_rows(
    rows: &[(String, String)],
    color: u8,
    indent: usize,
    first_column: usize,
    second_column: usize,
) {
    let longest = rows.iter().map(|row| row.0.len()).max().unwrap_or(0);
    let first_column = match longest + 4 < first_column {
        true => longest + 2,
        false => first_column,
    };
    let new_line = format!("\n{:1$}", "", indent + first_column);
    for (name, help) in rows {
        let mut text = Vec::new();
        for line in strings::split(help.as_bytes(), b"\n") {
            let mut rest = line;
            while rest.len() > second_column
                && let Some(space) = strings::last_index_of_char(&rest[..=second_column], b' ')
                    .or_else(|| strings::index_of_char_usize(rest, b' '))
            {
                text.push(&rest[..space]);
                rest = &rest[space + 1..];
            }
            text.push(rest);
        }
        let text = text.join(new_line.as_bytes());
        let dimmed = styled(&[(2, 22)], CURRENTLY_SET);
        let text = strings::replace_owned(&text, CURRENTLY_SET.as_bytes(), dimmed.as_bytes());
        let padding = match first_column.checked_sub(name.len()) {
            Some(width @ 1..) => &new_line[1..=width],
            _ => &new_line,
        };
        Output::print(format_args!(
            "{:indent$}{}{padding}{}\n",
            "",
            styled(&[BOLD, (color, 39)], name),
            bstr::BStr::new(&text)
        ));
    }
}

#[cold]
#[optimize(size)]
pub(crate) fn print_help() {
    let columns = bun_core::output::File::from(bun_core::Fd::stdout()).winsize();
    let width = (columns.map_or(0, |it| usize::from(it.col)) * 3 / 4).max(70);
    let (first_column, second_column) = (width * 40 / 100, width * 57 / 100);

    let mut options: Vec<_> = OPTIONS.iter().filter(|it| !it.help.is_empty()).collect();
    options.shared_sort_by_cached_key(|option| display_name(option));
    let row = |(name, help): &(&str, &str)| (name.to_string(), help.to_string());
    let dashes = [
        (
            "-",
            "script read from stdin (default if no file name is provided, interactive mode if a tty)",
        ),
        ("--", "indicate the end of node options"),
    ];
    let options = dashes
        .iter()
        .map(row)
        .chain(options.into_iter().map(option_row));
    let variables = ENVIRONMENT_VARIABLES.iter().map(row);

    let usage = "Usage: node [options] [ script.js ] [arguments]
       node inspect [options] [ script.js | host:port ] [arguments]";
    let heading = |text| styled(&[BOLD], text);
    Output::print(format_args!(
        "{}\n\n{}\n",
        heading(usage),
        heading("Options:")
    ));
    let options: Vec<_> = options.collect();
    print_rows(&options, 32, 2, first_column, second_column);
    Output::print(format_args!("\n{}\n", heading("Environment variables:")));
    let variables: Vec<_> = variables.collect();
    print_rows(&variables, 35, 0, first_column, second_column);
    Output::print(format_args!(
        "\nDocumentation can be found at {}\n",
        styled(&[(34, 39), (4, 24)], "https://nodejs.org/")
    ));
}
