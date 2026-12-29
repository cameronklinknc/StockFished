"""Download the engines, model and libraries Stockfished needs.

Files that are already present and match their pinned SHA-256 are skipped,
so this only downloads anything on the first run (or after a file goes missing).
"""

from __future__ import annotations

import hashlib
import http.client as http_client
import os
import shutil
import ssl
import subprocess
import sys
import time
import urllib.error
import urllib.request as http
from dataclasses import dataclass
from pathlib import Path

STATIC = Path(__file__).resolve().parent / "static"

STOCKFISH = "19.0.2"
ORT = "1.31.1"
CHESSJS = "1.4.0"
MAIA_COMMIT = "391ba4f25f25a2bd3f9ba253f24a1a1c33eee96d"

CHUNK = 256 * 1024
TIMEOUT = 60
ATTEMPTS = 2
USER_AGENT = "Stockfished-setup/1.0"


@dataclass(frozen=True)
class Asset:
    path: str  # relative to app/static
    size: int
    sha256: str
    urls: tuple


def npm(package: str, version: str, file: str) -> tuple:
    return (
        f"https://cdn.jsdelivr.net/npm/{package}@{version}/{file}",
        f"https://unpkg.com/{package}@{version}/{file}",
    )


def stockfish(name: str, size: int, sha256: str) -> Asset:
    return Asset(f"engine/{name}", size, sha256, (
        f"https://github.com/nmrugg/stockfish.js/releases/download/v{STOCKFISH}/{name}",
        f"https://unpkg.com/stockfish@{STOCKFISH}/bin/{name}",
    ))


def ort(name: str, size: int, sha256: str) -> Asset:
    return Asset(f"engine/{name}", size, sha256, npm("onnxruntime-web", ORT, f"dist/{name}"))


def maia(file: str) -> tuple:
    return (
        f"https://raw.githubusercontent.com/CSSLab/maia-platform-frontend/{MAIA_COMMIT}/{file}",
        f"https://github.com/CSSLab/maia-platform-frontend/raw/{MAIA_COMMIT}/{file}",
    )


ASSETS = (
    Asset("vendor/chess.js", 107052,
          "76c7c34f0e2e9ab076521a5d6fe786a9cce537bb1b6f29d32a9c9970b5b232d2",
          npm("chess.js", CHESSJS, "dist/esm/chess.js")),
    Asset("vendor/chess.js.LICENSE.txt", 1315,
          "0b3a3c2b4432a26bb18f9d06f5bba4de015bcc980306b7db28b06025495e2186",
          npm("chess.js", CHESSJS, "LICENSE")),

    stockfish("stockfish-19-lite-single.js", 28360,
              "2ecba87750dc4dbd47085c1975610980f0cedba87ebab2e47a91f43ba5c3404c"),
    stockfish("stockfish-19-lite-single.wasm", 1845971,
              "ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de"),
    stockfish("stockfish-19-lite.js", 33556,
              "c62ed7bfadfe35a86b2402dae866f5e172fd4cf6847f13a2b90e5ef69b992b68"),
    stockfish("stockfish-19-lite.wasm", 1697617,
              "ddf06cdaf0b8e35c11b40530e44db96c2a99c9029c8d621dd9fca97e4872770c"),
    stockfish("stockfish-19.js", 33456,
              "1993ee6a1735c302c635c8e51882553bc38b5b801cd8f47ff3b6d703188252e9"),
    stockfish("stockfish-19.wasm", 99076105,
              "a599d78d72e0722d8895be84aca8b492d12e8bba3cdfcbcbc4a64017888c6667"),
    Asset("engine/COPYING.txt", 35821,
          "0b383d5a63da644f628d99c33976ea6487ed89aaa59f0b3257992deac1171e6b", (
              f"https://raw.githubusercontent.com/nmrugg/stockfish.js/v{STOCKFISH}/Copying.txt",
              f"https://github.com/nmrugg/stockfish.js/raw/v{STOCKFISH}/Copying.txt",
          )),

    ort("ort.wasm.min.mjs", 53725,
        "c21d9c326d453a4a61398270c804d5979e118540597cb0c07f7b3d64e6098234"),
    ort("ort-wasm-simd-threaded.mjs", 24738,
        "30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3"),
    ort("ort-wasm-simd-threaded.wasm", 14848852,
        "4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d"),

    Asset("engine/maia3-23m.onnx", 45683801,
          "47172964fecdc8ee8018e15059dc679baef550766bc7adacec227ada1288624b",
          maia("public/maia3/maia3_simplified.onnx")),
    Asset("engine/MAIA-LICENSE.txt", 35149,
          "3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986",
          maia("LICENSE")),
)


