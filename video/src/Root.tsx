import React from "react";
import { Audio, Composition, Sequence, staticFile } from "remotion";
import { NARRATION_AUDIO } from "./audio";
import { Scene, SCENES, TOTAL_SECONDS } from "./scenes";
import { FPS, HEIGHT, WIDTH } from "./theme";

const SoftwareFactory: React.FC = () => {
  let from = 0;
  return (
    <>
      {NARRATION_AUDIO ? <Audio src={staticFile(NARRATION_AUDIO)} /> : null}
      {SCENES.map((def) => {
        const start = from;
        from += def.seconds * FPS;
        return (
          <Sequence key={def.id} name={def.id} from={start} durationInFrames={def.seconds * FPS}>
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
