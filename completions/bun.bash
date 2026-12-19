#/usr/bin/env bash

_file_arguments() {
    local extensions="${1}"
    # the filter patterns use extglob, which is off unless bash-completion turned it on
    local reset=$(shopt -p globstar extglob)
    shopt -s globstar extglob

    # matching files, plus directories so the user can descend into them;
    # read one candidate per line so names with spaces stay whole
    local files dirs entry
    local -A seen=()
    readarray -t files < <(compgen -f -X "${extensions}" -- "${cur_word}")
    readarray -t dirs < <(compgen -d -- "${cur_word}")
    COMPREPLY=()
    for entry in "${files[@]}" "${dirs[@]}"; do
        [[ -n "${seen[${entry}]}" ]] && continue
        seen[${entry}]=1
        COMPREPLY+=( "${entry}" )
    done
    compopt -o filenames 2>/dev/null;

    eval "${reset}"
}

_long_short_completion() {
    local wordlist="${1}";
    local short_options="${2}"

    [[ -z "${cur_word}" || "${cur_word}" =~ ^- ]] && {
        COMPREPLY=( $(compgen -W "${wordlist}" -- "${cur_word}"));
        return;
    }
    [[ "${cur_word}" =~ ^-[A-Za_z]+ ]] && {
        COMPREPLY=( $(compgen -W "${short_options}" -- "${cur_word}"));
        return;
    }
}

