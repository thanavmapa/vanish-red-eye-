// script.js: camera, hand sign detection and the vanish / return animation.

const MEDIAPIPE = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0";
const MODELS = "https://storage.googleapis.com/mediapipe-models";

const W = 1280, H = 720;     // size of the picture we draw
const MW = 256, MH = 144;    // size of the masks (small = fast)

// When each part happens, in seconds after the effect starts.
const VANISH = { skyIn: [0.8, 1.4], body: [1.6, 2.9], burst: 3.0, skyOut: [3.05, 4.0], end: 5.2 };
const RETURN = { skyIn: [0.9, 1.6], body: [2.0, 3.0], burst: 2.6, skyOut: [3.5, 4.3], end: 4.9 };

const $ = (id) => document.getElementById(id);
const view = $("view").getContext("2d");
const video = document.createElement("video");
video.muted = true;
video.playsInline = true;

// Hidden canvases that we combine into the final picture.
const layer = (w, h) => makeCanvas(w, h).getContext("2d", { willReadFrequently: w === MW });
const frame = layer(W, H);      // the current camera picture, mirrored
const room = layer(W, H);       // the empty room without you
const person = layer(W, H);     // only you, cut out
const sky = layer(W, H);        // red sky
const bodyMask = layer(MW, MH); // which pixels of you are visible
const skyMask = layer(MW, MH);  // which pixels of the sky are visible

const sprites = makeCrowSprites();
const clouds = makeClouds(W * 1.5, H);
const noise = makeNoise(MW, MH, 34);

let handModel, faceModel, bodyModel;
let personMap = new Float32Array(MW * MH); // 1 = person, 0 = background
let face = null;                           // face points from MediaPipe
let roomSaved = false;                     // true after we saw the room empty

let state = "off"; // off, idle, vanish, gone, return
let stateStart = 0;
let crows = [], feathers = [];

// ---------- Setup ----------

$("start").addEventListener("click", start);

async function start() {
  $("start").disabled = true;
  try {
    say("Asking for your camera…");
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: W }, height: { ideal: H } },
    });
    video.srcObject = stream;
    await video.play();
  } catch (error) {
    $("start").disabled = false;
    say(error.name === "NotAllowedError"
      ? "Camera access is blocked. Allow it in the address bar, then try again."
      : "I couldn't open the camera. Close other apps that are using it, then try again.", true);
    return;
  }
  try {
    say("Loading the hand, face and body models. The first time takes a few seconds…");
    await loadModels();
  } catch (error) {
    console.error(error);
    video.srcObject.getTracks().forEach((track) => track.stop());
    $("start").disabled = false;
    say("The models didn't load. Check your internet connection, then try again.", true);
    return;
  }
  $("start").hidden = true;
  $("trigger").disabled = false;
  setState("idle");
  requestAnimationFrame(loop);
}

async function loadModels() {
  const { FilesetResolver, HandLandmarker, FaceLandmarker, ImageSegmenter } =
    await import(`${MEDIAPIPE}/vision_bundle.mjs`);
  const files = await FilesetResolver.forVisionTasks(`${MEDIAPIPE}/wasm`);

  // Try the graphics card first and fall back to the processor.
  const create = async (Model, path, options) => {
    const make = (delegate) => Model.createFromOptions(files, {
      baseOptions: { modelAssetPath: `${MODELS}/${path}`, delegate },
      runningMode: "VIDEO",
      ...options,
    });
    try { return await make("GPU"); } catch { return make("CPU"); }
  };

  handModel = await create(HandLandmarker, "hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task", { numHands: 2 });
  faceModel = await create(FaceLandmarker, "face_landmarker/face_landmarker/float16/1/face_landmarker.task", { numFaces: 1 });
  bodyModel = await create(ImageSegmenter, "image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite",
    { outputConfidenceMasks: true, outputCategoryMask: false });
}

function say(text, isError = false) {
  if ($("message").textContent !== text) $("message").textContent = text;
  $("message").classList.toggle("error", isError);
}

// ---------- Main loop ----------

let lastHands = 0, lastBody = 0;

