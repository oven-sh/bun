//! Repeats what number formats read of a currency, so that they do not have to expand its name.

use crate::reach::language_of;
use crate::resb::{Bundle, Res};
use bun_icu_format::package::{CURRENCIES_WITH_FORMATS, CURRENCY_SYMBOLS};

fn string(text: &str) -> Res<'static> {
    Res::String(text.encode_utf16().collect())
}

/// The symbol and the format keep their indexes.
fn without_names<'a>(bundle: &Bundle<'a>) -> Vec<(&'a str, Res<'a>)> {
    let currencies = match bundle.root.get("Currencies") {
        Some(Res::Table(currencies)) => &currencies[..],
        Some(_) => panic!("{} has no table of currencies", bundle.name),
        None => &[],
    };
    let without_name = |(code, currency): &(&'a str, Res<'a>)| match currency {
        Res::Array(parts) if let [symbol, _] = &parts[..] => (*code, symbol.clone()),
        Res::Array(parts) if let [symbol, _, format] = &parts[..] => {
            let is_known = (CURRENCIES_WITH_FORMATS.iter()).any(|it| it == code.as_bytes());
            assert!(is_known, "add {code} to CURRENCIES_WITH_FORMATS");
            let parts = vec![symbol.clone(), string(""), format.clone()];
            (*code, Res::Array(parts))
        }
        _ => panic!("{code} has another form in {}", bundle.name),
    };
    currencies.iter().map(without_name).collect()
}

pub(crate) fn add_symbols(bundles: &mut [Bundle]) {
    let is_root = |it: &Bundle| (it.tree, it.name) == ("curr", "root");
    let of_root = Res::Table(without_names(
        bundles.iter().find(|it| is_root(it)).expect("the root"),
    ));
    for bundle in bundles.iter_mut().filter(|it| it.tree == "curr") {
        let has_root_as_parent = match bundle.root.get("%%Parent") {
            Some(parent) => *parent == string("root"),
            None => language_of(bundle.name) == bundle.name,
        };
        let mut symbols = without_names(bundle);
        symbols.retain(|(code, symbol)| {
            let inherited = of_root.get(code).filter(|_| !is_root(bundle)).cloned();
            !has_root_as_parent || *symbol != inherited.unwrap_or_else(|| string(code))
        });
        if let (Res::Table(tables), false) = (&mut bundle.root, symbols.is_empty()) {
            let place = tables.partition_point(|it| it.0 < CURRENCY_SYMBOLS);
            tables.insert(place, (CURRENCY_SYMBOLS, Res::Table(symbols)));
        }
    }
}