# loads the scripts block in package.json
_read_scripts_in_package_json() {
    local package_json;
    local return_package_json
    local line=0;
    local working_dir="${PWD}";

    for ((; line < ${#COMP_WORDS[@]}; line+=1)); do
        [[ "${COMP_WORDS[${line}]}" == "--cwd" ]] && working_dir="${COMP_WORDS[$((line + 1))]}";
    done

    [[ -f "${working_dir}/package.json" ]] && package_json=$(<"${working_dir}/package.json");

    [[ "${package_json}" =~ "\"scripts\""[[:space:]]*":"[[:space:]]*\{(.*)\} ]] && {
        local package_json_compreply;
        local matched="${BASH_REMATCH[@]:1}";
        local scripts="${matched%%\}*}";
        scripts="${scripts//[\"\']/}";
        readarray -td, scripts <<<"${scripts}";
        for completion in "${scripts[@]}"; do
            [[ "${completion}" =~ ^[[:space:]]*([[:alnum:]@/:._-]+)[[:space:]]*: ]] && package_json_compreply+=( "${BASH_REMATCH[1]}" );
        done
        COMPREPLY+=( $(compgen -W "${package_json_compreply[*]}" -- "${cur_word}") );
    }

    # when a script is passed as an option, do not show other scripts as part of the completion anymore
    local re_prev_script="(^| )${prev}($| )";
    [[ "${COMPREPLY[*]}" =~ ${re_prev_script} && -n "${COMP_WORDS[2]}" ]] && {
        local filtered_reply=();
        local reply_word script_name keep;
        for reply_word in "${COMPREPLY[@]}"; do
            keep=1;
            for script_name in "${package_json_compreply[@]}"; do
                [[ "${reply_word}" == "${script_name}" ]] && { keep=""; break; };
            done
            [[ -n "${keep}" ]] && filtered_reply+=( "${reply_word}" );
        done
        COMPREPLY=( "${filtered_reply[@]}" );
        replaced_script="${prev}";
    }
}


_subcommand_comp_reply() {
    local cur_word="${1}"
    local sub_commands="${2}"
    local regexp_subcommand="^[dbcriauh]";
    [[ "${prev}" =~ ${regexp_subcommand} ]] && {
        COMPREPLY+=( $(compgen -W "${sub_commands}" -- "${cur_word}") );
    }
}


_bun_completions() {
    declare -A GLOBAL_OPTIONS;
    declare -A PACKAGE_OPTIONS;
    declare -A PM_OPTIONS;

    local SUBCOMMANDS="dev bun create run install add remove upgrade completions discord help init pm x test repl update audit dedupe prune outdated publish link unlink build compile check lint fmt";

    GLOBAL_OPTIONS[LONG_OPTIONS]="--use --cwd --bunfile --server-bunfile --config --disable-react-fast-refresh --disable-hmr --env-file --extension-order --jsx-factory --jsx-fragment --extension-order --jsx-factory --jsx-fragment --jsx-import-source --jsx-production --jsx-runtime --main-fields --no-summary --version --aot-program-file --platform --public-dir --tsconfig-override --define --external --help --inject --loader --origin --port --check --runExternalCode";
    GLOBAL_OPTIONS[SHORT_OPTIONS]="-c -v -d -e -h -i -l -u -p";

    PACKAGE_OPTIONS[ADD_OPTIONS_LONG]="--development --optional --peer --save-prod --catalog --filter";
    PACKAGE_OPTIONS[ADD_OPTIONS_SHORT]="-d -F";
    PACKAGE_OPTIONS[REMOVE_OPTIONS_LONG]="--filter";
    PACKAGE_OPTIONS[REMOVE_OPTIONS_SHORT]="-F";
    PACKAGE_OPTIONS[UPDATE_OPTIONS_LONG]="--latest --interactive --recursive --filter --dev --development --prod --no-optional --exact";
    PACKAGE_OPTIONS[UPDATE_OPTIONS_SHORT]="-L -i -r -F -d -D -P -E";

    PACKAGE_OPTIONS[SHARED_OPTIONS_LONG]="--config --yarn --production --frozen-lockfile --no-save --dry-run --force --cache-dir --no-cache --silent --verbose --global --cwd --backend --help";
    PACKAGE_OPTIONS[SHARED_OPTIONS_SHORT]="-c -y -p -f -g";

    PACKAGE_OPTIONS[DEDUPE_OPTIONS_LONG]="--check";
    PACKAGE_OPTIONS[PRUNE_OPTIONS_LONG]="--production --prod --omit --filter --dry-run --check --os --cpu --libc --linker --silent --cwd --help";
    PACKAGE_OPTIONS[PRUNE_OPTIONS_SHORT]="-p -P -F -h";
    PACKAGE_OPTIONS[AUDIT_OPTIONS_LONG]="--json --audit-level --ignore --prod --production --omit --dry-run --latest --cwd --help";
    PACKAGE_OPTIONS[AUDIT_OPTIONS_SHORT]="-L";

    PM_OPTIONS[LONG_OPTIONS]="--config --yarn --production --frozen-lockfile --no-save --dry-run --force --cache-dir --no-cache --silent --verbose --no-progress --no-summary --no-verify --ignore-scripts --global --cwd --backend --json --help"
    PM_OPTIONS[SHORT_OPTIONS]="-c -y -p -f -g"

    local cur_word="${COMP_WORDS[${COMP_CWORD}]}";
    local prev="${COMP_WORDS[$(( COMP_CWORD - 1 ))]}";

    case "${prev}" in
        help|--help|-h|-v|--version) return;;
        -c|--config)      _file_arguments "!*.toml" && return;;
        --bunfile)        _file_arguments "!*.bun" && return;;
        --server-bunfile) _file_arguments "!*.server.bun" && return;;
        --aot-program-file) COMPREPLY=( $(compgen -f -- "${cur_word}") ); return;;
        --backend)
            case "${COMP_WORDS[1]}" in
                a|add|remove|rm|install|i|dedupe|update|up)
                    COMPREPLY=( $(compgen -W "clonefile copyfile hardlink clonefile_each_dir symlink" -- "${cur_word}") );
                    ;;
            esac
            return ;;
        --omit)
            COMPREPLY=( $(compgen -W "dev optional peer" -- "${cur_word}") );
            return;;
        -F|--filter)
            case "${COMP_WORDS[1]}" in
                a|add|remove|rm|i|install|prune|update|up) return;;
            esac
            ;;
        --linker)
            COMPREPLY=( $(compgen -W "isolated hoisted" -- "${cur_word}") );
            return;;
        --libc)
            COMPREPLY=( $(compgen -W "glibc musl" -- "${cur_word}") );
            return;;
        --cwd|--public-dir)
            COMPREPLY=( $(compgen -d -- "${cur_word}" ));
            return;;
        --jsx-runtime)
            COMPREPLY=( $(compgen -W "automatic classic" -- "${cur_word}") );
            return;;
        --target)
            COMPREPLY=( $(compgen -W "browser node bun" -- "${cur_word}") );
            return;;
        -l|--loader)
            [[ "${cur_word}" =~ (:) ]] && {
                local cut_colon_forward="${cur_word%%:*}"
                COMPREPLY=( $(compgen -W "${cut_colon_forward}:jsx ${cut_colon_forward}:js ${cut_colon_forward}:json ${cut_colon_forward}:tsx ${cut_colon_forward}:ts ${cut_colon_forward}:css" -- "${cut_colon_forward}:${cur_word##*:}") );
            }
            return;;
    esac

    # the first word is not a subcommand yet while it is being completed
    local subcommand="${COMP_WORDS[1]}";
    (( COMP_CWORD > 1 )) || subcommand="";

    case "${subcommand}" in
        help|completions|--help|-h|-v|--version) return;;
        add|a)
            _long_short_completion \
                "${PACKAGE_OPTIONS[ADD_OPTIONS_LONG]} ${PACKAGE_OPTIONS[ADD_OPTIONS_SHORT]} ${PACKAGE_OPTIONS[SHARED_OPTIONS_LONG]} ${PACKAGE_OPTIONS[SHARED_OPTIONS_SHORT]}" \
                "${PACKAGE_OPTIONS[ADD_OPTIONS_SHORT]} ${PACKAGE_OPTIONS[SHARED_OPTIONS_SHORT]}"
            return;;
        remove|rm|i|install)
            _long_short_completion \
                "${PACKAGE_OPTIONS[REMOVE_OPTIONS_LONG]} ${PACKAGE_OPTIONS[REMOVE_OPTIONS_SHORT]} ${PACKAGE_OPTIONS[SHARED_OPTIONS_LONG]} ${PACKAGE_OPTIONS[SHARED_OPTIONS_SHORT]}" \
                "${PACKAGE_OPTIONS[REMOVE_OPTIONS_SHORT]} ${PACKAGE_OPTIONS[SHARED_OPTIONS_SHORT]}";
            return;;
        update|up)
            _long_short_completion \
                "${PACKAGE_OPTIONS[UPDATE_OPTIONS_LONG]} ${PACKAGE_OPTIONS[UPDATE_OPTIONS_SHORT]} ${PACKAGE_OPTIONS[SHARED_OPTIONS_LONG]} ${PACKAGE_OPTIONS[SHARED_OPTIONS_SHORT]}" \
                "${PACKAGE_OPTIONS[UPDATE_OPTIONS_SHORT]} ${PACKAGE_OPTIONS[SHARED_OPTIONS_SHORT]}";
            return;;
        link|unlink)
            _long_short_completion \
                "${PACKAGE_OPTIONS[SHARED_OPTIONS_LONG]} ${PACKAGE_OPTIONS[SHARED_OPTIONS_SHORT]}" \
                "${PACKAGE_OPTIONS[SHARED_OPTIONS_SHORT]}";
            return;;
        dedupe)
            _long_short_completion \
                "${PACKAGE_OPTIONS[DEDUPE_OPTIONS_LONG]} ${PACKAGE_OPTIONS[SHARED_OPTIONS_LONG]} ${PACKAGE_OPTIONS[SHARED_OPTIONS_SHORT]}" \
                "${PACKAGE_OPTIONS[SHARED_OPTIONS_SHORT]}";
            return;;
        prune)
            _long_short_completion \
                "${PACKAGE_OPTIONS[PRUNE_OPTIONS_LONG]} ${PACKAGE_OPTIONS[PRUNE_OPTIONS_SHORT]}" \
                "${PACKAGE_OPTIONS[PRUNE_OPTIONS_SHORT]}";
            return;;
        audit)
            COMPREPLY=( $(compgen -W "fix ${PACKAGE_OPTIONS[AUDIT_OPTIONS_LONG]} ${PACKAGE_OPTIONS[AUDIT_OPTIONS_SHORT]}" -- "${cur_word}") );
            return;;
        publish)
            COMPREPLY=( $(compgen -f -W "--recursive --filter --access --tag --otp --auth-type --gzip-level --tolerate-republish --dry-run --ignore-scripts --registry --config --silent --verbose --cwd --help -r -F -c -h" -- "${cur_word}") );
            return;;
        x)
            COMPREPLY=( $(compgen -W "--bun --package --no-install --cwd --env-file --minimum-release-age --trust --verbose --silent --help -p -h" -- "${cur_word}") );
            return;;
        build)
            COMPREPLY=( $(compgen -f -W "--production --development --compile --compile-exec-argv --bytecode-order --compile-jit-policy --compile-autoload-dotenv --no-compile-autoload-dotenv --compile-autoload-bunfig --no-compile-autoload-bunfig --compile-autoload-tsconfig --no-compile-autoload-tsconfig --compile-autoload-package-json --no-compile-autoload-package-json --compile-executable-path --asset --aot --explain --aot-huge-heap --no-compile-function-source --no-compile-runtime --compile-in-place --trim --trim-locales --obfuscate --compile-inspector --aot-allow-code-from-disk --aot-harden --disallow-code-generation-from-strings --aot-order --aot-record-order --bytecode --bytecode-depth --no-optimize-bytecode --watch --no-clear-screen --target --outdir --outfile --metafile --metafile-md --sourcemap --input-sourcemaps --tsconfig-raw --banner --footer --abs-paths --line-limit --legal-comments --allow-overwrite --format --root --splitting --no-split-require --no-module-preload --min-chunk-size --public-path --external --allow-unresolved --reject-unresolved --packages --entry-naming --chunk-naming --asset-naming --react-fast-refresh --react-compiler --no-bundle --check --runExternalCode --dts --library --tree-shaking --drop-labels --emit-dce-annotations --deprecated-namespace-object-setters --minify --minify-syntax --minify-whitespace --minify-identifiers --minify-restructure --keep-names --css-chunking --css-target --conditions --app --env --windows-hide-console --windows-icon --windows-title --windows-publisher --windows-version --windows-description --windows-copyright --main-fields --preserve-symlinks --preserve-symlinks-main --extension-order --tsconfig-override --define --drop --feature --loader --no-macros --jsx-factory --jsx-fragment --jsx-import-source --jsx-runtime --jsx-side-effects --ignore-dce-annotations --env-file --no-env-file --cwd --config --use-system-ca --use-openssl-ca --use-bundled-ca --help -e -d -l -c -h" -- "${cur_word}") );
            return;;
        compile)
            COMPREPLY=( $(compgen -f -W "--outfile --target --define --env --asset --external --development --minify --sourcemap --tsconfig-override --compile-exec-argv --disallow-code-generation-from-strings --explain --aot-huge-heap --aot-allow-code-from-disk --aot-harden --aot-order --aot-record-order --obfuscate --compile-inspector --compile-in-place --no-compile-function-source --no-compile-runtime --no-aot --trim --trim-locales --outdir --no-script --cwd --help -h" -- "${cur_word}") );
            return;;
        check)
            COMPREPLY=( $(compgen -f -W "--project --pretty --build --no-pretty --all --threads --incremental --force --no-follow-imports --timing --cwd --no-script --runExternalCode --aot --explain --define --development --help -p -b -i -f -h" -- "${cur_word}") );
            return;;
        lint)
            COMPREPLY=( $(compgen -f -W "--config --no-config-lookup --rule --rules --explain --init --global --no-inline-config --report-unused-disable-directives --print-config --doctor --allow-unsupported --staged --changed --ignore-pattern --ignore-path --no-ignore --ext --stdin --stdin-filename --list-files --no-error-on-unmatched-pattern --cwd --format --all --output-file --quiet --verbose --max-warnings --color --no-color --timing --fix --fix-dry-run --fix-type --fix-suggestions --fix-dangerously --type-aware --no-type-aware --tsconfig --type-check --infer-globals --no-infer-globals --threads --no-script --version --help --help-all --flavor --project --parser-options --parser --plugin --native-plugin-rules --no-native-plugin-rules --report-unused-disable-directives-severity --report-unused-inline-configs --no-warn-ignored --suppress-all --suppress-rule --suppressions-location --prune-suppressions --pass-on-unpruned-suppressions --pass-on-no-patterns --exit-on-fatal-error --concurrency --env-info --no-eslintrc --env --rulesdir --resolve-plugins-relative-to --allow --warn --deny --deny-warnings --silent --disable-nested-config --import-plugin --react-plugin --jsdoc-plugin --jest-plugin --vitest-plugin --jsx-a11y-plugin --nextjs-plugin --react-perf-plugin --promise-plugin --node-plugin --vue-plugin --disable-unicorn-plugin --disable-oxc-plugin --disable-typescript-plugin -c -f -o -v -h -p -A -W -D" -- "${cur_word}") );
            return;;
        fmt)
            COMPREPLY=( $(compgen -f -W "--config --no-config --no-editorconfig --init --doctor --print-width --tab-width --use-tabs --no-semi --single-quote --jsx-single-quote --quote-props --trailing-comma --no-bracket-spacing --bracket-same-line --arrow-parens --object-wrap --single-attribute-per-line --html-whitespace-sensitivity --vue-indent-script-and-style --prose-wrap --embedded-language-formatting --end-of-line --no-insert-final-newline --sort-imports --sort-tailwindcss --sort-package-json --jsdoc --svelte --no-svelte --staged --changed --stdin-filepath --ignore-path --ignore-pattern --with-node-modules --no-error-on-unmatched-pattern --ignore-unknown --allow-unsupported --list-files --cwd --check --list-different --log-level --format --color --no-color --timing --threads --debug-check --no-script --version --help --all --help-all --write --config-precedence --find-config-path --parser --plugin --require-pragma --check-ignore-pragma --insert-pragma --range-start --range-end --cursor-offset --experimental-ternaries --experimental-operator-position --jsx-bracket-same-line --flavor --disable-nested-config -u -c -l -f -v -h -w" -- "${cur_word}") );
            return;;
        create|c)
            COMPREPLY=( $(compgen -W "--force --no-install --help --no-git --verbose --no-package-json --open next react" -- "${cur_word}") );
            return;;
        upgrade)
            COMPREPLY=( $(compgen -W "--version --cwd --help -v -h") );
            return;;
        repl)
            COMPREPLY=( $(compgen -W "--help -h --eval -e --print -p --preload -r --smol --config -c --cwd --env-file --no-env-file" -- "${cur_word}") );
            return;;
        run)
            _file_arguments "!(*.@(js|ts|jsx|tsx|mjs|cjs)?($|))";
            COMPREPLY+=( $(compgen -W "--version --cwd --help --silent -v -h" -- "${cur_word}" ) );
            _read_scripts_in_package_json;
            return;;
        pm)
            _long_short_completion \
                "${PM_OPTIONS[LONG_OPTIONS]} ${PM_OPTIONS[SHORT_OPTIONS]}";
            COMPREPLY+=( $(compgen -W "bin ls licenses cache hash hash-print hash-string" -- "${cur_word}") );
            return;;
        *)
            local replaced_script;
            _long_short_completion \
                "${GLOBAL_OPTIONS[*]}" \
                "${GLOBAL_OPTIONS[SHORT_OPTIONS]}"

            _read_scripts_in_package_json;
            _subcommand_comp_reply "${cur_word}" "${SUBCOMMANDS}";

            # determine if completion should be continued
            # when the current word is an empty string
            # the previous word is not part of the allowed completion
            # the previous word is not an argument to the last two option
            [[ -z "${cur_word}" ]] && {
                local prev_in_reply="";
                local reply_word;
                for reply_word in "${COMPREPLY[@]}"; do
                    [[ "${reply_word}" == "${prev}" ]] && { prev_in_reply=1; break; };
                done
                [[ -z "${prev_in_reply}" ]] && {
                    local re_prev_prev="(^| )${COMP_WORDS[(( COMP_CWORD - 2 ))]}($| )";
                    local global_option_with_extra_args="--bunfile --server-bunfile --config --port --cwd --public-dir --jsx-runtime --platform --loader";
                    [[
                        ( -n "${replaced_script}" && "${replaced_script}" == "${prev}" ) || \
                            ( "${global_option_with_extra_args}" =~ ${re_prev_prev} )
                    ]] && return;
                    unset COMPREPLY;
                }
            }
            return;;
    esac

}

complete -F _bun_completions bun
