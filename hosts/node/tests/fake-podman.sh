#!/bin/sh
# A stand-in for `podman` (T-1515, no containers): FAKE_PODMAN is a folder where it keeps its state. `run` saves its
# arguments to $FAKE_PODMAN/run.args, "creates" a container (a file named by --name) and runs what comes after the image
# (the image is fake-image) with `claude` replaced by fake-claude.sh; the container stays until `rm -f` removes it, like
# a container whose `podman run` was killed. `ps -aq` lists the containers; `rm -f` saves the names it removed.
here=$(cd "$(dirname "$0")" && pwd)
state=${FAKE_PODMAN:?}
mkdir -p "$state/containers"
case "$1" in
  --version) echo "podman version fake"; exit 0 ;;
  ps) ls "$state/containers"; exit 0 ;;
  rm)
    shift
    for a in "$@"; do
      case "$a" in -f) ;; *) echo "$a" >> "$state/rm.log"; rm -f "$state/containers/$a" ;; esac
    done
    exit 0
    ;;
  run)
    shift
    for a in "$@"; do printf '%s\n' "$a"; done > "$state/run.args"
    name=
    prev=
    for a in "$@"; do
      [ "$prev" = "--name" ] && name=$a
      prev=$a
    done
    [ -n "$name" ] && touch "$state/containers/$name"
    while [ "$1" != "fake-image" ]; do shift; done
    shift
    # $1 is claude
    shift
    exec sh "$here/fake-claude.sh" "$@"
    ;;
esac
exit 1
