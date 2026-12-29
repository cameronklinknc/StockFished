# Stockfished

A chess analysis board with Stockfish 19 running locally in the browser, plus
human-like Maia-3 opponents for practice challenges.

## Run

You need [Python 3.8 or newer](https://www.python.org/downloads/) and a modern
browser such as Chrome, Edge, Firefox or Safari.

1. Download this repository (on GitHub: **Code → Download ZIP**, then extract it),
   or clone it with `git clone`.
2. Start the app:
   - **Windows:** double-click `start.bat`
   - **macOS / Linux:** run `sh start.sh`
   - **Any system:** run `python launch.py` (or `python3 launch.py`)

The first run downloads about 165 MB: Stockfish, the Maia-3 model, ONNX Runtime
Web and chess.js. After that the app starts straight away and works offline.

Stockfished opens at http://127.0.0.1:8014. Keep the console window open while
you use it, and close it or press Ctrl+C to stop. Opening `index.html` directly
won't work, because multi-threaded Stockfish needs the headers that
`app/server.py` sends.

Options:

```
python launch.py --no-browser    # start without opening a browser tab
python launch.py --port 8015     # use a different port
python launch.py --setup-only    # only download the required files
```

On Windows, `python install_shortcut.py` adds Desktop and Start Menu shortcuts
with the Stockfish icon. Use `--remove` to delete them.

## Layout

- `launch.py`, `start.bat`, `start.sh`: start the app
- `install_shortcut.py`: Windows shortcuts, using `app/static/stockfish.ico`
- `app/setup_deps.py`: downloads and verifies the engines, model and libraries
- `app/server.py`: static server with cross-origin isolation and a WASM-friendly CSP
- `app/static/js/engine.js`: UCI wrapper around the Stockfish workers
- `app/static/js/tree.js`: moves, variations, FEN checks, PGN import/export
- `app/static/js/board.js`: board, pieces, arrows
- `app/static/js/insights.js`: pins, undefended/trapped pieces, evaluation maths
- `app/static/js/moves.js`: move list
- `app/static/js/openings.js`: opening names by position, and the featured lines (edit these to add your own)
- `app/static/js/library.js`: the openings dialog
- `app/static/js/challenge.js`: challenge setup form, level starting positions, grading
- `app/static/js/review.js`: the game review after a challenge
- `app/static/js/maia.js`, `maia-worker.js`: human-like opponents by rating
- `app/static/manual.html`, `manual.css`, `js/manual.js`: the pocket manual window (one-line notes live in `NOTES`)
- `app/static/js/app.js`: settings, shortcuts, wiring

## Third-party software

These are downloaded from their own projects on first run and are not stored in
this repository:

- Stockfish.js 19.0.2 (`app/static/engine`): GPL-3.0, see `COPYING.txt`.
  Source: https://github.com/nmrugg/stockfish.js
- Maia-3 (`app/static/engine/maia3-23m.onnx`): AGPL-3.0, from https://github.com/CSSLab/maia3 by way of
  https://github.com/CSSLab/maia-platform-frontend (GPL-3.0, see `MAIA-LICENSE.txt`).
- ONNX Runtime Web 1.31.1 (`app/static/engine/ort*`): MIT.
- chess.js 1.4.0 (`app/static/vendor`): BSD-2-Clause.

Opening names (`app/static/openings.json`) are built from
https://github.com/lichess-org/chess-openings, which is public domain (CC0).

The shortcut icon (`app/static/stockfish.ico`) is the Stockfish logo from
https://stockfishchess.org.
