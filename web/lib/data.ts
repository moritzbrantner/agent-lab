import exported from "../data/site.json";
import type { Site } from "./site";

/** Only pages import this. Each hands its visitors the part it shows. */
export const site = exported as unknown as Site;
