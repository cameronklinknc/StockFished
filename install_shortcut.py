"""Create Desktop and Start Menu shortcuts for Stockfished using the Stockfish icon (Windows).

    python install_shortcut.py               # Desktop and Start Menu shortcuts
    python install_shortcut.py --no-desktop  # Start Menu shortcut only
    python install_shortcut.py --remove      # delete both shortcuts
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
NAME = "Stockfished"
TARGET = ROOT / "start.bat"
ICON = ROOT / "app" / "static" / "stockfish.ico"
DESCRIPTION = "Chess analysis board with Stockfish running locally"


def powershell(script: str) -> str:
    result = subprocess.run(
        ["powershell", "-NoProfile", "-NonInteractive", "-Command", script],
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip() or "PowerShell failed.")
    return result.stdout.strip()


def quote(value: object) -> str:
    return "'" + str(value).replace("'", "''") + "'"


def shortcut_paths() -> tuple:
    desktop = powershell("[Environment]::GetFolderPath('Desktop')")
    start_menu = Path(os.environ["APPDATA"]) / "Microsoft" / "Windows" / "Start Menu" / "Programs"
    return Path(desktop) / f"{NAME}.lnk", start_menu / f"{NAME}.lnk"


def make_shortcut(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    powershell("\n".join([
        f"$s = (New-Object -ComObject WScript.Shell).CreateShortcut({quote(path)})",
        f"$s.TargetPath = {quote(TARGET)}",
        "$s.Arguments = ''",
        f"$s.WorkingDirectory = {quote(ROOT)}",
        f"$s.IconLocation = {quote(f'{ICON},0')}",
        f"$s.Description = {quote(DESCRIPTION)}",
        "$s.WindowStyle = 1",
        "$s.Save()",
    ]))
    print(f"Shortcut written: {path}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Create Stockfished shortcuts on Windows.")
    parser.add_argument("--no-desktop", action="store_true", help="Skip the Desktop shortcut")
    parser.add_argument("--remove", action="store_true", help="Delete the shortcuts")
    args = parser.parse_args()

    if sys.platform != "win32":
        print("Shortcuts are only supported on Windows. Use `sh start.sh` to run Stockfished.", file=sys.stderr)
        return 1

    try:
        desktop, start_menu = shortcut_paths()
        if args.remove:
            for path in (desktop, start_menu):
                if path.exists():
                    path.unlink()
                    print(f"Removed: {path}")
            return 0
        for needed in (TARGET, ICON):
            if not needed.is_file():
                print(f"Missing file: {needed}", file=sys.stderr)
                return 1
        if not args.no_desktop:
            make_shortcut(desktop)
        make_shortcut(start_menu)
    except (OSError, RuntimeError) as exc:
        print(f"Could not update the shortcuts: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
