#!/usr/bin/env bash
# adapters/build-release.sh — reproducible packager for a verified tagged release.
#
#   bash adapters/build-release.sh --tag <vX.Y.Z> --out-dir <dir> [--repo <owner/repo>] [--source-repo <dir>]
#
# Packages verifier-required source paths from the exact commit pointed to by <tag> via
# `git archive` + deterministic `gzip -n`, validates the unpacked archive with its own shipped
# `scripts/verify.mjs`, and renders an independent executable `install.sh` pinned to the GitHub
# Release URL, expected SHA-256 digest, and tagged commit SHA.
set -euo pipefail

# Caller preferences that change what cd prints, what gzip writes or what tar extracts.
unset CDPATH GZIP TAR_OPTIONS

DEFAULT_GITHUB_REPO="RobinChiam/rcstack"
REQUIRED_ARCHIVE_PATHS=(README.md AGENTS.md docs specs rules profiles contracts skills scripts adapters tests)
OPTIONAL_ARCHIVE_PATHS=(assets CHANGELOG.md LICENSE)

usage() {
  cat <<'USAGE'
Usage: bash adapters/build-release.sh --tag <vX.Y.Z> --out-dir <dir> [--repo <owner/repo>] [--source-repo <dir>]

  --tag <vX.Y.Z>       git tag to package (required; must resolve to a commit)
  --out-dir <dir>      output directory for rcstack-<ver>.tar.gz and install.sh (required; outside repo)
  --repo <owner/repo>  GitHub repository for pinned release URL (default: RobinChiam/rcstack)
  --source-repo <dir>  git repository to package from (default: repository containing this script)
  -h, --help           show this help
USAGE
}

say() { printf '%s\n' "$*"; }
die() {
  printf 'build-release: error: %s\n' "$*" >&2
  exit 1
}

# One line of printable ASCII, whatever bytes the text holds.
quoted() (
  LC_ALL=C
  printf '%q' "$1"
)

# Show the output of a failed check. It can hold tracked names, so keep printable ASCII only and mark every
# line: no name can then pass for a line of this script.
show_output() {
  printf '%s\n' "$1" | LC_ALL=C tr -c '\n\t -~' '?' | sed 's/^/  | /' >&2
}

# An empty value or a following option is never a path; the installed CLI applies the same rule.
need_dir() {
  case "$2" in
    "" | -h | --*) die "$1 needs a directory" ;;
  esac
}

# ---------------------------------------------------------------------------- arguments
TAG=""
OUT_DIR=""
GITHUB_REPO="$DEFAULT_GITHUB_REPO"
SOURCE_REPO="$(cd -P "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P && printf .)"
SOURCE_REPO=${SOURCE_REPO%$'\n.'} # the added dot keeps a line break at the end of the name
while [ "$#" -gt 0 ]; do
  case "$1" in
    --tag)
      [ "$#" -ge 2 ] || die "--tag needs a git tag (e.g. v0.2.1)"
      TAG="$2"
      shift
      ;;
    --tag=*) TAG="${1#*=}" ;;
    --out-dir)
      need_dir "$1" "${2-}"
      OUT_DIR="$2"
      shift
      ;;
    --out-dir=*)
      need_dir --out-dir "${1#*=}"
      OUT_DIR="${1#*=}"
      ;;
    --repo)
      [ "$#" -ge 2 ] || die "--repo needs <owner/repo>"
      GITHUB_REPO="$2"
      shift
      ;;
    --repo=*) GITHUB_REPO="${1#*=}" ;;
    --source-repo)
      need_dir "$1" "${2-}"
      SOURCE_REPO="$2"
      shift
      ;;
    --source-repo=*)
      need_dir --source-repo "${1#*=}"
      SOURCE_REPO="${1#*=}"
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