function loop(now) {
  grabFrame();
  const t = (now - stateStart) / 1000;
  const animating = state === "vanish" || state === "return";

  // Find your body often during the effect, and rarely while we wait.
  if (now - lastBody > (animating ? 30 : 200)) {
    lastBody = now;
    findBody(now);
    if (state === "idle") learnRoom(now);
  }
  if (animating) findFace(now);
  if (!animating && now - lastHands > 100) {
    lastHands = now;
    checkSign(now);
  }

  if (state === "vanish" && t > VANISH.end) setState("gone", now);
  else if (state === "return" && t > RETURN.end) setState("idle", now);
  else if (state === "gone" && t > 2 && $("returnMode").value === "auto") setState("return", now);

  draw(now);
  requestAnimationFrame(loop);
}

function setState(next, now = performance.now()) {
  state = next;
  stateStart = now;
  if (next === "vanish" || next === "return") {
    if (next === "vanish" && !roomSaved) fillRoomHoles();
    makeFlock(next);
  }
  // Hands must come down before the sign can work again.
  signNeedsRelease = true;
  signSince = 0;
}

// Copy the camera into `frame`, mirrored and cropped to 16:9.
function grabFrame() {
  const scale = Math.max(W / video.videoWidth, H / video.videoHeight);
  const w = video.videoWidth * scale, h = video.videoHeight * scale;
  frame.setTransform(-1, 0, 0, 1, W, 0);
  frame.drawImage(video, (W - w) / 2, (H - h) / 2, w, h);
}

// ---------- Hand sign ----------

let signSince = 0, signNeedsRelease = false;

function checkSign(now) {
  const hands = handModel.detectForVideo(frame.canvas, now).landmarks;
  const sign = hands.length > 0 && findFace(now) ? readSign(hands, face) : 0;

  if (!sign) {
    signSince = 0;
    signNeedsRelease = false;
  } else if (!signNeedsRelease) {
    signSince ||= now;
    // `sign` is how long you must hold it.
    if (now - signSince > sign) toggle();
  }

  if (state === "gone") {
    say($("returnMode").value === "auto" ? "Gone." : "Gone. Make the sign again or press Space to come back.");
  } else if (state === "idle") {
    say(roomSaved
      ? "Ready. Press your hands together in front of your mouth."
      : "Step out of the picture for 2 seconds so I can save your empty room.");
  }
}

// Returns the hold time in milliseconds, or 0 when this is not the sign.
function readSign(hands, face) {
  const distance = (a, b) => Math.hypot((a.x - b.x) * W, (a.y - b.y) * H);
  const mouth = face[13];
  const faceHeight = distance(face[10], face[152]);

  const raised = hands.filter((hand) => {
    const wrist = hand[0], indexTip = hand[8];
    const pointsUp = (wrist.y - indexTip.y) * H > faceHeight * 0.3;
    return pointsUp && distance(indexTip, mouth) < faceHeight * 0.55;
  });

  if (raised.length === 2 && distance(raised[0][8], raised[1][8]) < faceHeight * 0.35) return 400;

  // Hands pressed together often look like one hand to the model.
  // Accept that too, but ask for a longer hold with a straight index finger.
  if (raised.length === 1) {
    const [, , , , , knuckle, joint, , tip] = raised[0];
    if (tip.y < joint.y && joint.y < knuckle.y) return 900;
  }
  return 0;
}

function toggle() {
  if (state === "idle") setState("vanish");
  else if (state === "gone") setState("return");
}

// ---------- Face, body and room ----------

function findFace(now) {
  const found = faceModel.detectForVideo(frame.canvas, now).faceLandmarks[0];
  if (found) face = found;
  return Boolean(found);
}

function findBody(now) {
  bodyModel.segmentForVideo(frame.canvas, now, (result) => {
    const mask = result.confidenceMasks[result.confidenceMasks.length - 1];
    const data = mask.getAsFloat32Array();
    for (let y = 0; y < MH; y++) {
      const row = Math.floor((y * mask.height) / MH) * mask.width;
      for (let x = 0; x < MW; x++) {
        personMap[y * MW + x] = data[row + Math.floor((x * mask.width) / MW)];
      }
    }
  });
}

let emptySince = 0;

