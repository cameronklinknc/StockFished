"""Start Stockfished. The first run downloads the engines and model it needs.

    python launch.py
    python launch.py --no-browser
    python launch.py --port 8015
    python launch.py --setup-only
"""

import sys
from pathlib import Path

if sys.version_info < (3, 8):
    sys.exit("Stockfished needs Python 3.8 or newer: https://www.python.org/downloads/")

sys.path.insert(0, str(Path(__file__).resolve().parent / "app"))

from server import main  # noqa: E402

if __name__ == "__main__":
    raise SystemExit(main())
