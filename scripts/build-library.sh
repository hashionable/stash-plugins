#!/usr/bin/env bash
# Builds the plugin library from the last commit: OUT_DIR/index.yml, and OUT_DIR/ID.zip for every plugins/ID/ID.yml.
# Usage: scripts/build-library.sh OUT_DIR
set -euo pipefail
shopt -s nullglob dotglob

HEADER="# Made by scripts/build-library.sh. Stash reads this list of plugins."

fail() {
  printf 'build-library: %s\n' "$*" >&2
  exit 1
}

note() {
  printf 'Note: %s\n' "$*" >&2
}

[[ $# -eq 1 && -n $1 ]] || fail "give one folder to write to: build-library.sh OUT_DIR"
case $1 in
  /*) out=$1 ;;
  *) out=$PWD/$1 ;;
esac
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." > /dev/null && pwd)

git() {
  command git -C "$root" "$@"
}

# Stops unless everything in the output folder comes from an earlier build, whose index names its zips.
check_out() {
  local own=$'\n' entry name
  if [[ -f $out/index.yml && $(head -n 1 -- "$out/index.yml") == "$HEADER" ]]; then
    own+="index.yml"$'\n'$(sed -n "s/^  path: '\(.*\)'\$/\1/p" "$out/index.yml")$'\n'
  fi
  for entry in "$out"/*; do
    name=${entry##*/}
    [[ -f $entry && ! -L $entry && $name != *$'\n'* && $own == *$'\n'"$name"$'\n'* ]] ||
      fail "$out has something in it that this script did not make: $name. Nothing was written."
  done
}

# Puts what a yaml value means in $text. Knows only values on one line, and fails for anything it is not sure about.
read_scalar() {
  local comment='([[:space:]]+#.*)?$'
  local single="^'(([^']|'')*)'$comment" double='^"([^"\\]*)"'$comment plain='^[^]"'\''|>&*!%@`{}[,?-]'
  text=${1%"${1##*[![:space:]]}"}
  if [[ -z $text || $text == "#"* ]]; then
    text=""
  elif [[ $text =~ $single ]]; then
    text=${BASH_REMATCH[1]//"''"/"'"}
  elif [[ $text =~ $double ]]; then
    text=${BASH_REMATCH[1]}
  elif [[ $text =~ $plain || $text =~ ^-[^[:space:]] ]]; then
    text=${text%%[[:space:]]#*}
    text=${text%"${text##*[![:space:]]}"}
    [[ $text != *:[[:space:]]* && $text != *: ]]
  else
    return 1
  fi
}

# Puts the manifest's value for a key in $text.
read_key() {
  local key=$1 line
  # A value that goes on in the next line is passed on as ">", which read_scalar does not take.
  line=$(awk -v key="$key" '
    found { if (/^[ \t]+[^ \t#]/) value = ">"; exit }
    $0 ~ "^" key ":([ \t]|$)" { found = 1; value = substr($0, length(key) + 2); sub(/^[ \t]+/, "", value) }
    END { print value }' <<< "$manifest")
  read_scalar "$line" || fail "$manifest_path: write the $key on one line, in single quotes ('...')."
  [[ -n $text ]] || fail "$manifest_path has no $key."
}

# Stops if the manifest lists a script or style sheet that is not in the commit.
check_listed_files() {
  local lines line
  lines=$(awk '
    /^ui:[ \t]*[^ \t#]/ { print ">" }
    /^[^ \t#]/ { ui = /^ui:/; list = 0; next }
    ui && /^[ \t]+(javascript|css):/ { list = 1; if (!/:[ \t]*(#.*)?$/) print ">"; next }
    ui && list && /^[ \t]*-[ \t]/ { sub(/^[ \t]*-[ \t]+/, ""); print; next }
    ui && /^[ \t]*[^ \t#]/ { list = 0 }' <<< "$manifest")
  [[ -n $lines ]] || return 0
  while IFS= read -r line; do
    read_scalar "$line" || fail "$manifest_path: list the files under javascript and css one to a line, each after a dash."
    [[ $text =~ ^https?:// ]] && continue
    [[ $(git cat-file -t "HEAD:plugins/$id/$text" 2> /dev/null) == blob ]] ||
      fail "$manifest_path lists $text, but that file is not in the last commit."
  done <<< "$lines"
}

quote() {
  printf "'%s'" "${1//"'"/"''"}"
}

add_plugin() {
  local name version description date
  manifest_path=plugins/$id/$id.yml
  manifest=$(git show "HEAD:$manifest_path" | tr -d '\r')
  read_key name && name=$text
  read_key version && version=$text
  read_key description && description=$text
  check_listed_files

  # Stash offers an update when this date is later than the installed one.
  date=$(TZ=UTC git log -1 --format=%cd --date=format-local:'%Y-%m-%d %H:%M:%S' HEAD -- "plugins/$id")
  # With a fixed time for the files, the same files always make the same zip.
  TZ=UTC git archive --format=zip --mtime="$date +0000" --output="$work/$id.zip" "HEAD:plugins/$id"

  {
    printf -- "- id: %s\n" "$(quote "$id")"
    printf "  name: %s\n" "$(quote "$name")"
    printf "  version: %s\n" "$(quote "$version")"
    printf "  date: %s\n" "$(quote "$date")"
    printf "  path: %s\n" "$(quote "$id.zip")"
    printf "  sha256: %s\n" "$(quote "$(sha256sum < "$work/$id.zip" | cut -d ' ' -f 1)")"
    printf "  metadata:\n"
    printf "    description: %s\n" "$(quote "$description")"
  } >> "$work/index.yml"
}

check_out
[[ $(git rev-parse --is-shallow-repository) == false ]] ||
  fail "this copy of the repository lacks the full history, which has the date of each plugin. Run: git fetch --unshallow"

changes=$(git status --porcelain -- plugins)
[[ -z $changes ]] || note "these changes are not committed, so they are left out:"$'\n'"$changes"

work=$(mktemp -d)
trap 'rm -rf -- "${work:?}"' EXIT
printf '%s\n' "$HEADER" > "$work/index.yml"

count=0
git ls-tree -d -z --name-only HEAD plugins/ > "$work/folders"
while IFS= read -r -d '' folder; do
  id=${folder#plugins/}
  if ! git cat-file -e "HEAD:$folder/$id.yml" 2> /dev/null; then
    note "$folder is left out, because it has no $id.yml."
    continue
  fi
  [[ $id =~ ^[A-Za-z0-9_][A-Za-z0-9._-]*$ ]] || fail "$folder: use only letters, digits, dots, - and _ in the folder's name."
  add_plugin
  count=$((count + 1))
done < "$work/folders"
rm -- "$work/folders"
[[ $count -gt 0 ]] || fail "there are no plugins in the last commit."

# Everything went well, so now the earlier build may go.
mkdir -p -- "$out"
for file in "$out"/*; do rm -- "$file"; done
mv -- "$work"/*.zip "$work/index.yml" "$out/"
echo "Plugins built: $count, in $out"