// To make you disappear we need a picture of the room without you.
function learnRoom(now) {
  let count = 0;
  for (const p of personMap) if (p > 0.5) count++;

  if (count < personMap.length * 0.01) {
    emptySince ||= now;
    if (now - emptySince > 1000) {
      room.globalCompositeOperation = "source-over";
      room.drawImage(frame.canvas, 0, 0);
      roomSaved = true;
    }
    return;
  }
  emptySince = 0;

  // Until we get an empty picture, collect the parts you are not covering.
  if (!roomSaved) {
    paintMask(bodyMask, (i) => 1 - smooth(0.02, 0.15, personMap[i]));
    person.globalCompositeOperation = "copy";
    person.drawImage(frame.canvas, 0, 0);
    person.globalCompositeOperation = "destination-in";
    person.drawImage(bodyMask.canvas, 0, 0, W, H);
    room.globalCompositeOperation = "source-over";
    room.drawImage(person.canvas, 0, 0);
  }
}

// No empty picture yet: fill the hole behind you with blurred nearby colours.
function fillRoomHoles() {
  room.globalCompositeOperation = "destination-over";
  for (const size of [64, 32, 16, 8, 4, 2]) {
    const small = makeCanvas(size, Math.max(1, Math.round((size * 9) / 16)));
    small.getContext("2d").drawImage(room.canvas, 0, 0, small.width, small.height);
    for (let i = 0; i < 3; i++) room.drawImage(small, 0, 0, W, H);
  }
}

// Fill a small canvas with see-through values from `alphaAt(pixel index)`.
function paintMask(ctx, alphaAt) {
  const image = ctx.createImageData(MW, MH);
  for (let i = 0; i < MW * MH; i++) image.data[i * 4 + 3] = 255 * alphaAt(i);
  ctx.putImageData(image, 0, 0);
}

// ---------- Flock ----------

const random = (min, max) => min + Math.random() * (max - min);

function facePoint() {
  return face ? { x: face[1].x * W, y: face[1].y * H } : { x: W / 2, y: H * 0.4 };
}

// Every crow gets a home on your body, a time to arrive and a time to leave.
function makeFlock(kind) {
  const spots = [];
  personMap.forEach((p, i) => {
    if (p > 0.5) spots.push({ x: ((i % MW) / MW) * W, y: (Math.floor(i / MW) / MH) * H });
  });
  const pickSpot = () => spots.length > 200
    ? spots[Math.floor(Math.random() * spots.length)]
    : { x: W / 2 + random(-220, 220), y: random(H * 0.2, H) };

  const times = kind === "vanish" ? VANISH : RETURN;

  crows = Array.from({ length: 150 }, (_, i) => {
    const home = pickSpot();
    const side = Math.random() < 0.5 ? -1 : 1;
    const outAngle = Math.atan2(home.y - H * 0.75, home.x - W / 2) + random(-0.5, 0.5);
    return {
      home,
      from: { x: side < 0 ? random(-500, -150) : W + random(150, 500), y: random(-100, H + 200) },
      arrive: kind === "vanish" ? random(1.5, 2.8) : random(0.7, 1.9),
      // Half of the crows appear straight out of your body.
      hatches: kind === "vanish" && i % 2 === 0,
      leave: kind === "vanish" ? times.burst + random(0, 0.3) : random(...times.body),
      // On the way back most crows melt into your body.
      melts: kind === "return" && i % 4 !== 0,
      out: { x: Math.cos(outAngle), y: Math.sin(outAngle) - 0.35 },
      speed: random(500, 1100),
      size: i % 12 === 0 ? random(230, 330) : random(80, 190),
      look: Math.random() < 0.6 ? 0 : 1,
      flap: random(2.5, 4.5),
      phase: random(0, 1),
      wobble: random(8, 30),
    };
  });

  if (kind === "return") {
    // One big crow crosses close to the camera first.
    Object.assign(crows[0], {
      from: { x: -300, y: H * 0.3 }, home: { x: W * 0.72, y: H * 0.45 },
      arrive: 1.1, leave: 1.15, melts: false, out: { x: 1, y: -0.3 }, size: 620, look: 0, flap: 2,
    });
  }

  feathers = Array.from({ length: 70 }, () => ({
    ...pickSpot(),
    born: times.burst + random(0, 0.5),
    vx: random(-170, 170), vy: random(-190, 30),
    angle: random(0, 6.3), spin: random(-2.5, 2.5), length: random(22, 58),
  }));
}

