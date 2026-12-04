#!/usr/bin/env bash
set -euo pipefail

REPO="${CONFSYNC_REPO:?set CONFSYNC_REPO}"
DIR="${CONFSYNC_DIR:?set CONFSYNC_DIR}"
BRANCH="${CONFSYNC_BRANCH:-main}"
ROOTS="${CONFSYNC_ROOTS:?set CONFSYNC_ROOTS}"
SRC="${CONFSYNC_SRC:-/run/confsync/src}"
STAGE="${CONFSYNC_STAGE:-/var/lib/confsync/stage}"
MANIFEST="${CONFSYNC_MANIFEST:-/var/lib/confsync/manifest}"
PROTECT="${CONFSYNC_PROTECT:-/etc/confsync/protect}"
MAX_DELETE="${CONFSYNC_MAX_DELETE:-10}"

mkdir -p "$(dirname "$DIR")"

if [ -d "$DIR/.git" ]; then
	git -C "$DIR" fetch --quiet --depth 1 origin "$BRANCH"
	git -C "$DIR" reset --quiet --hard "origin/$BRANCH"
else
	git clone --quiet --depth 1 --branch "$BRANCH" "$REPO" "$DIR"
fi

TMP="$(dirname "$SRC")"
mkdir -p "$TMP"
new="$(mktemp -p "$TMP")"
old="$(mktemp -p "$TMP")"
prune="$(mktemp -p "$TMP")"
trap 'rm -rf "$SRC"; rm -f "$new" "$old" "$prune"' EXIT

rm -rf "$SRC"
mkdir -p "$SRC"
chmod 700 "$SRC"
rsync -rlt --exclude=.git "$DIR/" "$SRC/"

while IFS= read -r f; do
	echo "confsync: decrypting ${f#"$SRC"/}"
	sops -d "$f" >"${f/.enc./.}"
	rm -f "$f"
done < <(find "$SRC" -type f -name '*.enc.*')

rm -rf "$STAGE"
mkdir -p "$STAGE"
chmod 700 "$STAGE"

while IFS= read -r root || [ -n "$root" ]; do
	[ -z "$root" ] && continue
	[ -d "$SRC/$root" ] || {
		echo "confsync: missing root: $root" >&2
		exit 1
	}
	echo "confsync: staging $root"
	rsync -rlt "$SRC/$root/" "$STAGE/"
done <"$ROOTS"

while IFS= read -r f; do
	echo "confsync: rendering ${f#"$STAGE"/}"
	(cd "$SRC" && gomplate -f "$f" -o "${f%.tmpl}")
	rm -f "$f"
done < <(find "$STAGE" -type f -name '*.tmpl')

find "$STAGE" -type f -printf '%P\n' | sort -u >"$new"

if [ -f "$MANIFEST" ]; then
	sort -u "$MANIFEST" >"$old"
fi

mkdir -p "$(dirname "$MANIFEST")"
sort -u "$old" "$new" >"$MANIFEST.tmp"
mv -f "$MANIFEST.tmp" "$MANIFEST"

echo "confsync: applying"
rsync -rlc --chmod=D0700,F0600 "$STAGE/" /

echo "confsync: daemon-reload"
systemctl daemon-reload
echo "confsync: sysusers"
systemd-sysusers
echo "confsync: tmpfiles"
systemd-tmpfiles --create

protected() {
	[ -f "$PROTECT" ] || return 1
	local path="/$1" deny
	while IFS= read -r deny || [ -n "$deny" ]; do
		[ -z "$deny" ] && continue
		case "$path" in
		"$deny" | "$deny"/*) return 0 ;;
		esac
	done <"$PROTECT"
	return 1
}

while IFS= read -r p; do
	[ -z "$p" ] && continue
	protected "$p" && continue
	printf '%s\n' "$p"
done < <(comm -23 "$old" "$new") >"$prune"

count="$(grep -c . "$prune" || true)"
if [ "$count" -gt "$MAX_DELETE" ]; then
	echo "confsync: refusing to delete $count files (max $MAX_DELETE)" >&2
	exit 1
fi

while IFS= read -r p; do
	echo "confsync: removing /$p"
	rm -f "/$p"
done <"$prune"

sort -u "$new" >"$MANIFEST.tmp"
mv -f "$MANIFEST.tmp" "$MANIFEST"
