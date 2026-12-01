# Character icons (swappable)

Character art is Nintendo IP. By default Bracket Night shows the stock icons that
start.gg serves for each character (`/api/characters`).

To use your own pack instead, drop images in this folder and add a `manifest.json`:

```json
{ "2": "/icons/falcon.png", "9": "/icons/marth.png" }
```

Keys are start.gg character ids (see `server/fixtures/characters.json`). Any id
missing from the manifest falls back to the start.gg icon, then to initials.
