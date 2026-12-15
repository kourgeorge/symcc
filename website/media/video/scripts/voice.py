# Makes one mp3 per scene from src/narration.json and stores each clip's length in it.
# Run through voice.sh (it sets up edge-tts).
import json, os, subprocess, sys

here = os.path.dirname(os.path.abspath(__file__))
root = os.path.dirname(here)
path = os.path.join(root, "src", "narration.json")
edge = sys.argv[1]
data = json.load(open(path))
out = os.path.join(root, "public", "voice")
os.makedirs(out, exist_ok=True)
for i, s in enumerate(data["scenes"], 1):
    mp3 = os.path.join(out, "scene-%d.mp3" % i)
    subprocess.run([edge, "--voice", data["voice"], "--text", s["text"], "--write-media", mp3], check=True)
    d = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp3],
        check=True, capture_output=True, text=True,
    ).stdout.strip()
    s["clip"] = round(float(d), 2)
    print("scene %d: %.2f s" % (i, s["clip"]))
with open(path, "w") as f:
    json.dump(data, f, indent=2)
    f.write("\n")
