# Gully Racer

Race autorickshaws through your own street. Type any address and the game builds it in 3D from open map data and satellite imagery.

## Run it

```bash
npm install
npm run dev
```

Then open http://localhost:5199. `npm test` runs the tests and `npm run build` makes the site in `dist/`.

## What is real and what is guessed

| Real, from data | Guessed |
|---|---|
| Roads, building outlines, ground and roof photos | Wall faces, and most building heights |
| Places where the photo shows tree cover | Exact trees |
| Mapped walls, fences, gates, raised metro lines, shop names | Boundary walls around campuses and housing societies, streetlights, parked cars, traffic |

## Data

- Roads, walls and names: © OpenStreetMap contributors (ODbL)
- Buildings: Overture Maps Foundation, which combines OpenStreetMap, Google and Microsoft data (ODbL)
- Imagery: Esri, Maxar, Earthstar Geographics

Before a public launch, the imagery needs a free Esri developer key and the address search needs its own service. Both public endpoints used now are for light use only.
