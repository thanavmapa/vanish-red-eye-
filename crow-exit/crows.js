// crows.js: draws the crows, the feathers and the red sky.
// Everything is made with canvas shapes, so the project needs no image files.

const SPRITE = 256;      // size of one crow picture in pixels
const FLAP_FRAMES = 12;  // pictures in one wing flap

// Crows look lilac-grey in a lit room and almost black against the red sky.
const PALETTES = {
  room: { fill: "#4b4860", light: "#77738f", line: "#211e2e" },
  sky: { fill: "#17101b", light: "#33202f", line: "#050305" },
};

function makeCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

// One long feather that starts at (0, 0) and points along +x.
function featherPath(ctx, length, width) {
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(length * 0.55, -width, length, 0);
  ctx.quadraticCurveTo(length * 0.55, width * 0.8, 0, 0);
  ctx.closePath();
}

// A fan of feathers. `flap` goes from 1 (wing up) to -1 (wing down).
function drawWing(ctx, x, y, flap, size, from, to, colors) {
  ctx.save();
  ctx.translate(x, y);
  // Never let the wing become perfectly flat, or it would disappear.
  ctx.scale(1, Math.abs(flap) < 0.16 ? 0.16 * (flap < 0 ? -1 : 1) : flap);

  for (const layer of [
    { count: 11, length: size, width: size * 0.1, color: colors.fill },
    { count: 8, length: size * 0.52, width: size * 0.1, color: colors.light },
  ]) {
    for (let i = layer.count - 1; i >= 0; i--) {
      const t = i / (layer.count - 1);
      ctx.save();
      ctx.rotate(from + (to - from) * t);
      featherPath(ctx, layer.length * (1 - 0.5 * t * t), layer.width);
      ctx.fillStyle = layer.color;
      ctx.fill();
      ctx.strokeStyle = colors.line;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    }
  }
  ctx.restore();
}

// Crow seen from the side, flying to the right.
function drawSideCrow(ctx, flap, colors) {
  const rad = Math.PI / 180;
  drawWing(ctx, 142, 122, flap * 0.85, 98, -62 * rad, -150 * rad, colors);

  // Tail
  for (let i = -2; i <= 2; i++) {
    ctx.save();
    ctx.translate(88, 131);
    ctx.rotate(Math.PI + i * 0.11);
    featherPath(ctx, 70, 9);
    ctx.fillStyle = colors.fill;
    ctx.fill();
    ctx.strokeStyle = colors.line;
    ctx.stroke();
    ctx.restore();
  }

  // Body, head and beak in one outline
  ctx.beginPath();
  ctx.moveTo(70, 130);
  ctx.quadraticCurveTo(120, 104, 172, 113);
  ctx.quadraticCurveTo(190, 101, 206, 113);
  ctx.lineTo(240, 124);
  ctx.lineTo(207, 126);
  ctx.quadraticCurveTo(190, 142, 160, 146);
  ctx.quadraticCurveTo(110, 152, 70, 130);
  ctx.fillStyle = colors.fill;
  ctx.fill();
  ctx.strokeStyle = colors.line;
  ctx.lineWidth = 2;
  ctx.stroke();

  drawWing(ctx, 150, 126, flap, 116, -72 * rad, -172 * rad, colors);

  ctx.fillStyle = "#c9c4d8";
  ctx.beginPath();
  ctx.arc(198, 115, 2.4, 0, Math.PI * 2);
  ctx.fill();
}

// Crow seen from the front, with both wings spread.
function drawFrontCrow(ctx, flap, colors) {
  const rad = Math.PI / 180;
  for (const side of [1, -1]) {
    ctx.save();
    ctx.translate(128, 124);
    ctx.scale(side, 1);
    drawWing(ctx, 8, 0, flap, 118, -28 * rad, 48 * rad, colors);
    ctx.restore();
  }
  ctx.beginPath();
  ctx.ellipse(128, 132, 15, 27, 0, 0, Math.PI * 2);
  ctx.fillStyle = colors.fill;
  ctx.fill();
  ctx.strokeStyle = colors.line;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(121, 112);
  ctx.lineTo(128, 130);
  ctx.lineTo(135, 112);
  ctx.closePath();
  ctx.fillStyle = colors.line;
  ctx.fill();
}

// Draw every wing position once. Later we only copy these pictures,
// which is much faster than redrawing hundreds of feathers per frame.
function makeCrowSprites() {
  const sprites = {};
  for (const [name, colors] of Object.entries(PALETTES)) {
    sprites[name] = [drawSideCrow, drawFrontCrow].map((draw) => {
      const frames = [];
      for (let i = 0; i < FLAP_FRAMES; i++) {
        const canvas = makeCanvas(SPRITE, SPRITE);
        draw(canvas.getContext("2d"), Math.cos((i / FLAP_FRAMES) * Math.PI * 2), colors);
        frames.push(canvas);
      }
      return frames;
    });
  }
  return sprites;
}

// Smooth random noise from 0 to 1. It gives the clouds and the ragged edges.
function makeNoise(width, height, cell) {
  const out = new Float32Array(width * height);
  let total = 0;
  for (let octave = 0, size = cell, power = 1; octave < 4; octave++, size /= 2, power /= 2) {
    const cols = Math.ceil(width / size) + 2;
    const rows = Math.ceil(height / size) + 2;
    const grid = Float32Array.from({ length: cols * rows }, Math.random);
    total += power;
    for (let y = 0; y < height; y++) {
      const gy = Math.floor(y / size);
      const fy = smooth(0, 1, y / size - gy);
      for (let x = 0; x < width; x++) {
        const gx = Math.floor(x / size);
        const fx = smooth(0, 1, x / size - gx);
        const i = gy * cols + gx;
        const top = grid[i] + (grid[i + 1] - grid[i]) * fx;
        const bottom = grid[i + cols] + (grid[i + cols + 1] - grid[i + cols]) * fx;
        out[y * width + x] += (top + (bottom - top) * fy) * power;
      }
    }
  }
  // Stretch to the full 0 to 1 range.
  let min = Infinity, max = -Infinity;
  for (const v of out) { min = Math.min(min, v); max = Math.max(max, v); }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - min) / (max - min);
  return out;
}

// 0 below `from`, 1 above `to`, and a smooth curve between them.
function smooth(from, to, value) {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

// Dark clouds on a see-through picture, wider than the screen so they can drift.
function makeClouds(width, height) {
  const w = Math.round(width / 3), h = Math.round(height / 3);
  const noise = makeNoise(w, h, 64);
  const small = makeCanvas(w, h);
  const ctx = small.getContext("2d");
  const image = ctx.createImageData(w, h);
  for (let i = 0; i < noise.length; i++) {
    image.data[i * 4] = 70;
    image.data[i * 4 + 2] = 14;
    image.data[i * 4 + 3] = 235 * smooth(0.57, 0.61, noise[i]);
  }
  ctx.putImageData(image, 0, 0);
  return small;
}
