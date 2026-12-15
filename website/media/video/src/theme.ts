import { loadFont as loadHeading } from "@remotion/google-fonts/BarlowCondensed";
import { loadFont as loadBody } from "@remotion/google-fonts/Inter";

export const BG = "#15171a";
export const BOX = "#1c1f24";
export const LINE = "#6b7380";
export const TEXT = "#c9ced6";
export const BRIGHT = "#eef0f3";
export const RED = "#e5484d";
export const GREEN = "#3dd68c";

export const FPS = 30;
export const WIDTH = 1920;
export const HEIGHT = 1080;

const heading = loadHeading("normal", { weights: ["600"], subsets: ["latin"] });
const body = loadBody("normal", { weights: ["400", "500"], subsets: ["latin"] });

export const HEADING_FONT = heading.fontFamily;
export const BODY_FONT = body.fontFamily;
