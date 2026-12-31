#!/usr/bin/env bash
# adapters/install.sh — atomic promoter into ~/.rcstack/dist/ + harness symlinker.
#
#   bash adapters/install.sh [--from-local | --from-release --release-commit <sha>] [--dry-run] [--home <dir>] [--rcstack-home <dir>]
#
# Promotes this checkout (or a verified unpacked release archive) into <rcstack-home>/dist,
# seeds <rcstack-home>/profiles/rcstack-main.yaml on a fresh install (preserving existing
# machine-local consolidated or legacy profiles without shadowing them), initializes the
# <rcstack-home>/runtime shadow git repository, and symlinks the 5 top-level skills from
# <rcstack-home>/dist/skills/<skill> into each harness directory under <home>. Harness links
# never point into this checkout.
#
# Idempotent. Refuses to overwrite any non-symlink destination, and checks for that before it
# changes anything. --dry-run prints the plan and mutates nothing.
set -euo pipefail
unset CDPATH # with it, cd can enter another directory than the one named, and prints it into $(cd ...)
# A git hook or `git rebase --exec` exports these. Every git call below names its directory with -C or as an
# argument, and that alone selects the repository. Unset before the first git call and any child process.
unset GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES \
  GIT_NAMESPACE GIT_CEILING_DIRECTORIES GIT_PREFIX

RCSTACK_VERSION="0.4.0"
SKILLS="rc-router rc-setup rc-init rc-doctor rc-retro"
HARNESSES=".agents .claude .codex .gemini .cursor"
STAGED_DIRS="rules profiles contracts scripts skills"
MAIN_PROFILE="rcstack-main.yaml"
LEGACY_PROFILES="rcstack-engineering.yaml rcstack-study.yaml rcstack-research.yaml"

usage() {
  cat <<'USAGE'
Usage: bash adapters/install.sh [--from-local | --from-release --release-commit <sha>] [--sync-shipped-profiles] [--dry-run] [--home <dir>] [--rcstack-home <dir>]

  --from-local              promote this checkout (default)
  --from-release            promote a verified unpacked release source (requires --release-commit)
  --release-commit <sha>    40-character lowercase hex commit SHA for --from-release metadata
  --sync-shipped-profiles   overwrite machine-local profiles matching shipped filenames (preserve custom profiles)
  --dry-run                 print the plan; create, change, and delete nothing
  --home <dir>              home directory holding the harness skill directories (default: $HOME)
  --rcstack-home <dir>      installed runtime home (default: <home>/.rcstack)
  -h, --help                show this help
USAGE
}

say() { printf '%s\n' "$*"; }
die() {
  printf 'install: error: %s\n' "$*" >&2
  exit 1
}

# Print a name or link target found on disk on one line of plain ASCII: whoever made it chose its text, and a
# newline or a terminal escape in it could pass for a line of this installer. Ordinary ones print unchanged.
escaped() { LC_ALL=C printf '%q' "$1"; }

# An empty value or a following option is never a path (the rule of rcstack.sh, DEC-098).
need_value() {
  case "$2" in
    "" | -h | --*) die "$1 needs a value" ;;
  esac
}

# ---------------------------------------------------------------------------- arguments
DRY_RUN=0
FROM_LOCAL=0
FROM_RELEASE=0
SYNC_SHIPPED_PROFILES=0
RELEASE_COMMIT=""
HOME_DIR="${HOME:-}"
RC_HOME=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --from-local) FROM_LOCAL=1 ;;
    --from-release) FROM_RELEASE=1 ;;
    --sync-shipped-profiles) SYNC_SHIPPED_PROFILES=1 ;;
    --release-commit)
      [ "$#" -ge 2 ] || die "--release-commit needs a 40-character commit SHA"
      RELEASE_COMMIT="$2"
      shift
      ;;
    --release-commit=*) RELEASE_COMMIT="${1#*=}" ;;
    --dry-run) DRY_RUN=1 ;;
    --home)
      need_value "$1" "${2-}"
      HOME_DIR="$2"
      shift
      ;;
    --home=*)
      need_value --home "${1#*=}"
      HOME_DIR="${1#*=}"
      ;;
    --rcstack-home)
      need_value "$1" "${2-}"
      RC_HOME="$2"
      shift
      ;;
    --rcstack-home=*)
      need_value --rcstack-home "${1#*=}"
      RC_HOME="${1#*=}"
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      usage >&2
      die "unknown argument: $1"
      ;;
  esac
  shift
done

if [ "$FROM_LOCAL" -eq 1 ] && [ "$FROM_RELEASE" -eq 1 ]; then
  die "--from-local and --from-release cannot be combined"
