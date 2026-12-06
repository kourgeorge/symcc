# Sourced by the scripts that need bun (T-1481). Bun's installer puts it in ~/.bun/bin, which a session started before
# the install (or a shell that doesn't add that folder) lacks on PATH. find_bun puts the folder at the front of PATH
# when bun is not already on PATH: $BUN_INSTALL/bin first, then $HOME/.bun/bin. Nothing changes when bun is on PATH.
# need_bun <script name> also exits 2 with a message saying where it looked when bun is still missing.
find_bun() {
  command -v bun >/dev/null 2>&1 && return 0
  for d in "${BUN_INSTALL:+$BUN_INSTALL/bin}" "${HOME:+$HOME/.bun/bin}"; do
    [ -n "$d" ] || continue
    if [ -f "$d/bun" ] || [ -f "$d/bun.exe" ]; then PATH="$d:$PATH"; export PATH; return 0; fi
  done
  return 1
}
need_bun() {
  find_bun && return 0
  echo "$1: bun is not on PATH. I also looked in ${BUN_INSTALL:-(BUN_INSTALL is not set)}/bin and ${HOME:-(HOME is not set)}/.bun/bin. Install it from https://bun.sh" >&2
  exit 2
}
