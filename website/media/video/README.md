# symcc software factory video

A Remotion (React) project that draws the explainer video from the script in
`website/media/docs-video/software-factory-script.md`. 10 scenes, 166 seconds (2 minutes 46), 1920x1080 at 30 fps.

## Set up

    cd website/media/video
    npm ci

## Preview

    npx remotion studio

## Render

    npx remotion render SoftwareFactory out/symcc-software-factory.mp4

(or `npm run render`). The file is written to `website/media/video/out/`, which git ignores.

One frame from the middle of every scene, as PNG files in `out/stills/`:

    sh scripts/stills.sh

Type check:

    npx tsc --noEmit

## Where things are

- `src/scenes.tsx`: the 10 scenes. Each has its heading and seconds (the narration is in `src/narration.json`) and a drawing.
- `src/kit.tsx`: the shared pieces (fade-in, boxes, lines that draw themselves, moving cards, subtitles).
- `src/icons.tsx`: the thin-line icons, built once (person, chat, crown, board, wrench, checker, binoculars, eye, clock, file, gate, question, note, tick, cross, folder, tests, merge).
- `src/theme.ts`: colours (charcoal background, red for problems, green for fixes) and fonts.

The narration shows as subtitles at the bottom. If you change a scene's seconds, the video length follows.

## Narration audio

The voice is the free edge-tts voice `en-US-AndrewNeural` (no API key). The narration text lives in
one place, `src/narration.json` (voice name, and each scene's text and clip length). The subtitles
and the voice both read it, so they can't drift apart. Each clip plays 0.5 s into its scene, and a
scene lasts at least its clip plus 2 s (or its drawn length, if longer).

To make the voice again (after changing a text, or the voice name in the JSON):

    sh scripts/voice.sh

It installs edge-tts into `/tmp/edge-tts-venv` if needed, writes `public/voice/scene-N.mp3`, and
stores each clip's length (from ffprobe) in `src/narration.json`. Commit the mp3s and the JSON.
Note that edge-tts sends the narration text to Microsoft's speech service.
