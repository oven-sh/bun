#!/bin/bash
# build.sh out.o lib.rs [flags] : glob. With --build <build directory of Bun>, what JavaScript calls too.
D=$(dirname "$(realpath "$0")"); out=$1; rust=$2; shift 2; more=()
case " $* " in *" --build "*) more=("$D"/glob/{engine,class}.dough);; esac
exec bun "$D/compiler/doughc.ts" --each --seal --rust "$rust" --out "$out" "$@" "$D/serve/core.dough" "$D"/glob/{base,places,steps,read,run,loop,match,once,object,text,pattern,files,walk}.dough "${more[@]}"