[ -n "$TAG" ] || { usage >&2; die "--tag is required"; }
[ -n "$OUT_DIR" ] || { usage >&2; die "--out-dir is required"; }
[[ "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "--tag must match vMAJOR.MINOR.PATCH (got: $(quoted "$TAG"))"
[[ "$GITHUB_REPO" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]] || die "--repo must match owner/repo (got: $(quoted "$GITHUB_REPO"))"
case "/$GITHUB_REPO/" in
  */./* | */../*) die "--repo must name an owner and a repository, not . or .. (got: $(quoted "$GITHUB_REPO"))" ;;
esac

# Path handling below is line based, so check a path before it, and again whenever a part is added to it.
check_path() {
  case "$1" in
    *[[:cntrl:]]*) die "paths must not contain a newline or other control character: $(quoted "$1")" ;;
  esac
}

absolute() {
  case "$1" in
    /*) printf '%s\n' "$1" ;;
    *) printf '%s/%s\n' "$PWD" "$1" ;;
  esac
}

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

physical_dir() {
  local dir
  dir="$(cd -P "$1" && pwd -P && printf .)" || return 1
  dir=${dir%$'\n.'}
  check_path "$dir"
  printf '%s\n' "$dir"
}

physical() {
  local p="$1" rest="" base
  while [ ! -d "$p" ]; do
    if [ -L "$p" ] || [ -e "$p" ]; then die "$p exists and is not a directory; choose another --out-dir"; fi
    rest="/$(basename "$p")$rest"
    p="$(dirname "$p")"
  done
  base="$(physical_dir "$p")" || return 1
  base="${base%/}$rest"
  printf '%s\n' "${base:-/}"
}

check_path "$SOURCE_REPO"
check_path "$OUT_DIR"
SOURCE_REPO="$(absolute "$SOURCE_REPO")"
OUT_DIR="$(absolute "$OUT_DIR")"
check_path "$SOURCE_REPO"
check_path "$OUT_DIR"

SOURCE_REPO="$(normalize "$SOURCE_REPO")"
[ -d "$SOURCE_REPO" ] || die "source repository does not exist: $SOURCE_REPO"
SOURCE_REPO="$(physical_dir "$SOURCE_REPO")"

OUT_DIR="$(normalize "$OUT_DIR")"
OUT_PHYSICAL="$(physical "$OUT_DIR")"
[ "$OUT_PHYSICAL" != "/" ] || die "refusing to use / as --out-dir"
case "$OUT_PHYSICAL/" in
  "$SOURCE_REPO"/*) die "--out-dir ($OUT_DIR) is inside the source repository ($SOURCE_REPO); choose an output directory outside it" ;;
esac

# ---------------------------------------------------------------------------- preflight
for tool in git node tar gzip chmod cp rm mkdir rmdir mktemp find sed bash tr; do
  command -v "$tool" >/dev/null 2>&1 || die "required command not found: $tool"
done
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' ||
  die "Node.js >= 20 is required (found $(node --version))"

# Only --source-repo selects the repository. git lists GIT_NO_REPLACE_OBJECTS among these variables,
# so unset them before the export that makes every later git call ignore refs/replace/*.
git_location_vars="$(git rev-parse --local-env-vars)" || die "git rev-parse --local-env-vars failed"
# shellcheck disable=SC2086 # one variable name per word
unset $git_location_vars GIT_ATTR_SOURCE
export GIT_NO_REPLACE_OBJECTS=1 GIT_ATTR_NOSYSTEM=1

# The file goes in on stdin, so its name cannot change what the tool prints. Fails unless the tool succeeds
# and prints one digest.
sha256_file() {
  local out
  if command -v sha256sum >/dev/null 2>&1; then
    out="$(sha256sum <"$1")" || return 1
  elif command -v shasum >/dev/null 2>&1; then
    out="$(shasum -a 256 <"$1")" || return 1
  else
    out="$(node -e 'console.log(require("node:crypto").createHash("sha256").update(require("node:fs").readFileSync(0)).digest("hex"))' <"$1")" || return 1
  fi
  [[ "$out" =~ ^([0-9A-Fa-f]{64})([[:space:]]+\*?-)?$ ]] || return 1
  printf '%s\n' "${BASH_REMATCH[1]}"
}

# An existing asset may be replaced only when it is itself a regular file, not a link to one.
check_asset_slot() {
  if [ -L "$1" ] || { [ -e "$1" ] && [ ! -f "$1" ]; }; then
    die "$1 exists and is not a regular file; move it away or choose another --out-dir"
  fi
}

# rename(2) never moves a file into a directory that holds the target name; mv does.
rename_entry() { node -e 'require("node:fs").renameSync(process.argv[1], process.argv[2])' "$1" "$2"; }

directory_identity() {
  node -e 'const s = require("node:fs").statSync(process.argv[1], { bigint: true }); console.log(`${s.dev}:${s.ino}`)' "$1"
}

# True when the current directory is SOURCE_REPO or below it, or when that cannot be ruled out.
inside_source() {
  local up="."
  while :; do
    [ ! "$up" -ef "$SOURCE_REPO" ] || return 0
    [ -d "$up/.." ] || return 0
    [ ! "$up" -ef "$up/.." ] || return 1
    up="$up/.."
  done
}

out_dir_changed() { die "--out-dir ($OUT_DIR) changed during the build; no asset was written"; }

# Make the checked output directory the current directory, creating the missing part one component at a
# time. A working directory stays the same directory when a path to it is renamed or linked elsewhere, so
# everything after this uses relative names.
enter_out_dir() {
  local rest="${OUT_PHYSICAL#"${OUT_ANCHOR%/}"}" at="${OUT_ANCHOR%/}" seg
  local -a parts
  cd -P "$OUT_ANCHOR" 2>/dev/null || out_dir_changed
  [ "$(directory_identity .)" = "$OUT_ANCHOR_ID" ] || out_dir_changed
  [ "$(physical "$OUT_DIR")" = "$OUT_PHYSICAL" ] || out_dir_changed
  ! inside_source || out_dir_changed
  IFS=/ read -r -a parts <<<"$rest"
  for seg in ${parts[@]+"${parts[@]}"}; do
    [ -n "$seg" ] || continue
    if ! mkdir "./$seg" 2>/dev/null; then
      [ ! -L "./$seg" ] || out_dir_changed
      [ -d "./$seg" ] || die "cannot create --out-dir: $OUT_DIR"
    fi
    cd -P "./$seg" 2>/dev/null || out_dir_changed
    # The component may have become a link since. Find out before creating anything below it.
    at="$at/$seg"
    [ "$(pwd -P)" = "$at" ] || out_dir_changed
    ! inside_source || out_dir_changed
  done
  check_out_dir
}

# --out-dir must still name the current directory, outside the source.
check_out_dir() {
  [ . -ef "$OUT_DIR" ] || out_dir_changed
  ! inside_source || out_dir_changed
}

# The nearest directory that already exists on the way to --out-dir, and what it is now.
OUT_ANCHOR="$OUT_PHYSICAL"
while [ ! -d "$OUT_ANCHOR" ]; do OUT_ANCHOR="$(dirname "$OUT_ANCHOR")"; done
OUT_ANCHOR_ID="$(directory_identity "$OUT_ANCHOR")"

commit_sha="$(git -C "$SOURCE_REPO" rev-parse --verify --quiet "refs/tags/${TAG}^{commit}" || true)"
[ -n "$commit_sha" ] || die "git tag not found or does not point to a commit: $TAG"
[[ "$commit_sha" =~ ^[0-9a-f]{40}$ ]] || die "unexpected commit SHA for $TAG: $commit_sha"

VERSION="${TAG#v}"
ARCHIVE_NAME="rcstack-${VERSION}.tar.gz"
ARCHIVE_URL="https://github.com/${GITHUB_REPO}/releases/download/${TAG}/${ARCHIVE_NAME}"
check_asset_slot "$OUT_DIR/$ARCHIVE_NAME"
check_asset_slot "$OUT_DIR/install.sh"

archive_paths=()
for p in "${REQUIRED_ARCHIVE_PATHS[@]}"; do
  git -C "$SOURCE_REPO" cat-file -e "${commit_sha}:${p}" 2>/dev/null ||
    die "tagged commit $TAG ($commit_sha) is missing required path: $p"
  archive_paths+=("$p")
done
for p in "${OPTIONAL_ARCHIVE_PATHS[@]}"; do
  if git -C "$SOURCE_REPO" cat-file -e "${commit_sha}:${p}" 2>/dev/null; then
    archive_paths+=("$p")
  fi
done

# ---------------------------------------------------------------------------- private temp workspace
WORKDIR=""
OUT_STAGE=""
OUT_LOCK="./.rcstack-release.lock"
out_locked=0
publishing=0

present() { [ -e "$1" ] || [ -L "$1" ]; }

# Undo a publication from whatever state it stopped in. A staged file that is gone has been published. The
# old installer returns last, so an installer never stands beside an archive it does not pin.
restore_prior_pair() {
  local name
  for name in install.sh "$ARCHIVE_NAME"; do
    present "$OUT_STAGE/new/$name" || rename_entry "./$name" "$OUT_STAGE/new/$name" || return 1
  done
  for name in "$ARCHIVE_NAME" install.sh; do
    ! present "$OUT_STAGE/prior/$name" || rename_entry "$OUT_STAGE/prior/$name" "./$name" || return 1
  done
}

cleanup() {
  trap '' INT TERM HUP
  if [ "$publishing" = 1 ] && ! restore_prior_pair; then
    printf 'build-release: error: could not undo the publication; any prior assets are in %s\n' \
      "$(pwd -P)/${OUT_STAGE#./}/prior" >&2
    OUT_STAGE="" # keep it, and keep the lock, until someone has recovered the files
    out_locked=0
  fi
  if [ -n "$OUT_STAGE" ]; then
    rm -rf "$OUT_STAGE" || true
  fi
  if [ "$out_locked" = 1 ]; then
    rmdir "$OUT_LOCK" || true
  fi
  if [ -n "$WORKDIR" ] && [ -d "$WORKDIR" ]; then
    chmod -R u+rwX "$WORKDIR" 2>/dev/null || true
    rm -rf "$WORKDIR"
  fi
}
trap cleanup EXIT
trap_signals() {
  trap 'exit 130' INT
  trap 'exit 143' TERM
  trap 'exit 129' HUP
}
trap_signals

old_umask="$(umask)"
umask 077
WORKDIR="$(mktemp -d "${TMPDIR:-/tmp}/rcstack-build-release.XXXXXX")"
chmod 700 "$WORKDIR"
WORKDIR="$(cd -P "$WORKDIR" && pwd -P)" # TMPDIR may be relative, and publication changes directory
umask 022 # nothing the caller's mask removes may change the staged tree or the checks on it

archive_tmp="$WORKDIR/$ARCHIVE_NAME"
script_tmp="$WORKDIR/install.sh"

# ---------------------------------------------------------------------------- 1. package via git archive
# These settings are fixed because each would otherwise change the archive of an unchanged tag. 0002 is
# git's own default. Attributes in the repository itself still apply, and the check below refuses their effects.
git -C "$SOURCE_REPO" -c tar.umask=0002 -c core.attributesFile=/dev/null -c core.autocrlf=false -c core.eol=lf \
  archive --format=tar --prefix="rcstack-${VERSION}/" "$commit_sha" -- "${archive_paths[@]}" |
  gzip -n -9 >"$archive_tmp"

# ---------------------------------------------------------------------------- 2. validate staged archive
stage_dir="$WORKDIR/stage"
mkdir -p "$stage_dir"
tar -xzf "$archive_tmp" -C "$stage_dir"
staged_root="$stage_dir/rcstack-${VERSION}"

[ -d "$staged_root" ] || die "staged archive is missing root directory rcstack-${VERSION}/"
[ -f "$staged_root/scripts/verify.mjs" ] || die "staged archive is missing scripts/verify.mjs"
[ -f "$staged_root/adapters/install.sh" ] || die "staged archive is missing adapters/install.sh"
[ -f "$staged_root/adapters/release-install.sh" ] || die "staged archive is missing adapters/release-install.sh"
[ -f "$staged_root/adapters/rcstack.sh" ] || die "staged archive is missing adapters/rcstack.sh"

staged_links="$(cd "$staged_root" && find . -type l -print0 | while IFS= read -r -d '' link; do
  printf ' '
  quoted "$link"
done)"
[ -z "$staged_links" ] || die "staged archive contains symbolic links:$staged_links"

# The archive must hold exactly the tagged blobs and executable bits. Attributes and submodule entries can both
# change what git archive writes. Check before running anything from the staged tree.
git -C "$SOURCE_REPO" ls-tree -r -z --full-tree "$commit_sha" -- "${archive_paths[@]}" >"$WORKDIR/tagged-tree"
node - "$staged_root" "$WORKDIR/tagged-tree" <<'NODE' || die "staged archive does not match the tagged tree of $TAG ($commit_sha)"
const fs = require('node:fs');
const crypto = require('node:crypto');
const [root, listing] = process.argv.slice(2);
// latin1 keeps every file name byte, whatever its encoding.
const expected = new Map(
  fs.readFileSync(listing, 'latin1').split('\0').filter(Boolean).map((line) => {
    const tab = line.indexOf('\t');
    const [mode, , id] = line.slice(0, tab).split(' ');
    return [line.slice(tab + 1), `${mode === '100755'} ${id}`];
  }),
);
const actual = new Map();
const walk = (rel) => {
  const dir = Buffer.concat([Buffer.from(`${root}/`), Buffer.from(rel, 'latin1')]);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, encoding: 'buffer' })) {
    const name = rel + entry.name.toString('latin1');
    if (entry.isDirectory()) {
      walk(`${name}/`);
      continue;
    }
    const file = Buffer.concat([dir, entry.name]);
    const body = fs.readFileSync(file);
    const id = crypto.createHash('sha1').update(`blob ${body.length}\0`).update(body).digest('hex');
    actual.set(name, `${(fs.statSync(file).mode & 0o100) !== 0} ${id}`);
  }
};
walk('');
const names = [...new Set([...expected.keys(), ...actual.keys()])];
const wrong = names.filter((name) => expected.get(name) !== actual.get(name));
if (expected.size === 0 || wrong.length > 0) {
  const first = JSON.stringify(wrong[0] ?? '').replace(/[^ -~]/g, '?');
  console.error(`build-release: ${wrong.length} path(s) differ from the tagged commit, first: ${first}`);
  process.exit(1);
}
NODE

if ! verify_out="$(node "$staged_root/scripts/verify.mjs" --root "$staged_root" --include-ignored --quiet 2>&1)"; then
  show_output "$verify_out"
  die "staged archive from $TAG ($commit_sha) failed scripts/verify.mjs"
fi

staged_version="$(sed -n 's/^RCSTACK_VERSION="\([^"]*\)"$/\1/p' "$staged_root/adapters/install.sh" | head -n 1)"
[ "$staged_version" = "$VERSION" ] ||
  die "tag version ($VERSION) does not match adapters/install.sh RCSTACK_VERSION ($(quoted "${staged_version:-missing}")) in $TAG ($commit_sha)"

dry_home="$WORKDIR/dry-home"
mkdir -p "$dry_home"
if ! dry_out="$(HOME="$dry_home" bash "$staged_root/adapters/install.sh" --dry-run --home "$dry_home" 2>&1)"; then
  show_output "$dry_out"
  die "staged adapters/install.sh --dry-run failed for $TAG ($commit_sha)"
fi

# ---------------------------------------------------------------------------- 3. digest & standalone script
archive_sha256="$(sha256_file "$archive_tmp" | tr '[:upper:]' '[:lower:]')" ||
  die "failed to compute SHA-256 for $ARCHIVE_NAME"

node - "$staged_root/adapters/release-install.sh" "$script_tmp" \
  "$VERSION" "$TAG" "$commit_sha" "$ARCHIVE_NAME" "$ARCHIVE_URL" "$archive_sha256" <<'NODE'
const fs = require('node:fs');
const [templatePath, outPath, version, tag, commit, archiveName, archiveUrl, sha256] = process.argv.slice(2);
const fields = {
  __RCSTACK_VERSION__: ['RELEASE_VERSION', version],
  __RCSTACK_TAG__: ['RELEASE_TAG', tag],
  __RCSTACK_COMMIT__: ['RELEASE_COMMIT', commit],
  __RCSTACK_ARCHIVE_NAME__: ['ARCHIVE_NAME', archiveName],
  __RCSTACK_ARCHIVE_URL__: ['ARCHIVE_URL', archiveUrl],
  __RCSTACK_ARCHIVE_SHA256__: ['ARCHIVE_SHA256', sha256],
};
// One pass over the template, so a marker inside an inserted value stays as it is.
const markers = new RegExp(Object.keys(fields).join('|'), 'g');
const template = fs.readFileSync(templatePath, 'utf8');
if (template.replace(markers, '').includes('__RCSTACK_')) {
  console.error('unknown placeholder found in the release template');
  process.exit(1);
}
const rendered = template.replace(markers, (marker) => fields[marker][1]);
const lines = rendered.split('\n');
for (const [name, value] of Object.values(fields)) {
  if (lines.filter((line) => line.startsWith(`${name}=`)).join('\n') !== `${name}="${value}"`) {
    console.error(`the release template does not set ${name} exactly once to the release value`);
    process.exit(1);
  }
}
fs.writeFileSync(outPath, rendered, 'utf8');
NODE

chmod 755 "$script_tmp"
bash -n "$script_tmp" || die "generated install.sh failed bash -n"

if ! wrapper_dry_out="$(HOME="$dry_home" bash "$script_tmp" --dry-run --home "$dry_home" 2>&1)"; then
  show_output "$wrapper_dry_out"
  die "generated install.sh --dry-run failed"
fi

# ---------------------------------------------------------------------------- 4. write release outputs
umask "$old_umask" # a missing --out-dir is created with the caller's mask; every asset mode is set explicitly
enter_out_dir
umask 022
# One publisher per directory. Ignore signals for this one step, so that a lock is never left unrecorded.
trap '' INT TERM HUP
if mkdir "$OUT_LOCK" 2>/dev/null; then out_locked=1; fi
trap_signals
if [ "$out_locked" != 1 ]; then
  present "$OUT_LOCK" || die "cannot write to --out-dir: $OUT_DIR"
  die "another build is publishing to $OUT_DIR, or one was killed there. If none is running, recover any prior assets from $OUT_DIR/.rcstack-release.*/prior and remove that directory, then remove $OUT_DIR/${OUT_LOCK#./}"
fi

# A new private directory on the output filesystem: no name in it can already exist or be a link.
OUT_STAGE="$(mktemp -d "./.rcstack-release.XXXXXX")"
mkdir "$OUT_STAGE/new" "$OUT_STAGE/prior"
cp "$archive_tmp" "$OUT_STAGE/new/$ARCHIVE_NAME"
chmod 644 "$OUT_STAGE/new/$ARCHIVE_NAME"
cp "$script_tmp" "$OUT_STAGE/new/install.sh"
chmod 755 "$OUT_STAGE/new/install.sh"
script_sha256="$(sha256_file "$script_tmp" | tr '[:upper:]' '[:lower:]')" || die "failed to compute SHA-256 for install.sh"

# The pair in directory $1 is two regular files with the bytes that were built and validated.
is_built_pair() {
  local name
  for name in "$ARCHIVE_NAME" install.sh; do
    { [ -f "$1/$name" ] && [ ! -L "$1/$name" ]; } || return 1
  done
  [ "$(sha256_file "$1/$ARCHIVE_NAME" | tr '[:upper:]' '[:lower:]')" = "$archive_sha256" ] &&
    [ "$(sha256_file "$1/install.sh" | tr '[:upper:]' '[:lower:]')" = "$script_sha256" ]
}
is_built_pair "$OUT_STAGE/new" || die "staged assets do not match the build"
check_asset_slot "./$ARCHIVE_NAME"
check_asset_slot ./install.sh
check_out_dir

# The old installer leaves first and the new one arrives last, so at no moment, even after a kill, does an
# installer stand beside an archive it does not pin. Until publishing is 0 again, cleanup restores the prior pair.
publishing=1
for name in install.sh "$ARCHIVE_NAME"; do
  if present "./$name"; then
    rename_entry "./$name" "$OUT_STAGE/prior/$name"
    check_asset_slot "$OUT_STAGE/prior/$name"
  fi
done
rename_entry "$OUT_STAGE/new/$ARCHIVE_NAME" "./$ARCHIVE_NAME"
rename_entry "$OUT_STAGE/new/install.sh" ./install.sh
is_built_pair . || die "published assets do not match the build"
check_out_dir
publishing=0

# The pair is published and checked, so failing to print the summary is not a failure. Without the trap, a closed pipe
# would kill the builder here.
trap '' PIPE
summary="build-release: OK
  tag:      $TAG
  commit:   $commit_sha
  repo:     $GITHUB_REPO
  url:      $ARCHIVE_URL
  sha256:   $archive_sha256
  archive:  $OUT_DIR/$ARCHIVE_NAME
  script:   $OUT_DIR/install.sh"
if ! say "$summary" 2>/dev/null; then
  say "build-release: both assets are published in $OUT_DIR, but the summary could not be printed" >&2 2>/dev/null || true
fi
