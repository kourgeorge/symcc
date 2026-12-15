import React from "react";
import { Audio, Composition, Sequence, staticFile } from "remotion";
import { Scene, SCENES, TOTAL_SECONDS, VOICE_START } from "./scenes";
import { FPS, HEIGHT, WIDTH } from "./theme";

const SoftwareFactory: React.FC = () => {
  let from = 0;
  return (
    <>
      {SCENES.map((def, i) => {
        const start = from;
        from += def.seconds * FPS;
        return (
          <Sequence key={def.id} name={def.id} from={start} durationInFrames={def.seconds * FPS}>
            <Sequence from={Math.round(VOICE_START * FPS)}>
              <Audio src={staticFile(`voice/scene-${i + 1}.mp3`)} />
            </Sequence>
            <Scene def={def} />
          </Sequence>
        );
      })}
    </>
  );
};

export const Root: React.FC = () => (
  <Composition
    id="SoftwareFactory"
    component={SoftwareFactory}
    durationInFrames={TOTAL_SECONDS * FPS}
    fps={FPS}
    width={WIDTH}
    height={HEIGHT}
  />
);
