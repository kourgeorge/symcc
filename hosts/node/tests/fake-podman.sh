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
  info) [ -e "$state/info.fail" ] && exit 1; exit 0 ;;
  ps)
    # ps -aq --filter label=K=V: the containers whose saved arguments hold that label (a container file holds its run arguments)
    want=
    prev=
    for a in "$@"; do
      [ "$prev" = "--filter" ] && want=${a#label=}
      prev=$a
    done
    for c in $(ls "$state/containers"); do
      if [ -z "$want" ] || grep -qxF -- "$want" "$state/containers/$c"; then echo "$c"; fi
    done
    exit 0
    ;;
  rm)
    shift
    for a in "$@"; do
      case "$a" in -f) ;; *) echo "$a" >> "$state/rm.log"; rm -f "$state/containers/$a" ;; esac
    done
    exit 0
    ;;
  run)
    shift
    # run.fail: the program itself errors, as podman does when it can't start a container
    if [ -e "$state/run.fail" ]; then echo "Error: podman could not start the container: no space left" >&2; exit 125; fi
    # T-1526: the image check (`run --rm -i <image> sh -s`): the script runs with only the tools in $state/imgbin (the fake image's
    # PATH) and HOME=$state/home; it is counted in check.count
    case "$*" in
      *" sh -s")
        echo x >> "$state/check.count"
        cat > "$state/check.script"
        # no imgbin: a good image (the other tests don't care about the check)
        if [ ! -d "$state/imgbin" ]; then echo done; exit 0; fi
        mkdir -p "$state/home"
        exec env -i PATH="$state/imgbin" HOME="$state/home" /bin/sh "$state/check.script"
        ;;
    esac
    for a in "$@"; do printf '%s\n' "$a"; done > "$state/run.args"
    name=
    prev=
    for a in "$@"; do
      [ "$prev" = "--name" ] && name=$a
      prev=$a
    done
    if [ -n "$name" ]; then
      prev=
      for a in "$@"; do
        [ "$prev" = "--label" ] && echo "$a" >> "$state/containers/$name"
        prev=$a
      done
      touch "$state/containers/$name"
    fi
    while [ "$1" != "fake-image" ]; do shift; done
    shift
    # $1 is claude
    shift
    exec sh "$here/fake-claude.sh" "$@"
    ;;
esac
exit 1
