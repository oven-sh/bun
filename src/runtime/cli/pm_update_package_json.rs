//! `--analyze` runs the bundler, which `bun_install` cannot depend on, so that branch lives here.

use crate::Error;
use bun_core::Global;
use bun_install::package_manager_real::command_line_arguments::CommandLineArguments;
use bun_install::package_manager_real::{Subcommand, update_package_json_and_install_and_cli};

use crate::build_command::{BuildCommand, DependenciesScanner};
use crate::cli::install_command::InstallCommand;
use crate::command::{Context, ContextData};

pub(crate) fn update_package_json_and_install_catch_error(
    ctx: Context,
    subcommand: Subcommand,
) -> Result<(), Error> {
    update_package_json_and_install(ctx, subcommand)
        .or_else(|e| InstallCommand::handle_error(ctx.log, e))
}

fn update_package_json_and_install(ctx: Context, subcommand: Subcommand) -> Result<(), Error> {
    let mut cli = CommandLineArguments::parse(subcommand)?;
    crate::cli::dev_engines::check_unless_global(&cli);

    if cli.analyze {
        return analyze_dependencies_and_install(ctx, &mut cli, b"add", &mut |ctx, cli| {
            update_package_json_and_install_and_cli(ctx, subcommand, cli).map_err(Into::into)
        });
    }

    update_package_json_and_install_and_cli(ctx, subcommand, &cli).map_err(Into::into)
}

/// For `--analyze`. Bundles the source files, then installs what they import as if it had been
/// typed on the command line.
pub(crate) fn analyze_dependencies_and_install(
    ctx: &mut ContextData,
    cli: &mut CommandLineArguments,
    verb: &'static [u8],
    install: &mut dyn FnMut(&mut ContextData, &CommandLineArguments) -> Result<(), Error>,
) -> Result<(), Error> {
    let entry_points: Box<[Box<[u8]>]> = cli.positionals[1..]
        .iter()
        .map(|s| Box::<[u8]>::from(*s))
        .collect();

    let fetcher = DependenciesScanner {
        analyze: &mut |ctx, result| {
            // TODO: add separate argument that makes it so positionals[1..] is not done and instead the positionals are passed
            let names = result.dependencies.keys().iter();
            let names = names.map(|name| crate::cli::cli_dupe(name));
            cli.positionals = core::iter::once(verb)
                .chain(names)
                .collect::<Vec<_>>()
                .leak();

            install(ctx, cli).map_err(bun_bundler::Error::from)?;

            Global::exit(0);
        },
        entry_points,
    };
    BuildCommand::exec(ctx, Some(fetcher))
}
