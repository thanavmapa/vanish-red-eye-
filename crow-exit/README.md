# Crow Exit

Press your hands together in front of your mouth and vanish into a flock of crows. It runs in the browser with your webcam.

## Try it

1. Open the page in Chrome and click **Turn on camera**.
2. Step out of the picture for 2 seconds. The page saves a picture of your empty room.
3. Sit down, press your hands together in front of your mouth and hold for about a second.

Press **Space** to start the effect without the hand sign, and **F** for full screen. Do not skip step 2, or a blurry shape stays where you were. Keep the camera still. If you move it, step out of the picture again.

## How it works

| Part | How |
| --- | --- |
| Hand sign | MediaPipe Hand Landmarker finds your fingertips and Face Landmarker finds your mouth. The sign counts when a raised index finger stays close to your mouth. |
| Red eyes | Face Landmarker gives the outline of each eye, and the page paints a glow inside it. |
| Vanishing | MediaPipe Selfie Segmenter separates you from the background. Your pixels are removed in a noise pattern and the saved empty room shows through. |
| Crows, feathers, sky | Drawn with canvas shapes. There are no image files. |

## Files

- `index.html`: the page
- `style.css`: the look of the page
- `crows.js`: draws the crows, feathers and clouds
- `script.js`: camera, hand sign, timing and animation. Change `VANISH` and `RETURN` at the top to change the speed.

## Privacy

The camera picture is processed in your browser and is never uploaded. The page downloads the MediaPipe code and models from jsDelivr and Google, so it needs internet.

## Credits

Idea from an Instagram reel. Built with [MediaPipe](https://ai.google.dev/edge/mediapipe/solutions/guide) and with help from AI.
