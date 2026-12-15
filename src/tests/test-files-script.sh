#!/bin/sh
# Checks scripts/test-files.sh (T-533). Not a `claude plugin test` file: that runtime can't run processes.
# Run: sh src/tests/test-files-script.sh
# Works on a copy of this project with two extra test files, one that passes and one that fails:
# 1. One passing file: only its tests run (1 test, 1 file), exit 0.
# 2. One failing file: exit non-zero, and the failure is shown.
# 3. Two files: both run, nothing else.
# 4. An unknown name or a non-test file: exit 2 with a clear message.
# 5. The temporary copy is deleted afterwards.
set -u
here="$(cd "$(dirname "$0")/../.." && pwd)"
tmp="$(mktemp -d)"
# Normalize native Windows TMPDIR paths for shell comparisons and redirections.
tmp="$(cd "$tmp" && pwd)"
trap 'rm -rf "$tmp"' EXIT
fails=0
bad() { echo "FAIL: $1"; fails=$((fails + 1)); }

proj="$tmp/proj"
mkdir "$proj"
# Keep the archive name relative: GNU tar treats Windows drive letters as remote hosts.
(cd "$tmp" && tar -C "$here" -cf project.tar --exclude='./.git' --exclude='./.symcc' --exclude='./.scratch' --exclude='node_modules' . && tar -C "$proj" -xf project.tar) || exit 1
# Fail if the runner tries to use rsync, including on machines that have it installed.
mkdir "$tmp/bin"
printf '#!/bin/sh\nexit 99\n' > "$tmp/bin/rsync"
chmod +x "$tmp/bin/rsync"
# Inspect the archive itself, before extraction or deletion, to catch unselected tests
# consuming temporary disk space. A large fixture makes that regression meaningful.
dd if=/dev/zero of="$proj/src/tests/zz-unselected.test.tsx" bs=1048576 count=32 2>/dev/null
real_tar="$(command -v tar)"; export real_tar
tar_check="$tmp/tar-check"; export tar_check
cat > "$tmp/bin/tar" <<'EOF'
#!/bin/sh
"$real_tar" "$@" || exit $?
case "$1:$2" in
  -cf:plugin.tar)
    "$real_tar" -tf "$2" > "$tar_check"
    ;;
esac
EOF
chmod +x "$tmp/bin/tar"
PATH="$tmp/bin:$PATH"; export PATH
cat > "$proj/src/tests/zz-pass.test.ts" <<'EOF'
import { expect, test } from 'claude-code/testing'
test('zz the passing probe', () => { expect(1 + 1).toBe(2) })
EOF
cat > "$proj/src/tests/zz-fail.test.ts" <<'EOF'
import { expect, test } from 'claude-code/testing'
test('zz the failing probe', () => { expect(1 + 1).toBe(3) })
EOF
script="$proj/scripts/test-files.sh"
runs="$tmp/runs"; mkdir "$runs"

out="$(TMPDIR="$runs" sh "$script" src/tests/zz-pass.test.ts 2>&1)"; code=$?
[ "$code" -eq 0 ] || bad "one passing file: expected exit 0, got $code: $out"
[ -f "$tar_check" ] || bad "the plugin archive was not inspected"
if [ -f "$tar_check" ] && grep -Eq 'zz-(unselected\.test\.tsx|pass\.test\.ts)' "$tar_check"; then
  bad "test file was included in the plugin archive instead of copied separately"
fi
echo "$out" | grep -q "zz the passing probe" || bad "one passing file: its test was not shown: $out"
echo "$out" | grep -q "Ran 1 test across 1 file" || bad "one passing file: more than that file ran: $out"

# GNU tar treats drive-letter archive names as remote hosts; exercise a native TMPDIR on Windows.
if command -v cygpath >/dev/null 2>&1; then
  native_runs="$(cygpath -m "$runs")"
  out="$(TMPDIR="$native_runs" sh "$script" zz-pass.test.ts 2>&1)"; code=$?
  [ "$code" -eq 0 ] || bad "native Windows TMPDIR: expected exit 0, got $code: $out"
  echo "$out" | grep -q "Ran 1 test across 1 file" || bad "native Windows TMPDIR: selected test did not run: $out"
fi

# The old tests/<name> form (before the move into src/) still finds src/tests/<name>.
out="$(TMPDIR="$runs" sh "$script" tests/zz-pass.test.ts 2>&1)"; code=$?
[ "$code" -eq 0 ] || bad "old tests/ form: expected exit 0, got $code: $out"
echo "$out" | grep -q "Ran 1 test across 1 file" || bad "old tests/ form: the file did not run: $out"

out="$(TMPDIR="$runs" sh "$script" zz-fail.test.ts 2>&1)"; code=$?
[ "$code" -ne 0 ] || bad "one failing file: expected a non-zero exit: $out"
echo "$out" | grep -q "zz the failing probe" || bad "one failing file: the failure was not shown: $out"
echo "$out" | grep -q "1 fail" || bad "one failing file: no fail count: $out"

out="$(TMPDIR="$runs" sh "$script" ./src/tests/zz-pass.test.ts "$proj/src/tests/zz-fail.test.ts" 2>&1)"; code=$?
[ "$code" -ne 0 ] || bad "two files: expected a non-zero exit (one fails): $out"
echo "$out" | grep -q "across 2 files" || bad "two files: expected exactly 2 files to run: $out"

out="$(TMPDIR="$runs" sh "$script" src/tests/no-such.test.ts 2>&1)"; code=$?
[ "$code" -eq 2 ] || bad "unknown file: expected exit 2, got $code"
echo "$out" | grep -q "no such test file: src/tests/no-such.test.ts" || bad "unknown file: unclear message: $out"

out="$(TMPDIR="$runs" sh "$script" src/tests/fakes.ts 2>&1)"; code=$?
[ "$code" -eq 2 ] || bad "not a test file: expected exit 2, got $code"
echo "$out" | grep -q "is not a test file" || bad "not a test file: unclear message: $out"

out="$(TMPDIR="$runs" sh "$script" 2>&1)"; code=$?
[ "$code" -eq 2 ] || bad "no names: expected exit 2, got $code"

[ -z "$(ls -A "$runs")" ] || bad "the temporary copies were not deleted: $(ls -A "$runs")"

if [ "$fails" -eq 0 ]; then echo "test-files-script: all checks passed"; else exit 1; fi