fi
if [ "$FROM_RELEASE" -eq 1 ]; then
  [ -n "$RELEASE_COMMIT" ] || die "--from-release requires --release-commit <40-hex-sha>"
  [[ "$RELEASE_COMMIT" =~ ^[0-9a-f]{40}$ ]] || die "--release-commit must be a 40-character lowercase hex SHA"
elif [ -n "$RELEASE_COMMIT" ]; then
  die "--release-commit requires --from-release"
fi

# Expand $1 to an absolute path. Every later step works line by line, so a newline is refused in the whole
# expanded path: a relative one also contains the current directory. Call it alone in an assignment: nested
# in another command substitution, its failure would be lost.
absolute() {
  local p="$1"
  case "$p" in /*) ;; *) p="$PWD/$p" ;; esac
  case "$p" in *$'\n'*) die "paths must not contain a newline (a relative path includes the current directory)" ;; esac
  printf '%s\n' "$p"
}

# Lexically resolve "." and ".." in an absolute path, so a path cannot name one place and mean another.
normalize() {
  local out="" seg
  local -a parts
  IFS=/ read -r -a parts <<<"$1"
  for seg in ${parts[@]+"${parts[@]}"}; do
    case "$seg" in
      '' | .) ;;
      ..) out="${out%/*}" ;;
      *) out="$out/$seg" ;;
    esac
  done
  printf '%s\n' "${out:-/}"
}

# True when something is there, including a dangling symbolic link.
present() { [ -e "$1" ] || [ -L "$1" ]; }

# Resolve symlinks in the part of a path that already exists (the rest may not exist yet). Fails when
# an existing directory on the way cannot be entered, so callers must not read "no answer" as "safe".
physical() {
  local p="$1" rest="" base
  while [ ! -d "$p" ]; do
    rest="/$(basename "$p")$rest"
    p="$(dirname "$p")"
  done
  base="$(cd -P "$p" 2>/dev/null && pwd -P)" || return 1
  printf '%s%s\n' "${base%/}" "$rest"
}

# True when the physical path $1 is $2 or lies below it. Directory identity counts as well as spelling:
# a case-insensitive filesystem or a bind mount gives one directory two names.
within() {
  local p="$1"
  while [ "$p" != "$2" ] && ! [ "$p" -ef "$2" ]; do
    [ "$p" != "/" ] || return 1
    p="${p%/*}"
    p="${p:-/}"
  done
}

[ -n "$HOME_DIR" ] || die "no home directory: set \$HOME or pass --home <dir>"
HOME_DIR="$(absolute "$HOME_DIR")"
RC_HOME="$(absolute "${RC_HOME:-$HOME_DIR/.rcstack}")"
HOME_DIR="$(normalize "$HOME_DIR")"
[ "$HOME_DIR" != "/" ] || die "refusing to use / as the home directory"
[ -d "$HOME_DIR" ] || die "home directory does not exist: $HOME_DIR"

RC_HOME="$(normalize "$RC_HOME")"
[ "$RC_HOME" != "/" ] || die "refusing to use / as the rcstack home"

SRC="$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
DIST="$RC_HOME/dist"
# The source path as printed. One of printable ASCII, spaces included, reads as it is. In the C locale
# [:print:] means just that, in every bash; the subshell keeps the caller's locale for everything else.
SRC_SHOWN="$SRC"
if ! (LC_ALL=C; case "$SRC" in *[![:print:]]*) exit 1 ;; esac); then SRC_SHOWN="$(escaped "$SRC")"; fi

# The source checkout stays clean: nothing is ever installed inside it.
for target in "$RC_HOME" "$HOME_DIR"; do
  real="$(physical "$target")" || die "cannot resolve $target: a directory on the way cannot be entered"
  if within "$real" "$SRC"; then die "$target is inside the source checkout ($SRC_SHOWN); choose a location outside it"; fi
done

# Every directory the install creates or writes links and files into, parents before children.
DEST_DIRS=("$HOME_DIR" "$RC_HOME" "$RC_HOME/profiles" "$RC_HOME/runtime" "$RC_HOME/runtime/state")
for harness in $HARNESSES; do DEST_DIRS+=("$HOME_DIR/$harness" "$HOME_DIR/$harness/skills"); done
DEST_DIRS+=("$HOME_DIR/.local" "$HOME_DIR/.local/bin")

# ---------------------------------------------------------------------------- preflight (read-only)
for tool in git node cp mv rm ln mkdir chmod mktemp find date readlink; do
  command -v "$tool" >/dev/null 2>&1 || die "required command not found: $tool"
done
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' ||
  die "Node.js >= 20 is required (found $(node --version))"

for dir in $STAGED_DIRS; do
  [ -d "$SRC/$dir" ] || die "source checkout is missing $dir/"
done
[ -f "$SRC/profiles/schema.json" ] || die "source checkout is missing profiles/schema.json"
[ -f "$SRC/profiles/$MAIN_PROFILE" ] || die "source checkout is missing profiles/$MAIN_PROFILE"
[ -f "$SRC/adapters/rcstack.sh" ] && [ ! -L "$SRC/adapters/rcstack.sh" ] || die "source checkout is missing adapters/rcstack.sh"
for skill in $SKILLS; do
  [ -f "$SRC/skills/$skill/SKILL.md" ] || die "source checkout is missing skills/$skill/SKILL.md"
done
for entry in "$SRC"/skills/*; do
  case " $SKILLS " in
    *" ${entry##*/} "*) ;;
    *) die "unexpected entry in skills/: $(escaped "${entry##*/}") (exactly 5 skills are installed)" ;;
  esac
done

# A symlink in the source could smuggle files from outside the checkout into dist.
# shellcheck disable=SC2086
links="$(cd "$SRC" && find $STAGED_DIRS -type l -print 2>/dev/null)" ||
  die "cannot list every directory of the source checkout; make it readable"
if [ -n "$links" ]; then
  shown=""
  while IFS= read -r entry; do shown="$shown $(escaped "$entry")"; done <<<"$links"
  die "source contains symbolic links, refusing to stage them:$shown"
fi

# Only a checkout that passes its own validator is promoted.
if ! verify_out="$(node "$SRC/scripts/verify.mjs" --root "$SRC" --include-ignored --quiet 2>&1)"; then
  # The report can quote names from the source. It keeps its lines, indented so that none can pass for a
  # line of this installer, but no other control character.
  printf '%s' "$verify_out" |
    node -e 'console.error(require("node:fs").readFileSync(0, "utf8").replace(/[^\n\P{C}]/gu, "?").replace(/^/gm, "  "))' || true
  die "the source checkout does not pass scripts/verify.mjs; nothing was changed"
fi

# Every destination is checked before anything is changed. `present` also sees dangling symbolic
# links, which `[ -e ]` reports as absent and which would otherwise fail halfway through an install.
collisions=0
collide() {
  say "COLLISION: $1" >&2
  collisions=$((collisions + 1))
}
# The swap deletes the previous dist, so it may only replace an empty directory or a tree this
# installer made. The marker is inside the tree, not install-meta.json: that file is written after the
# swap, and a run that crashed between the two must stay repairable by running again.
# $1 reports a problem: collide in preflight, die right before the swap.
check_dist() {
  local entries marker="$DIST/skills/rc-router/SKILL.md"
  if [ -L "$DIST" ]; then
    "$1" "$DIST is a symbolic link; refusing to replace it"
  elif [ ! -d "$DIST" ]; then
    if present "$DIST"; then "$1" "$DIST exists and is not a directory"; fi
  elif [ -L "$DIST/skills" ] || [ -L "$DIST/skills/rc-router" ] || [ -L "$marker" ] || [ ! -f "$marker" ]; then
    # No part of the marker path may be a link: this installer never puts one in dist.
    if ! entries="$(find "$DIST/." ! -name . -prune -print 2>/dev/null)"; then
      "$1" "$DIST cannot be listed, so it cannot be told from someone else's directory; fix its permissions or choose another --rcstack-home"
      return 0
    fi
    [ -z "$entries" ] || "$1" "$DIST exists but is not an rcstack distribution (it has no skills/rc-router/SKILL.md); move it aside or choose another --rcstack-home"
  fi
}

# The source stays clean and the swap deletes everything below the previous dist, so no directory the
# install writes to may lead into either one, not even through an alias. $1 reports a problem, as in
# check_dist; the rest are destination directories, never the source: that is always checked against dist.
# Below a directory already reported, children are not reported again.
check_dirs() {
  local report="$1" dir real dist reported="none"
  shift
  dist="$(physical "$DIST")" || {
    "$report" "cannot resolve $DIST: a directory on the way cannot be entered"
    return 0
  }
  if within "$SRC" "$dist"; then
    "$report" "$SRC_SHOWN is inside $DIST, which the install replaces; move it out or choose another --rcstack-home"
  fi
  for dir in "$@"; do
    case "$dir" in "$reported"/*) continue ;; esac
    if ! real="$(physical "$dir")"; then
      "$report" "cannot resolve $dir: a directory on the way cannot be entered"
    elif within "$real" "$dist"; then
      "$report" "$dir is inside $DIST, which the install replaces; move it out or choose another --rcstack-home"
    elif within "$real" "$SRC"; then
      "$report" "$dir leads into the source checkout ($SRC_SHOWN); point it at a directory outside the source"
    else
      continue
    fi
    reported="$dir"
  done
}
# Create a destination directory, checked again at the last moment: an alias may have changed since preflight.
make_dir() {
  check_dirs die "$1"
  mkdir -p "$1"
}
# The same for a directory of the runtime, which holds task state and telemetry: a new one is closed to group
# and others whatever the umask or a default ACL says, and one that is already there keeps its mode (DEC-253).
make_private_dir() {
  check_dirs die "$1"
  [ -d "$1" ] || (umask 077 && mkdir -p -m 700 "$1")
}
# The real run takes the lock with an exclusive mkdir; the preview must report one that would stop it.
if present "$RC_HOME/.install.lock"; then
  collide "$RC_HOME/.install.lock exists: another install is running, or one crashed; remove it if none is in progress"
fi
# Set LINK_TARGET to the exact target of symbolic link $1. $(readlink) alone would drop trailing newlines.
link_target() {
  LINK_TARGET="$(readlink "$1" && printf x)" || return 1
  LINK_TARGET="${LINK_TARGET%$'\n'x}"
}
# True when following the absolute path $1 passes through one of the places in the newline-separated list
# $2. Links are followed one hop at a time, so a place reached and left again on the way counts too. A
# link loop ends the walk: the directory checks report it, because nothing usable is there.
passes_through() {
  local rest="$1" at="" seg hops=0
  while [ -n "$rest" ]; do
    seg="${rest%%/*}"
    case "$rest" in */*) rest="${rest#*/}" ;; *) rest="" ;; esac
    case "$seg" in
      '' | .) continue ;;
      ..) at="${at%/*}" && continue ;;
    esac
    case "$2" in *$'\n'"$at/$seg"$'\n'*) return 0 ;; esac
    if [ -L "$at/$seg" ]; then
      hops=$((hops + 1))
      [ "$hops" -le 40 ] && link_target "$at/$seg" || return 1
      case "$LINK_TARGET" in /*) at="" ;; esac
      rest="$LINK_TARGET/$rest"
    else
      at="$at/$seg"
    fi
  done
  return 1
}
# The plan must fit together: no directory the install needs may sit at, or be reached through, a place
# where a planned link goes, and every ancestor of the rcstack home that exists must be a directory.
# $1 reports a problem, as in check_dist.
check_graph() {
  local harness skill parent dir reported="none" links=$'\n'
  for harness in $HARNESSES; do
    parent="$(physical "$HOME_DIR/$harness/skills")" || continue # already reported by check_dirs
    for skill in $SKILLS; do links="$links$parent/$skill"$'\n'; done
  done
  if parent="$(physical "$HOME_DIR/.local/bin")"; then links="$links$parent/rcstack"$'\n'; fi
  dir="$(dirname "$RC_HOME")"
  while [ "$dir" != "/" ]; do
    if present "$dir" && [ ! -d "$dir" ]; then "$1" "$dir exists and is not a directory, so $RC_HOME cannot be created"; fi
    dir="$(dirname "$dir")"
  done
  for dir in "${DEST_DIRS[@]}"; do
    case "$dir" in "$reported"/*) continue ;; esac
    if passes_through "$dir" "$links"; then
      "$1" "$dir must be a directory, but the install also places a link there or on the way to it; move it or choose another --rcstack-home"
      reported="$dir"
    fi
  done
}
# True when a CLI link target belongs to the installed dist, so the link may be repointed. The text must
# name a path below dist without ".", ".." or empty components. No part of it may be a link, not even one
# that leads nowhere, because this installer never puts a link in dist. It may name something that is gone.
# A relative target or one with a newline is refused: this installer never writes either.
owned_cli_target() {
  local parent dist part="$1"
  [ "$1" != "$DIST/bin/rcstack" ] || return 0
  case "$1/" in
    *$'\n'* | */../* | */./* | *//*) return 1 ;;
    "$DIST"/*) ;;
    *) return 1 ;;
  esac
  while [ "$part" != "$DIST" ]; do
    [ ! -L "$part" ] || return 1
    part="${part%/*}"
  done
  parent="$(physical "$(dirname "$1")")" || return 1
  dist="$(physical "$DIST")" || return 1
  within "$parent" "$dist"
}
# A shipped or legacy profile name must hold a regular file. Routing ignores links and cannot read a
# directory, so neither may be promised as preserved or keep the consolidated profile from being seeded.
# A profile about to be synchronized must also be comparable: an error is not a difference.
# $1 reports a problem, as in check_dist.
check_profiles() {
  local name dest compared
  for name in $MAIN_PROFILE $LEGACY_PROFILES; do
    dest="$RC_HOME/profiles/$name"
    if present "$dest" && { [ -L "$dest" ] || [ ! -f "$dest" ]; }; then
      "$1" "$dest exists and is not a regular file"
    elif [ "$SYNC_SHIPPED_PROFILES" -eq 1 ] && [ -f "$dest" ] && [ -f "$SRC/profiles/$name" ]; then
      compared=0
      cmp -s "$SRC/profiles/$name" "$dest" || compared=$?
      [ "$compared" -le 1 ] || "$1" "cannot compare $dest with the shipped profile (cmp failed); make it readable or move it aside"
    fi
  done
}
cli_dest="$HOME_DIR/.local/bin/rcstack"
meta="$RC_HOME/install-meta.json"
shadow_git="$RC_HOME/runtime/.git"
# Every check of a destination, in one place: preflight reports all problems, and the same checks run again
# right before the swap, where the first problem stops the install while nothing has been replaced.
# $1 reports a problem, as in check_dist.
check_destinations() {
  local dir harness parent skill dest
  check_dist "$1"
  check_dirs "$1" "${DEST_DIRS[@]}"
  for dir in "$RC_HOME" "$RC_HOME/profiles" "$RC_HOME/runtime" "$RC_HOME/runtime/state"; do
    if present "$dir" && [ ! -d "$dir" ]; then "$1" "$dir exists and is not a directory"; fi
  done
  if present "$meta" && { [ -L "$meta" ] || [ ! -f "$meta" ]; }; then "$1" "$meta exists and is not a regular file"; fi
  # `git init` follows a symbolic link, so the shadow repository's .git must be a real directory.
  if present "$shadow_git" && { [ -L "$shadow_git" ] || [ ! -d "$shadow_git" ]; }; then "$1" "$shadow_git exists and is not a directory"; fi
  for harness in $HARNESSES; do
    for parent in "$HOME_DIR/$harness" "$HOME_DIR/$harness/skills"; do
      if present "$parent" && [ ! -d "$parent" ]; then "$1" "$parent exists and is not a directory"; fi
    done
    for skill in $SKILLS; do
      dest="$HOME_DIR/$harness/skills/$skill"
      if [ -e "$dest" ] && [ ! -L "$dest" ]; then "$1" "$dest exists and is not a symbolic link"; fi
    done
  done
  check_graph "$1"
  for parent in "$HOME_DIR/.local" "$HOME_DIR/.local/bin"; do
    if present "$parent" && [ ! -d "$parent" ]; then "$1" "$parent exists and is not a directory"; fi
  done
  if [ -L "$cli_dest" ]; then
    link_target "$cli_dest" || die "cannot read the link $cli_dest"
    owned_cli_target "$LINK_TARGET" ||
      "$1" "$cli_dest is a symbolic link to an unrelated target ($(escaped "$LINK_TARGET")); refusing to repoint it"
  elif [ -e "$cli_dest" ]; then
    "$1" "$cli_dest exists and is not a symbolic link"
  fi
  check_profiles "$1"
}
check_destinations collide
[ "$collisions" -eq 0 ] ||
  die "refusing to overwrite $collisions conflicting destination(s); move them aside and re-run. Nothing was changed"

# True when $1 or a directory above it has a .git, usable or not.
below_git() {
  local p="$1"
  while ! present "$p/.git"; do
    [ -n "$p" ] || return 1
    p="${p%/*}"
  done
}
if [ "$FROM_RELEASE" -eq 1 ]; then
  meta_source="release"
  commit_sha="$RELEASE_COMMIT"
  dirty="false"
else
  meta_source="local"
  commit_sha="$(git -C "$SRC" rev-parse --verify --quiet HEAD 2>/dev/null || true)"
  [ -n "$commit_sha" ] || commit_sha="unknown"
  dirty="false"
  # --no-optional-locks: reading the status must not refresh (write) the source checkout's index.
  if changes="$(git -C "$SRC" --no-optional-locks status --porcelain --untracked-files=normal 2>/dev/null)"; then
    if [ -n "$changes" ]; then dirty="true"; fi
  elif [ "$commit_sha" != "unknown" ] || below_git "$SRC"; then
    dirty="unknown" # git failed on a checkout: never record that as clean
    printf 'install: warning: git status failed in %s; whether it has uncommitted changes is unknown\n' "$SRC_SHOWN" >&2
  fi
fi

# ---------------------------------------------------------------------------- plan
if [ "$DRY_RUN" -eq 1 ]; then
  DO="[dry-run] would"
  MODE="DRY RUN: nothing will be created, changed, or deleted"
else
  DO="->"
  MODE="install"
fi

say "rcstack-beta $RCSTACK_VERSION installer"
if [ "$meta_source" = "release" ]; then
  say "  source:        release ($SRC_SHOWN, commit $commit_sha)"
else
  say "  source:        $SRC_SHOWN (commit $commit_sha, uncommitted changes: $dirty)"
fi
say "  rcstack home:  $RC_HOME"
say "  harness home:  $HOME_DIR"
say "  mode:          $MODE"
say ""

# ---------------------------------------------------------------------------- mutation helpers
STAGE=""
PREV=""
LOCK=""
BACKUP_TMP=""
cleanup() {
  if [ -n "$BACKUP_TMP" ]; then rm -f "$BACKUP_TMP"; fi
  if [ -n "$STAGE" ] && [ -d "$STAGE" ]; then
    chmod -R u+w "$STAGE" 2>/dev/null || true
    rm -rf "$STAGE"
  fi
  if [ -n "$PREV" ] && [ -d "$PREV" ]; then
    if [ ! -e "$DIST" ]; then
      mv "$PREV" "$DIST" || true # the swap failed halfway: put the previous dist back
    else
      chmod -R u+w "$PREV" 2>/dev/null || true
      rm -rf "$PREV"
    fi
  fi
  if [ -n "$LOCK" ] && [ -d "$LOCK" ]; then rmdir "$LOCK" 2>/dev/null || true; fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# ---------------------------------------------------------------------------- 1. stage
say "$DO stage rules/, profiles/ (as defaults/profiles/), contracts/, scripts/, skills/, adapters/rcstack.sh (as bin/rcstack) in $RC_HOME/.staging.*"
if [ "$DRY_RUN" -eq 0 ]; then
  make_dir "$RC_HOME"
  mkdir "$RC_HOME/.install.lock" 2>/dev/null ||
    die "another install is running, or one crashed: remove $RC_HOME/.install.lock if none is in progress"
  LOCK="$RC_HOME/.install.lock"

  STAGE="$(mktemp -d "$RC_HOME/.staging.XXXXXX")"
  mkdir "$STAGE/defaults" "$STAGE/bin"
  cp -RPp "$SRC/rules" "$STAGE/rules"
  cp -RPp "$SRC/profiles" "$STAGE/defaults/profiles"
  cp -RPp "$SRC/contracts" "$STAGE/contracts"
  cp -RPp "$SRC/scripts" "$STAGE/scripts"
  cp -RPp "$SRC/skills" "$STAGE/skills"
  cp -p "$SRC/adapters/rcstack.sh" "$STAGE/bin/rcstack"
  chmod 555 "$STAGE/bin/rcstack"

  for skill in $SKILLS; do
    [ -f "$STAGE/skills/$skill/SKILL.md" ] || die "staging is incomplete: skills/$skill/SKILL.md"
  done
  [ -f "$STAGE/defaults/profiles/schema.json" ] || die "staging is incomplete: defaults/profiles/schema.json"
  [ -f "$STAGE/defaults/profiles/$MAIN_PROFILE" ] || die "staging is incomplete: defaults/profiles/$MAIN_PROFILE"
  [ -f "$STAGE/bin/rcstack" ] || die "staging is incomplete: bin/rcstack"
  [ -z "$(find "$STAGE" -type l -print)" ] || die "staging contains a symbolic link"

  # dist is read-only: nothing edits installed skills through a harness symlink.
  chmod 755 "$STAGE"
  chmod -R a-w "$STAGE"
fi

# ---------------------------------------------------------------------------- 2. swap
say "$DO atomically swap staging into $DIST"
if [ "$DRY_RUN" -eq 0 ]; then
  check_destinations die
  if [ ! -e "$DIST" ]; then
    mv "$STAGE" "$DIST"
    STAGE=""
  elif [ -z "${RCSTACK_INSTALL_NO_EXCHANGE:-}" ] && mv --exchange --no-target-directory "$STAGE" "$DIST" 2>/dev/null; then
    : # one atomic exchange; $STAGE now holds the previous dist and cleanup removes it
  else
    # Portable path: two atomic renames on one filesystem, rolled back by cleanup on failure.
    # The previous dist is parked under a name mktemp just proved unused. It stays in the same
    # parent: a read-only directory can be renamed in place but not moved to another directory.
    parked="$(mktemp -d "$RC_HOME/.dist-prev.XXXXXX")"
    rmdir "$parked"
    mv "$DIST" "$parked"
    PREV="$parked"
    mv "$STAGE" "$DIST"
    STAGE=""
  fi
fi

# ---------------------------------------------------------------------------- 3. install-meta.json
say "$DO write $RC_HOME/install-meta.json (version $RCSTACK_VERSION, source $meta_source)"
if [ "$DRY_RUN" -eq 0 ]; then
  meta_tmp="$RC_HOME/.install-meta.json.$$"
  meta_dirty="" # left out when unknown
  if [ "$dirty" != "unknown" ]; then meta_dirty="  \"dirty\": $dirty,"$'\n'; fi
  printf '{\n  "version": "%s",\n  "commit_sha": "%s",\n  "source": "%s",\n%s  "installed_at": "%s"\n}\n' \
    "$RCSTACK_VERSION" "$commit_sha" "$meta_source" "$meta_dirty" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$meta_tmp"
  mv "$meta_tmp" "$RC_HOME/install-meta.json"
fi

# ---------------------------------------------------------------------------- 4. profiles
if [ "$DRY_RUN" -eq 0 ]; then
  make_dir "$RC_HOME/profiles"
  check_profiles die
fi
# An unused backup path for profile $1. Within one second, `rollback --latest` takes the name that sorts
# last, so a taken name is extended by a digit: that sorts after it and fits the -<digits> suffix.
free_backup() {
  local base entry last=""
  base="$(date -u +%Y%m%dT%H%M%SZ)" || return 1
  base="$RC_HOME/profiles/.$1.bak-$base"
  for entry in "$base" "$base"-*; do
    case "${entry#"$base"}" in -*[!0123456789]*) continue ;; esac
    if present "$entry"; then last="$entry"; fi
  done
  case "$last" in
    '') printf '%s\n' "$base" ;;
    "$base") printf '%s-1\n' "$base" ;;
    *) printf '%s1\n' "$last" ;;
  esac
}
# Give the complete copy $BACKUP_TMP of profile $1 an unused backup name, and set BACKUP to it. The hard link
# creates the name in one step and only if nothing has it, so no partial backup ever exists and nothing is
# replaced. Not ln: given a directory, it would create the link inside.
publish_backup() {
  local try status
  for try in 1 2 3 4 5 6 7 8 9 10; do
    BACKUP="$(free_backup "$1")" || return 1
    status=0
    node -e 'try { require("node:fs").linkSync(process.argv[1], process.argv[2]); } catch (err) { process.exit(err.code === "EEXIST" ? 3 : 1); }' \
      "$BACKUP_TMP" "$BACKUP" || status=$?
    [ "$status" -eq 3 ] || return "$status"
  done
  return 1
}
main_dest="$RC_HOME/profiles/$MAIN_PROFILE"
has_legacy=0
for legacy in $LEGACY_PROFILES; do
  legacy_dest="$RC_HOME/profiles/$legacy"
  if present "$legacy_dest"; then
    has_legacy=1
    if [ "$SYNC_SHIPPED_PROFILES" -eq 0 ]; then
      say "$DO keep $legacy_dest (machine-local profiles are never overwritten)"
    fi
  fi
done
if [ "$SYNC_SHIPPED_PROFILES" -eq 1 ]; then
  shipped_src_dir="$SRC/profiles"
  if [ "$DRY_RUN" -eq 0 ]; then shipped_src_dir="$DIST/defaults/profiles"; fi
  for shipped in "$shipped_src_dir"/*.yaml; do
    [ -f "$shipped" ] || continue
    shipped_name="$(basename "$shipped")"
    shipped_dest="$RC_HOME/profiles/$shipped_name"
    if present "$shipped_dest"; then
      compared=0
      cmp -s "$shipped" "$shipped_dest" || compared=$?
      [ "$compared" -le 1 ] || die "cannot compare $shipped_dest with the shipped profile (cmp failed); it was not changed"
      if [ "$compared" -eq 0 ]; then
        say "$DO keep $shipped_dest (already matches release shipped profile)"
      else
        overwrite="overwrite $shipped_dest (synced with release shipped profile; backup:"
        if [ "$DRY_RUN" -eq 1 ]; then
          BACKUP="$(free_backup "$shipped_name")"
          say "$DO $overwrite $BACKUP)"
        else
          [ ! -d "$shipped_dest" ] && [ ! -L "$shipped_dest" ] ||
            die "refusing to overwrite non-regular file $shipped_dest (it appeared during the install)"
          BACKUP_TMP="$(mktemp "$RC_HOME/profiles/.sync.XXXXXX")"
          cp -p "$shipped_dest" "$BACKUP_TMP"
          publish_backup "$shipped_name" || die "cannot create a backup of $shipped_dest; it was not changed. Run the install again"
          rm -f "$BACKUP_TMP"
          BACKUP_TMP=""
          [ ! -L "$BACKUP" ] && cmp -s "$BACKUP" "$shipped_dest" ||
            die "cannot confirm a backup of $shipped_dest: it or $BACKUP changed during the install; it was not changed. Run the install again"
          say "$DO $overwrite $BACKUP)"
          profile_tmp="$(mktemp "$RC_HOME/profiles/.sync.XXXXXX")"
          cp "$shipped" "$profile_tmp"
          chmod u+w "$profile_tmp"
          mv "$profile_tmp" "$shipped_dest"
        fi
      fi
    elif [ "$shipped_name" = "$MAIN_PROFILE" ] && [ "$has_legacy" -eq 1 ]; then
      say "$DO skip seeding $shipped_dest (existing legacy profile(s) preserved)"
    else
      say "$DO seed $shipped_dest"
      if [ "$DRY_RUN" -eq 0 ]; then
        profile_tmp="$(mktemp "$RC_HOME/profiles/.sync.XXXXXX")"
        cp "$shipped" "$profile_tmp"
        chmod u+w "$profile_tmp"
        mv "$profile_tmp" "$shipped_dest"
      fi
    fi
  done
  if [ -d "$RC_HOME/profiles" ]; then
    for existing in "$RC_HOME/profiles"/*; do
      [ -e "$existing" ] || [ -L "$existing" ] || continue
      existing_name="${existing##*/}"
      if [ ! -f "$shipped_src_dir/$existing_name" ]; then
        say "$DO keep $RC_HOME/profiles/$(escaped "$existing_name") (custom profile preserved)"
      fi
    done
  fi