class SetupError(Exception):
    pass


def mb(count: int) -> str:
    if count < 1_000_000:
        return f"{max(1, round(count / 1000))} KB"
    return f"{count / 1_000_000:.1f} MB"


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(CHUNK), b""):
            digest.update(block)
    return digest.hexdigest()


def is_ready(asset: Asset) -> bool:
    target = STATIC / asset.path
    try:
        return target.stat().st_size == asset.size and sha256_of(target) == asset.sha256
    except OSError:
        return False


def progress(name: str, done: int, total: int) -> None:
    if sys.stdout is None or not sys.stdout.isatty():
        return
    percent = min(100, done * 100 // max(total, 1))
    sys.stdout.write(f"\r  {name}: {percent:3d}%  ({mb(done)} of {mb(total)})   ")
    sys.stdout.flush()


def fetch(url: str, dest: Path, asset: Asset) -> None:
    name = Path(asset.path).name
    request = http.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        response = http.urlopen(request, timeout=TIMEOUT)
    except urllib.error.URLError as exc:
        # Some Python installs (notably python.org builds on macOS) ship without
        # root certificates. curl uses the system's, and the checksum still applies.
        curl = shutil.which("curl")
        if not (isinstance(exc.reason, ssl.SSLCertVerificationError) and curl):
            raise
        result = subprocess.run(
            [curl, "--fail", "--location", "--silent", "--show-error",
             "--connect-timeout", str(TIMEOUT), "--max-filesize", str(asset.size),
             "--user-agent", USER_AGENT, "--output", str(dest), url],
            capture_output=True, text=True,
        )
        if result.returncode != 0:
            raise SetupError(result.stderr.strip() or f"curl exited with {result.returncode}")
        progress(name, asset.size, asset.size)
        return

    with response, dest.open("wb") as out:
        done = 0
        shown = 0.0
        while True:
            block = response.read(CHUNK)
            if not block:
                break
            done += len(block)
            if done > asset.size:
                raise SetupError("the download was larger than expected")
            out.write(block)
            now = time.monotonic()
            if now - shown > 0.1 or done == asset.size:
                progress(name, done, asset.size)
                shown = now


def download(asset: Asset) -> None:
    target = STATIC / asset.path
    target.parent.mkdir(parents=True, exist_ok=True)
    partial = target.with_name(target.name + ".part")
    errors = []
    try:
        for attempt in range(ATTEMPTS):
            if attempt:
                time.sleep(2)
            for url in asset.urls:
                try:
                    fetch(url, partial, asset)
                    if partial.stat().st_size != asset.size or sha256_of(partial) != asset.sha256:
                        raise SetupError("the downloaded file did not match its checksum")
                    os.replace(partial, target)
                    if sys.stdout is not None and sys.stdout.isatty():
                        sys.stdout.write("\n")
                    else:
                        print(f"  {target.name}: done ({mb(asset.size)})", flush=True)
                    return
                except (OSError, SetupError, ValueError, http_client.HTTPException) as exc:
                    errors.append(f"    {url}: {exc}")
        raise SetupError(f"Could not download {target.name}.\n" + "\n".join(errors))
    finally:
        try:
            partial.unlink()
        except OSError:
            pass


def ensure_dependencies() -> None:
    missing = [asset for asset in ASSETS if not is_ready(asset)]
    if not missing:
        return
    total = sum(asset.size for asset in missing)
    print(f"Downloading the files Stockfished needs ({mb(total)}). This only happens once.", flush=True)
    for asset in missing:
        download(asset)
    print("All files are ready.", flush=True)
