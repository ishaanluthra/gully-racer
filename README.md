# Gully Racer

![Driving an autorickshaw up to a green light at Connaught Place, New Delhi](docs/explore.jpg)

Race autorickshaws through your own street. Type any address and the game builds it in 3D from open map data and satellite imagery. Race three rivals, or explore freely and find the real places around you.

![Racing three rival autorickshaws near Connaught Place](docs/race.jpg)

## Run it

```bash
npm install
npm run dev
```

Then open http://localhost:5199. `npm test` runs the tests and `npm run build` makes the site in `dist/`.

Paste an address, coordinates or the Google Maps link from your browser's address bar. Arrow keys drive, `Space` drifts, `C` changes the view and `R` resets.

## What is real and what is guessed

| Real, from data | Guessed |
|---|---|
| Roads, building outlines, ground and roof photos | Wall faces: doors, windows, balconies and shop fronts |
| Building heights, measured from satellite, where Google covers the area (about 84% of buildings in one Delhi-area test) | Heights everywhere else |
| Traffic lights, where they are mapped | Lights at big junctions, if none are mapped in the area |
| Places where the photo shows tree cover | Exact trees |
| Mapped walls, fences, gates, raised metro lines, shop names | Boundary walls around campuses and housing societies, streetlights, parked cars, traffic |

## Data

- Roads, walls and names: © OpenStreetMap contributors (ODbL)
- Buildings: Overture Maps Foundation, which combines OpenStreetMap, Google and Microsoft data (ODbL)
- Heights: Google Open Buildings 2.5D Temporal (CC BY 4.0). It covers much of Africa, South and Southeast Asia and Latin America
- Imagery: Esri, Maxar, Earthstar Geographics

Before a public launch, the imagery needs a free Esri developer key and the address search needs its own service. Both public endpoints used now are for light use only.

The height files can't be read straight from a browser, so the host must pass `/heights` on to Google. `vite.config.ts` does this locally and `vercel.json` does it on Vercel (not tried yet).
