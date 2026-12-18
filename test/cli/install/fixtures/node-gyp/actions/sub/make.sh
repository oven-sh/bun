echo "// $BUILDTYPE" > "$1"; echo "#define MADE 1" >> "$1"; basename "$(pwd)" > "$2"