// Where a crow is at time t, or null when it is not on screen.
function crowAt(crow, t) {
  const FLIGHT = 0.85;
  let { x, y } = crow.home;
  let scale = 1;

  if (t < crow.arrive) {
    const p = 1 - (crow.arrive - t) / FLIGHT;
    if (p < 0) return null;
    if (crow.hatches) {
      if (p < 0.65) return null;
      scale = (p - 0.65) / 0.35;
    } else {
      const eased = 1 - (1 - p) ** 2;
      x = crow.from.x + (x - crow.from.x) * eased;
      y = crow.from.y + (y - crow.from.y) * eased - Math.sin(p * Math.PI) * 90;
    }
  }

  const hover = smooth(0, 0.4, t - crow.arrive);
  x += Math.sin(t * 5 + crow.phase * 6) * crow.wobble * hover;
  y += Math.cos(t * 6 + crow.phase * 6) * crow.wobble * hover;

  if (t > crow.leave) {
    const d = t - crow.leave;
    if (crow.melts) {
      scale = 1 - d / 0.35;
      if (scale <= 0) return null;
    } else {
      const distance = crow.speed * d + 900 * d * d;
      x += crow.out.x * distance;
      y += crow.out.y * distance;
      scale = 1 + d * 0.6;
    }
  }
  return { x, y, scale };
}

function drawCrows(t, palette) {
  for (const crow of crows) {
    const now = crowAt(crow, t);
    if (!now) continue;
    const size = crow.size * now.scale;
    if (now.x < -size || now.x > W + size || now.y < -size || now.y > H + size) continue;

    const before = crowAt(crow, t - 0.03) || now;
    const dx = now.x - before.x, dy = now.y - before.y;
    const frames = sprites[palette][crow.look];
    const index = Math.floor((t * crow.flap + crow.phase) * FLAP_FRAMES) % FLAP_FRAMES;

    view.save();
    view.translate(now.x, now.y);
    if (dx < 0) view.scale(-1, 1); // face the way it flies
    view.rotate(Math.max(-0.6, Math.min(0.6, Math.atan2(dy, Math.abs(dx) + 4))));
    view.drawImage(frames[(index + FLAP_FRAMES) % FLAP_FRAMES], -size / 2, -size / 2, size, size);
    view.restore();
  }
}

function drawFeathers(t) {
  for (const f of feathers) {
    const age = t - f.born;
    if (age < 0 || age > 1.9) continue;
    view.save();
    view.globalAlpha = 1 - smooth(1.1, 1.9, age);
    view.translate(f.x + f.vx * age, f.y + f.vy * age + 90 * age * age);
    view.rotate(f.angle + f.spin * age);
    featherPath(view, f.length, f.length * 0.17);
    view.fillStyle = "#2b2836";
    view.fill();
    view.restore();
  }
}

// ---------- Drawing ----------

function draw(now) {
  const t = (now - stateStart) / 1000;
  view.globalAlpha = 1;

  if (state === "idle") return void view.drawImage(frame.canvas, 0, 0);
  if (state === "gone") return void view.drawImage(room.canvas, 0, 0);

  const leaving = state === "vanish";
  const times = leaving ? VANISH : RETURN;
  const skyIn = smooth(...times.skyIn, t);
  const skyOut = smooth(...times.skyOut, t);

  // 1. The room. We swap the live picture and the empty one while the sky hides it.
  const middle = times.skyIn[1] + 0.05;
  const showEmptyRoom = leaving ? t > middle : t < middle;
  view.drawImage((showEmptyRoom ? room : frame).canvas, 0, 0);
  const dark = leaving ? smooth(0, 0.7, t) * (1 - skyOut) : skyIn * (1 - skyOut);
  view.fillStyle = `rgba(10, 0, 10, ${0.35 * dark})`;
  view.fillRect(0, 0, W, H);

  // 2. The red sky
  if (skyIn > 0 && skyOut < 1) drawSky(t, skyIn, skyOut);

  // 3. You
  const bodyShown = leaving ? 1 - smooth(...times.body, t) : smooth(...times.body, t);
  if (bodyShown > 0) {
    const eyes = leaving ? smooth(0.1, 0.6, t) : 1 - smooth(3.7, 4.5, t);
    drawPerson(bodyShown, eyes);
  }

  // 4. Crows and feathers in front
  drawCrows(t, skyIn - skyOut > 0.5 ? "sky" : "room");
  drawFeathers(t);
}

