# FPV Track Builder

A small local web app (single Go binary) for designing FPV drone race tracks.

- **Top view** editor with grid snapping and **magnets** (element ends/corners snap together and align rotation)
- **3D view** (orbit / zoom / pan, click to select), or both side by side
- **MultiGP** elements (5'×5' gate, start/finish, double gate, 3-high ladder, tower, 5'×10' hurdle, dive gate, gate + flag, flag, launch pad, cone)
- **RaceGOW / tiny whoop** elements (tiny gate, double, ladder, hurdle, ring, arch, tunnel, cube gate, double cube, dive gate, flag, pad, cone)
- Live **element list** (counts per type and per color)
- Export the **top view as PNG** (with element list and scale bar), the **3D view as PNG**, the list as **CSV**, and the track as **JSON**
- Save / open tracks on disk (`./tracks/*.json`), import a JSON file from the Open dialog, plus autosave in the browser

Everything (including three.js) is embedded in the binary, so it works offline at the field.

## Run

```sh
go build -o fpv-track-builder .
./fpv-track-builder            # http://127.0.0.1:8080
./fpv-track-builder -open      # also opens your browser
./fpv-track-builder -addr 0.0.0.0:8080 -data ~/tracks   # reachable from your LAN, custom folder
```

Or simply `go run .`

With make:

```sh
make run                          # build + serve on 127.0.0.1:8080
make open                         # same, and open the browser
make run ADDR=0.0.0.0:8080 DATA=~/tracks
make dist                         # binaries for Linux/macOS/Windows in dist/
make help                         # all targets
```

## Controls

| Action | How |
|---|---|
| Add element | click it in the palette (adds at view center) or drag it onto the map |
| Move | drag (Alt = no snapping) · arrows nudge by one grid step (Shift ×10) |
| Rotate | drag the round handle · `R` / `Shift+R` (or `E` / `Q`) by the rotation step |
| Select several | Shift/Ctrl+click · Shift+drag on empty space · `Ctrl+A` |
| Duplicate / delete | `Ctrl+D` / `Del` |
| Undo / redo | `Ctrl+Z` / `Ctrl+Shift+Z` |
| Pan / zoom | drag empty space or right/middle drag · mouse wheel · `F` to fit |
| Views | `1` top · `2` split · `3` 3D |
| Save | `Ctrl+S` |

## Customizing elements

All elements live in `web/js/catalog.js`, described once as simple 3D primitives
(boxes, cylinders, cones, rings) from which both views are generated. The MultiGP
sizes follow the official specs; the RaceGOW / tiny sizes are typical tiny-whoop
values, so adjust them to match your kit and rebuild.
