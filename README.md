# Gully Racer

**Paste any address. Race autorickshaws through it.**

[![Test and deploy](https://github.com/ishaanluthra/gully-racer/actions/workflows/deploy.yml/badge.svg)](https://github.com/ishaanluthra/gully-racer/actions/workflows/deploy.yml)
[![MIT licence](https://img.shields.io/badge/licence-MIT-ffd23f.svg)](LICENSE)

### [Play it in your browser](https://ishaanluthra.github.io/gully-racer/)

No install and no sign-up.

![Driving an autorickshaw up to a green light at Connaught Place, New Delhi](docs/explore.jpg)

| Connaught Place, Delhi | Times Square, New York | Shibuya, Tokyo |
|:---:|:---:|:---:|
| ![Racing past a cow in Delhi](docs/delhi.gif) | ![Racing autorickshaws in New York](docs/new-york.gif) | ![Racing autorickshaws in Tokyo](docs/tokyo.gif) |

## What it does

- **Builds your street on the spot.** Type an address, or paste coordinates or the Google Maps link from your browser's address bar. Roads, buildings, walls, gates, trees and shop names are placed where they really are.
- **Race mode.** Three rivals: Bunty, Pinky and Sharma ji. Also cows.
- **Explore mode.** Drive anywhere and hunt for the real named places around you. Traffic lights work, and jumping a red one gets you a ₹1,000 challan.
- **Challenge links.** Send a friend the same track and your time to beat.

| Key | Action |
|---|---|
| Arrow keys | Drive |
| `Space` | Drift |
| `C` | Switch to the driver's view |
| `H` | Horn |
| `R` | Back to the road |
| `M` | Mute |

On a phone, use the buttons on the screen.

## How it works

Everything runs in the browser. There is no server and no database.

1. The address becomes a point on the map, and the game downloads everything mapped within 800 m of it.
2. A fuller set of building outlines comes from Overture Maps, read directly out of one worldwide file.
3. Building heights come from Google's satellite measurements, where they exist.
4. Satellite photos cover the ground and roofs. Trees are planted wherever the photo shows tree cover.
5. The race route is a path picked through the real road network. The same place and track number always give the same route.

Doors, balconies and leaves are only drawn close to you, which keeps it at 60 fps on a laptop with built-in graphics.

## What is real and what is guessed

| Real, from data | Guessed |
|---|---|
| Roads, building outlines, ground and roof photos | Wall faces: doors, windows, balconies and shop fronts |
| Building heights, where Google or the map has them (about 84% of buildings in one Delhi-area test) | Heights everywhere else |
| Mapped walls, fences, gates, raised metro lines and shop names | Boundary walls around campuses and housing societies, streetlights, parked cars, traffic |
| Traffic lights, where they are mapped | Lights at big junctions, if none are mapped in the area |
| Where the tree cover is | The exact trees |

Famous landmarks look like ordinary buildings, because the map only knows their outline.

## Run it yourself

```bash
git clone https://github.com/ishaanluthra/gully-racer.git
cd gully-racer
npm install
npm run dev
```

Then open http://localhost:5199. `npm test` runs the tests, and `npm run build` puts the finished site in `dist/`.

Built with TypeScript, three.js and Vite.

## Data credits

- Roads, walls and names: © OpenStreetMap contributors (ODbL)
- Buildings: Overture Maps Foundation, which combines OpenStreetMap, Google and Microsoft data (ODbL)
- Heights: Google Open Buildings 2.5D Temporal (CC BY 4.0)
- Imagery: Esri, Maxar, Earthstar Geographics

The public map and imagery services used here are meant for light use. If you run your own busy copy, use your own accounts.

## Licence

The code is [MIT](LICENSE). The map data keeps its own licences, listed above.