function drawSky(t, skyIn, skyOut) {
  const center = facePoint();
  sky.globalCompositeOperation = "source-over";
  sky.fillStyle = "#ee0d02";
  sky.fillRect(0, 0, W, H);
  sky.fillStyle = "#ff6a08";
  sky.beginPath();
  sky.arc(center.x, Math.max(200, center.y - 60), 250, 0, Math.PI * 2);
  sky.fill();
  sky.drawImage(clouds, -W * 0.25 + t * 28, 0, W * 1.5, H);

  // The sky opens from your face outwards and later breaks into patches.
  const cx = (center.x / W) * MW, cy = (center.y / H) * MH;
  paintMask(skyMask, (i) => {
    const far = Math.hypot((i % MW) - cx, Math.floor(i / MW) - cy) / MW;
    const open = smooth(0, 0.12, skyIn * 1.6 - far - noise[i] * 0.4);
    const broken = smooth(0, 0.05, skyOut * 1.06 - noise[i]);
    return open * (1 - broken);
  });
  sky.globalCompositeOperation = "destination-in";
  sky.drawImage(skyMask.canvas, 0, 0, W, H);
  view.drawImage(sky.canvas, 0, 0);
}

function drawPerson(shown, eyes) {
  person.globalCompositeOperation = "copy";
  person.drawImage(frame.canvas, 0, 0);
  person.globalCompositeOperation = "source-over";
  if (face && eyes > 0) drawEyes(eyes);

  // The parts far from your face go first and come back last.
  const center = facePoint();
  const cx = (center.x / W) * MW, cy = (center.y / H) * MH;
  paintMask(bodyMask, (i) => {
    const body = smooth(0.35, 0.75, personMap[i]);
    if (body === 0 || shown >= 1) return body;
    const far = Math.hypot((i % MW) - cx, Math.floor(i / MW) - cy) / (MH * 0.8);
    const order = Math.min(1, far) * 0.6 + noise[i] * 0.4;
    return body * smooth(0, 0.04, shown * 1.05 - order);
  });
  person.globalCompositeOperation = "destination-in";
  person.drawImage(bodyMask.canvas, 0, 0, W, H);
  view.drawImage(person.canvas, 0, 0);
}

// Outline points of each eye in MediaPipe's face map.
const EYES = [
  [33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7],
  [263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249],
];

function drawEyes(strength) {
  person.save();
  person.globalAlpha = strength;
  for (const eye of EYES) {
    const width = Math.hypot((face[eye[0]].x - face[eye[8]].x) * W, (face[eye[0]].y - face[eye[8]].y) * H);
    person.beginPath();
    for (const i of eye) person.lineTo(face[i].x * W, face[i].y * H);
    person.closePath();
    person.shadowColor = "#ff1500";
    person.shadowBlur = width * 0.6;
    person.fillStyle = "rgba(255, 45, 30, 0.85)";
    person.fill();
    person.strokeStyle = "#ff3a28";
    person.lineWidth = Math.max(2, width * 0.07);
    person.stroke();
  }
  person.restore();
}

// ---------- Buttons and keys ----------

$("trigger").addEventListener("click", toggle);
$("fullscreen").addEventListener("click", goFullscreen);

document.addEventListener("keydown", (event) => {
  if (event.repeat || event.target.matches("select")) return;
  // A focused button already reacts to Space by itself.
  if (event.code === "Space" && !event.target.matches("button")) { event.preventDefault(); toggle(); }
  if (event.code === "KeyF") goFullscreen();
});

function goFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else $("stage").requestFullscreen();
}

// Picture shown before the camera starts.
makeFlock("vanish");
drawSky(1, 1, 0);
drawCrows(2.9, "sky");
