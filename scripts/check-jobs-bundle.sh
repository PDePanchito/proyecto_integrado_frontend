#!/usr/bin/env bash
set -u

fail() { printf 'Jobs bundle check failed: %s\n' "$*" >&2; exit 1; }

build_dir=${BUILD_DIR-build}
CDPATH= cd -- "$build_dir" || fail "Cannot open build directory: $build_dir"
for path in client server server/index.js; do
  [[ ! -L $path ]] || fail "Symbolic link found: $path"
done
[[ -d client ]] || fail "Missing client build directory: $build_dir/client"
[[ -f server/index.js && -s server/index.js ]] || fail "Missing or empty server entry: $build_dir/server/index.js"

# GNU and macOS BSD both support find -print0 and grep -a/-E/-l.
# Keep find's default physical traversal and check its status before reading the
# NUL-delimited paths with Bash 3.2 read -r -d ''.
inventory=$(mktemp "${TMPDIR:-/tmp}/omega-jobs-bundle.XXXXXXXX") || fail "Could not create bundle inventory."
trap 'rm -f -- "$inventory"' EXIT
find client server -print0 > "$inventory" || fail "Could not traverse bundle directories."

markers='OMEGA_D3_MOCK_ONLY_V1|OMEGA_D6_FILES_PREVIEW_ONLY_V1|OMEGA_D6_EVIDENCE_PREVIEW_ONLY_V1|OMEGA_D6_HISTORY_PREVIEW_ONLY_V1|OMEGA_D6_SUBMIT_PREVIEW_ONLY_V1|OBR-00[123]|tecnico2[.]demo|job-mock|job-store|job[.]fixtures|features/jobs/testing|demo-service|sheet-options-fixture|sheet-fixtures|features/sheets/testing'
count=0
client_js=0
while IFS= read -r -d '' path; do
  [[ ! -L $path ]] || fail "Symbolic link found: $path"
  [[ ! -d $path ]] || continue
  case $path in
    *job-mock*|*job-store*|*job.fixtures*|*features/jobs/testing*|*sheet-fixtures*|*sheet-options-fixture*|*features/sheets/testing*) fail "Mock module filename found: $path" ;;
  esac
  [[ -f $path ]] || continue
  count=$((count + 1))
  case $path in
    client/*.js) if [[ -s $path ]]; then client_js=1; fi ;;
  esac

  LC_ALL=C grep -aE -l "$markers" "$path" >&2
  case $? in
    0) fail "Mock-only content found in the bundle files listed above." ;;
    1) ;;
    *) fail "Could not scan bundle contents (grep error): $path" ;;
  esac
done < "$inventory"
[[ $client_js = 1 ]] || fail "Client build has no non-empty .js files."
printf 'Jobs bundle check passed (%s files scanned).\n' "$count"
