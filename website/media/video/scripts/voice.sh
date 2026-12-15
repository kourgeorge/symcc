#!/bin/sh
# Makes the narration clips: public/voice/scene-N.mp3, from src/narration.json.
# Run it from anywhere. Needs python3 and ffprobe.
# edge-tts is installed into /tmp/edge-tts-venv (outside the repo).
# edge-tts sends the narration text to Microsoft's speech service (no API key).
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
VENV=${EDGE_TTS_VENV:-/tmp/edge-tts-venv}
if [ ! -x "$VENV/bin/edge-tts" ]; then
  python3 -m venv "$VENV"
  "$VENV/bin/pip" install -q edge-tts
fi
"$VENV/bin/python" -I "$HERE/voice.py" "$VENV/bin/edge-tts"
