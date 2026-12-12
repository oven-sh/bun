//! Works on the facts that a run of `cargo mordant` left in `target/mordant/world`, without
//! compiling the workspace again. Run it in the root of that workspace.
//!
//!     cargo run --release -p mordant_world --example world -- <facts directory> judge [lint]..
//!     cargo run --release -p mordant_world --example world -- <facts directory> show <end of a path>

use mordant_world::{Config, Lint, World, header, judge};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [dir, command, rest @ ..] = &args[..] else {
        return eprintln!("usage: world <facts directory> judge [lint].. | show <end of a path>");
    };
    let files = std::fs::read_dir(dir).expect("the directory of the facts");
    let units = (files.flatten().map(|it| it.path()))
        .filter(|path| path.extension().is_some_and(|it| it == "facts"))
        .map(|path| std::fs::read(path).expect("a unit's facts"))
        .inspect(|it| assert!(header(it).is_some(), "facts of another format"));
    let worlds = World::load(units.collect(), |_| false);
    if command == "show" {
        for world in worlds {
            let is_named = |path: &str| rest.iter().any(|it| path.ends_with(it));
            for func in world.funcs().filter(|it| is_named(world.path(it.def))) {
                let (path, file) = (world.path(func.def), world.str(func.span.file));
                println!("{} {path} in {file}", world.target);
                for &(caller, edge) in world.calls().callers(func.def) {
                    println!("  from {} ({edge:?})", world.path(caller));
                }
                if let Some(body) = world.body(func.def) {
                    println!("{}", world.show_body(&body));
                }
            }
        }
        return;
    }
    let is_on = |lint: &Lint| rest.is_empty() || lint.is_in(rest);
    let text = std::env::var("MORDANT_TOML")
        .or_else(|_| std::fs::read_to_string("mordant.toml"))
        .unwrap_or_default();
    let mut table: toml::Table = toml::from_str(&text).expect("mordant.toml");
    let mut table: toml::Table =
        (table.remove("mordant").and_then(|it| it.try_into().ok())).unwrap_or_default();
    table.retain(|key, _| Config::has_key(key));
    let config: Config = table.try_into().expect("the keys of the workspace lints");
    for judged in judge(worlds, &config, &is_on) {
        let finding = judged.finding;
        let line = |at: &mordant_world::Location| {
            let text = std::fs::read(&at.file).unwrap_or_default();
            let before = &text[..text.len().min(at.lo as usize)];
            let line = before.iter().filter(|&&it| it == b'\n').count() + 1;
            format!("{}:{line}", at.file)
        };
        println!("{} {} {}", line(&finding.at), finding.lint, finding.message);
        for (at, note) in &finding.notes {
            println!("    {} {note}", line(at));
        }
    }
}
