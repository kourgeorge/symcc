# symcc software factory video

A Remotion (React) project that draws the explainer video from the script in
`docs/video/software-factory-script.md`. 10 scenes, 163 seconds (2 minutes 43), 1920x1080 at 30 fps.

## Set up

    cd video
    npm ci

## Preview

    npx remotion studio

## Render

    npx remotion render SoftwareFactory out/symcc-software-factory.mp4

(or `npm run render`). The file is written to `video/out/`, which git ignores.

One frame from the middle of every scene, as PNG files in `out/stills/`:

    sh scripts/stills.sh

Type check:

    npx tsc --noEmit

## Where things are

- `src/scenes.tsx`: the 10 scenes. Each has its heading, narration and seconds (copied from the script) and a drawing.
- `src/kit.tsx`: the shared pieces (fade-in, boxes, lines that draw themselves, moving cards, subtitles).
- `src/icons.tsx`: the thin-line icons, built once (person, chat, crown, board, wrench, checker, binoculars, eye, clock, file, gate, question, note, tick, cross, folder, tests, merge).
- `src/theme.ts`: colours (charcoal background, red for problems, green for fixes) and fonts.

The narration shows as subtitles at the bottom. If you change a scene's seconds, the video length follows.

## Narration audio

There is no voice yet. Put the recording in `video/public/` (for example `narration.mp3`) and set
`NARRATION_AUDIO = "narration.mp3"` in `src/audio.ts`. It then plays from the first frame. The
recording should be about as long as the video (163 seconds); the subtitles stay in step with the
scene lengths, so time the recording to the scenes in `src/scenes.tsx`.
