import { createCanvas } from "@napi-rs/canvas";
import { mulberry32, randInt, seedToInt } from "./prng.js";
import { drawBackground, drawNoise, jigsawPath } from "./noise.js";

export interface SliderScene {
  backgroundPng: Buffer;
  piecePng: Buffer;
  width: number;
  height: number;
  pieceSize: number;
  pieceY: number;
  /** The secret answer — caller stores in the encrypted ticket only. */
  gapX: number;
}

const PIECE = 48;

/**
 * Pure function of `seed`: same seed -> same scene (and same gapX).
 * The gap is visually present but its coordinate is not in any URL.
 */
export function renderSlider(seedHex: string, width = 320, height = 160): SliderScene {
  const rng = mulberry32(seedToInt(seedHex));
  const gapX = randInt(rng, 64, width - PIECE - 16);
  const gapY = randInt(rng, 40, height - PIECE - 12);

  // background canvas with the gap cut out
  const bgCanvas = createCanvas(width, height);
  const bg = bgCanvas.getContext("2d");
  drawBackground(bg, width, height, rng);

  // gap: darken + inner shadow
  jigsawPath(bg, gapX, gapY, PIECE);
  bg.save();
  bg.clip();
  bg.fillStyle = "rgba(0,0,0,0.55)";
  bg.fillRect(gapX - 2, gapY - 2, PIECE + 4, PIECE + 4);
  bg.restore();
  // gap edge
  jigsawPath(bg, gapX, gapY, PIECE);
  bg.strokeStyle = "rgba(0,0,0,0.8)";
  bg.lineWidth = 2;
  bg.stroke();
  drawNoise(bg, width, height, rng, 0.07);

  // piece source: re-draw the same background but clip to the piece at origin,
  // then offset draw so the piece is lifted above the gap line.
  const pieceCanvas = createCanvas(PIECE + 8, PIECE + 8);
  const pc = pieceCanvas.getContext("2d");
  const offX = 4;
  const offY = 4;
  pc.save();
  jigsawPath(pc, offX, offY, PIECE);
  pc.clip();
  // copy region from the background (the area the piece belongs to)
  pc.drawImage(bgCanvas, gapX - offX, gapY - offY);
  pc.restore();
  jigsawPath(pc, offX, offY, PIECE);
  pc.strokeStyle = "rgba(255,255,255,0.9)";
  pc.lineWidth = 2;
  pc.stroke();
  // drop shadow approximation
  pc.shadowColor = "rgba(0,0,0,0.5)";
  pc.shadowBlur = 4;

  return {
    backgroundPng: bgCanvas.toBuffer("image/png"),
    piecePng: pieceCanvas.toBuffer("image/png"),
    width,
    height,
    pieceSize: PIECE,
    pieceY: gapY,
    gapX,
  };
}