else
  if present "$main_dest"; then
    say "$DO keep $main_dest (machine-local profiles are never overwritten)"
  elif [ "$has_legacy" -eq 1 ]; then
    say "$DO skip seeding $main_dest (existing legacy profile(s) preserved)"
  else
    say "$DO seed $main_dest"
    if [ "$DRY_RUN" -eq 0 ]; then
      cp "$DIST/defaults/profiles/$MAIN_PROFILE" "$main_dest"
      chmod u+w "$main_dest"
    fi
  fi
fi

# ---------------------------------------------------------------------------- 5. runtime shadow git
if [ -e "$RC_HOME/runtime/.git" ]; then
  say "$DO keep $RC_HOME/runtime (shadow git repository already initialized)"
else
  runtime_mode="new directory, mode 700: closed to group and others"
  if [ -d "$RC_HOME/runtime" ]; then runtime_mode="existing directory: its mode is kept"; fi
  say "$DO initialize the local-only shadow git repository in $RC_HOME/runtime ($runtime_mode)"
  if [ "$DRY_RUN" -eq 0 ]; then
    make_private_dir "$RC_HOME/runtime"
    (umask 077 && git -c init.defaultBranch=main -c core.sharedRepository=umask init -q "$RC_HOME/runtime")
  fi
fi
if [ "$DRY_RUN" -eq 0 ]; then make_private_dir "$RC_HOME/runtime/state"; fi

