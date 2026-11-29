# Low Sun

An open-road driving and crash game that runs in a browser tab.
A sunset coast road, a '70s coupé, dense traffic, a dashboard that hates you, and everything you hit counts.

**Play it: https://low-sun-five.vercel.app**

![Low Sun](apercu.jpg)

## What's in it

- **Crash mode** (on by default): slow motion, camera cuts, bodywork that crumples where it is hit, wheels, hoods and bumpers that fly off, chained crashes with a multiplier.
- **Drive anywhere**: sidewalks, the promenade, the beach, the pier, into the sea. Palm trees snap and fall, street furniture, storefronts and walls break. Pedestrians fly like crash-test dummies, slapstick style.
- **Fire and explosions**: badly hit wrecks catch fire, and the biggest crashes can end in a fireball that blows away everything nearby.
- **Detailed traffic**: four body styles with their own grilles, lights and wheels, interiors behind the glass, licence plates, modelled undersides.
- **Pile-ups**: surprised drivers do not always stop in time, so a first hit can turn into a ten-car chain reaction, filmed by a camera that also goes to see what the other cars are doing.
- **Score**: every run starts from zero, ends with a recap, and feeds a world top 100.
- **Sound**: sample-based engine and impacts, a funk and disco car radio, and Murphy, the on-board voice, with subtitles.
- **Road**: junctions with traffic lights and cross traffic, a drivable pier.
- Plays on a phone (tilt to steer) or a computer.

## Controls

| | |
|---|---|
| Steer | Left / Right, or A / D |
| Accelerate | Up, or W |
| Brake | Down, S or Space |
| Next radio track | R |
| Mute | M |
| Leaderboard | L, or tap the score |
| Phone | tilt to steer, one finger to accelerate, two fingers to brake |

Add `?mode=normal` to the address for a calm drive without crashes.

## Run it locally

No build step, no dependencies. Serve the folder with any static server and open it:

```
python3 -m http.server 8000
```

then go to `http://localhost:8000`.

The world leaderboard only works on a deployment that provides the `api/scores.js` function with an Upstash Redis database
(`KV_REST_API_URL` and `KV_REST_API_TOKEN` in the environment). Without it the game keeps a local top 100.

## How it is made

- Raw WebGL2 and plain ES modules. No engine, no framework, no bundler.
- The world is described along the road (distance, lateral offset) and drawn with instanced boxes, palms and people.
- Traffic cars are ray-marched signed distance fields; the player's car is a mesh with per-material shading, a shadow map and vertex-shader damage.
- Crashes use a small rigid-body solver with crumple zones, detachable parts and a camera director that picks an angle for each impact.
- Pedestrians are baked vertex animations, drawn instanced; once hit, they become small simulated ragdolls skinned on sixteen bones.
- Audio is WebAudio: engine loops crossfaded by pitch, one-shot impacts, a voice bus and a radio that slows down with the slow motion.

Source comments are in French.

## Roadmap

- Multiplayer mode.

## License

The code is released under the MIT license, see `LICENSE`.
The game assets (sounds, music, voice lines, 3D models and textures) are included so the game runs; they are not covered by the MIT license. Ask before reusing them elsewhere.
