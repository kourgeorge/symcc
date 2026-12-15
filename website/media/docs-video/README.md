# symcc video

`symcc.mp4` (the full video, 78 seconds, 1280x720, no sound) and `symcc.gif` (a 20-second
preview shown on the How it works page, `website/guide/how-it-works.md`) are made by `make_video.py`. To rebuild them,
run `python3 website/media/docs-video/make_video.py` from the project folder. It needs Python 3 with
Pillow (`pip install Pillow`), ffmpeg (on your PATH, or set `FFMPEG=/path/to/ffmpeg`) and
the macOS fonts Helvetica Neue and Menlo (on other systems, point `FONT_SANS` and
`FONT_MONO` at a sans-serif and a monospace `.ttf`). The script draws every frame itself
in the colors of `docs/logo.svg`, `docs/demo.svg` and `docs/architecture.svg`; to change
the story, edit the scene functions and the `SCENES` list. Use
`python3 website/media/docs-video/make_video.py --frame 40` to save just the frame at 40 seconds to
`/tmp` and check it before building the whole video.

## YouTube video with a voice

`make_youtube_video.py` builds the narrated explainer for YouTube (about 1 minute 50
seconds, 1920x1080, 30 fps, H.264 video with AAC sound). It reads the words from
`narration.md`, so change the story there. Each scene lasts as long as its spoken words,
plus a short pause. The sound is turned up to about -14 LUFS (as loud as most YouTube videos, peaks under -1 dBTP).

What you need, once:

    python3 -m venv ~/.cache/symcc-video/venv
    ~/.cache/symcc-video/venv/bin/pip install kokoro-onnx Pillow

plus ffmpeg and the fonts listed above. The voice is [Kokoro](https://github.com/thewh1teagle/kokoro-onnx):
free, open source, and it runs on your own computer. The first run downloads its model
files (about 350 MB) to `~/.cache/symcc-video`, outside the project, so they are never
committed. Spoken clips are kept there too, so later runs are quick.

Run it from the project folder:

    ~/.cache/symcc-video/venv/bin/python website/media/docs-video/make_youtube_video.py

It writes `website/media/docs-video/out/symcc_youtube.mp4` (not committed: `out/` is in `.gitignore`),
`website/media/docs-video/symcc_youtube.srt` (subtitles to upload with the video) and
`website/media/docs-video/symcc_youtube_thumbnail.png` (1280x720). Useful checks before a full build:
`--frame 40` saves the frame at 40 seconds to `/tmp`, `--clip 2` saves scene 2's sound to
`/tmp` so you can listen to it, `--times` prints when each scene starts, and
`--thumbnail` makes only the thumbnail.

To change the voice, set `VOICE`, for example
`VOICE=am_michael ~/.cache/symcc-video/venv/bin/python website/media/docs-video/make_youtube_video.py`
(the default is `af_heart`; others include `am_michael`, `af_bella`, `bf_emma` and
`bm_george`). `SPEED` changes how fast it speaks (default `0.9`). The voice says the
name "symcc" the way `SPOKEN_NAME` spells it (default `"sim see see"`); the screen and the
subtitles still show "symcc".

## Short video: scouts, the owner and the pipeline

`make_scouts_video.py` builds a vertical short (about 73 seconds, 1080x1920, 30 fps,
H.264 with AAC sound) drawn like an illuminated manuscript: parchment, painted vine
borders, blackletter headings, pinned notes with red ink stamps and threads, and a small
brass robot. It shows how scouts and the owner turn problems into tasks, how a task goes
through the pipeline, what a task holds, how the lead orders tasks and keeps each change
traceable, and the holes that closed, with real tasks and numbers from this project's
board. The words are in `scouts_narration.md` (each scene has Narration, On screen and
Caption; the Caption line names the word shown in red). It shares the voice, timing,
loudness, subtitles and encoding with `make_youtube_video.py`, so it needs the same setup
as above, plus the macOS fonts Hoefler Text and Menlo. The blackletter font
(UnifrakturMaguntia, SIL Open Font License) is downloaded once to
`~/.cache/symcc-video/fonts`; without it the headings use Hoefler Text.

    ~/.cache/symcc-video/venv/bin/python website/media/docs-video/make_scouts_video.py

It writes `website/media/docs-video/out/symcc_scouts.mp4` (not committed), `website/media/docs-video/symcc_scouts.srt`
and `website/media/docs-video/symcc_scouts_thumbnail.png` (1080x1920). The same checks work: `--times`
(also counts the words), `--frame 12`, `--clip 2` and `--thumbnail`. `SPEED` defaults to
`1.0` here.

## Second short: many hands, the holes, and the scouts

`make_organization_video.py` builds a second vertical short in the same manuscript look, voice
and captions (about 71 seconds, 178 spoken words, 8 scenes, 1080x1920). It tells the
multi-agent story first: one agent makes you wait; the owner asks the lead for a feature
(the "investigation tasks" request, T-253); the lead splits it into T-253, T-257 and T-258
tied with red threads; three workers build side by side, each in its own copy, and T-256
fails its tests six times before it passes on try 7. Then every change leaves holes:
scouts find them (T-263 by test-gaps, T-264 by gaps-bot, and T-266 by recent-changes,
a hole left by T-264's own fix), workers close them, and T-264's page shows where its
change came from. All tasks and numbers are from this project's own board. The words
are in `organization_narration.md`. It needs the same setup as above, and draws with the pieces
of `make_scouts_video.py` (only its scenes and thumbnail are new).

    ~/.cache/symcc-video/venv/bin/python website/media/docs-video/make_organization_video.py

It writes `website/media/docs-video/out/symcc_organization.mp4` (not committed), `website/media/docs-video/symcc_organization.srt`
and `website/media/docs-video/symcc_organization_thumbnail.png`. The same checks work: `--times`, `--frame 12`,
`--clip 2` and `--thumbnail`.

## Steering recording (real, not drawn)

`steering/` holds a real recording of steering a running worker: `steering.mp4` (71 seconds,
1280x720), `steering.gif` (a 20-second preview), and three stills (the lead's "sent to its running
worker" reply, the note arriving in the worker's own view, and the task timeline's `lead steered
the worker` line). Unlike the other videos here, nothing is drawn: it is real Claude Code with
this plugin (`claude --plugin-dir`, project settings only) in a throwaway demo repo (a tiny Python
`todo.py` with a pytest test that sleeps 25 seconds, so the worker runs long enough to steer),
run inside tmux at a fixed 120x34. The pane was snapshotted about 8 times a second with
`tmux capture-pane -e -p -N`; `-N` keeps the trailing spaces and their colors, which is what keeps
the board panel's light background solid (without it the empty ends of lines and the empty lines
turn black). The snapshots were drawn with Pillow (Menlo) and joined with ffmpeg: every row is
padded to the full 120 cells and a padded cell only gets a background when tmux reported one; no
color is made up. Long waits are sped up (the "faster" label shows when), and the four captions are
only an overlay in a strip under the terminal; the terminal text is never changed. At one point the
worker asks to approve a command; that is real and was approved by hand. The recording script is
not kept in the repo: Claude's replies differ on every run, so a rebuild would not give the same video.
