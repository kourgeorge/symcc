#!/bin/sh
# Renders one frame from the middle of each scene into out/stills/.
# Scene starts (seconds) and lengths come from src/scenes.tsx.
set -e
mkdir -p out/stills
n=1
start=0
for len in 12 14 16 18 20 15 16 16 20 16; do
  frame=$(( (start + len / 2) * 30 ))
  npx remotion still SoftwareFactory "out/stills/scene-$n.png" --frame=$frame
  start=$((start + len))
  n=$((n + 1))
done