# ---------------------------------------------------------------------------- 6. harness links
linked=0
for harness in $HARNESSES; do
  if [ "$DRY_RUN" -eq 0 ]; then make_dir "$HOME_DIR/$harness/skills"; fi
  for skill in $SKILLS; do
    dest="$HOME_DIR/$harness/skills/$skill"
    target="$DIST/skills/$skill"
    if [ -L "$dest" ]; then
      link_target "$dest" || die "cannot read the link $dest"
      if [ "$LINK_TARGET" = "$target" ]; then
        say "$DO keep $dest -> $target"
      else
        say "$DO repoint $dest -> $target (was -> $(escaped "$LINK_TARGET"))"
        if [ "$DRY_RUN" -eq 0 ]; then
          rm -f "$dest"
          ln -s "$target" "$dest"
        fi
      fi
    elif [ -e "$dest" ]; then
      die "refusing to overwrite non-symlink $dest (it appeared during the install)"
    else
      say "$DO link $dest -> $target"
      if [ "$DRY_RUN" -eq 0 ]; then ln -s "$target" "$dest"; fi
    fi
    linked=$((linked + 1))
  done
done

# ---------------------------------------------------------------------------- 7. CLI symlink
cli_target="$DIST/bin/rcstack"
if [ "$DRY_RUN" -eq 0 ]; then make_dir "$HOME_DIR/.local/bin"; fi
if [ -L "$cli_dest" ]; then
  link_target "$cli_dest" || die "cannot read the link $cli_dest"
  if [ "$LINK_TARGET" = "$cli_target" ]; then
    say "$DO keep $cli_dest -> $cli_target"
  else
    owned_cli_target "$LINK_TARGET" || die "refusing to repoint $cli_dest -> $(escaped "$LINK_TARGET") (it changed during the install)"
    say "$DO repoint $cli_dest -> $cli_target (was -> $(escaped "$LINK_TARGET"))"
    if [ "$DRY_RUN" -eq 0 ]; then
      rm -f "$cli_dest"
      ln -s "$cli_target" "$cli_dest"
    fi
  fi
elif [ -e "$cli_dest" ]; then
  die "refusing to overwrite non-symlink $cli_dest (it appeared during the install)"
else
  say "$DO link $cli_dest -> $cli_target"
  if [ "$DRY_RUN" -eq 0 ]; then ln -s "$cli_target" "$cli_dest"; fi
fi

say ""
if [ "$DRY_RUN" -eq 1 ]; then
  say "install: dry run complete: $linked link(s) planned, 0 collisions, nothing changed"
else
  say "install: OK: rcstack-beta $RCSTACK_VERSION promoted to $DIST; $linked harness link(s) point there"
fi
