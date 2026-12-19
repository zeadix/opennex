#!/usr/bin/env python3
"""OpenNex local development, tests and native builds. Python 3.9+."""
import argparse
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
from contextlib import contextmanager
from pathlib import Path
from threading import Event, Thread

APP = Path(__file__).resolve().parent / "tauri-app"
RUST = APP / "src-tauri"
MODULES = APP / "node_modules"
SYSTEM = platform.system()


def run(*cmd, cwd=APP, **kwargs):
    print("+", *cmd, flush=True)
    subprocess.run(cmd, cwd=cwd, check=True, **kwargs)


def bundle_formats(system, machine):
    machine = machine.lower()
    if machine not in ("x86_64", "amd64", "arm64", "aarch64"):
        raise ValueError(f"Unsupported architecture: {machine}")
    if system == "Windows":
        return ("nsis",) if machine in ("arm64", "aarch64") else ("msi", "nsis")
    if system == "Darwin":
        return ("app", "dmg")
    if system == "Linux":
        return ("deb", "appimage")
    raise ValueError(f"Unsupported platform: {system}")


@contextmanager
def vite(port, *, fallback=False):
    # Launch Node directly so terminating the child also stops Vite on Windows.
    # Wait for this process's own ready message, never reuse an unrelated server.
    strict = "--no-strictPort" if fallback else "--strictPort"
    cmd = ["node", "node_modules/vite/bin/vite.js", "--port", str(port), strict]
    ready = Event()
    url = None
    child = subprocess.Popen(cmd, cwd=APP, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)

    def forward_output():
        nonlocal url
        with child.stdout as stream:
            for line in stream:
                sys.stdout.buffer.write(line)
                sys.stdout.buffer.flush()
                if not ready.is_set() and b"Local:" in line:
                    plain = re.sub(rb"\x1b\[[0-9;]*m", b"", line)
                    match = re.search(rb"Local:\s+http://localhost:(\d+)/", plain)
                    if match:
                        url = "http://localhost:" + match[1].decode("ascii")
                        ready.set()
        child.wait()
        ready.set()

    reader = Thread(target=forward_output, daemon=True)
    try:
        reader.start()
        if not ready.wait(45) or not url or child.poll() is not None:
            raise RuntimeError(f"Vite failed on port {port}. Check the output above.")
        yield url
    finally:
        if child.poll() is None:
            child.terminate()
            try:
                child.wait(5)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
        reader.join(timeout=2)


def tests(suite):
    if suite in ("unit", "rust", "all"):
        run("cargo", "test", "--workspace", cwd=RUST)
    if suite in ("unit", "node", "all"):
        files = sorted(p.name for p in (APP / "tests").glob("*.test.mjs"))
        run("node", "--test", *["tests/" + name for name in files])
    if suite in ("ui", "all"):
        run("node", "node_modules/playwright/cli.js", "install", "chromium", "webkit")
        cases = ["workbench", "tool-panels", "history-palette", "terminal-links", "terminal-listing", "terminal-drop", "terminal-copy", "remote-flow"]
        if SYSTEM == "Linux":
            cases.extend(["terminal-wrap", "terminal-splits"])
        with vite(5185):
            for case in cases:
                run("node", f"test/{case}.mjs", env=dict(os.environ, HARNESS_PORT="5185"))


def build(npm, bundles):
    run(npm, "run", "build")
    cli = ["node", "node_modules/@tauri-apps/cli/tauri.js", "build"]
    if not bundles:
        run(*cli, "--no-bundle")
        return
    # Keep release signing enabled in tauri.conf.json and CI. Passing a file
    # avoids nested JSON quoting in Windows shells and npm.cmd.
    with tempfile.TemporaryDirectory() as tmp:
        config = Path(tmp) / "local.json"
        config.write_text(json.dumps({"bundle": {"createUpdaterArtifacts": False}}))
        run(*cli, "--bundles", ",".join(bundles), "--config", str(config))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("setup", help="install locked npm dependencies")
    commands.add_parser("dev", help="start Vite and the desktop app")
    commands.add_parser("check", help="TypeScript, rustfmt and Clippy")
    test = commands.add_parser("test", help="run Rust and Node tests, or select a suite")
    test.add_argument("suite", nargs="?", default="unit", choices=["unit", "rust", "node", "ui", "all"])
    commands.add_parser("build", help="build the release executable without installers")
    package = commands.add_parser("package", help="build local installers for this host")
    package.add_argument("format", nargs="?", help="one of deb, appimage, app, dmg, msi, nsis")
    args = parser.parse_args()
    bundles = ()
    if args.command == "package":
        formats = bundle_formats(SYSTEM, platform.machine())
        if args.format and args.format not in formats:
            parser.error(f"{SYSTEM} {platform.machine()} supports: {', '.join(formats)}")
        bundles = (args.format,) if args.format else formats
        if "appimage" in bundles and not (
            shutil.which("pkg-config")
            and subprocess.run(["pkg-config", "--exists", "librsvg-2.0"]).returncode == 0
        ):
            tip = "AppImage needs librsvg-2.0 (Ubuntu/Debian: sudo apt install pkg-config librsvg2-dev)."
            if args.format:
                parser.error(tip)
            print(f"Warning: {tip} Building deb only.", file=sys.stderr)
            bundles = ("deb",)
        if SYSTEM == "Darwin" and args.format == "dmg":
            bundles = formats
    npm = shutil.which("npm.cmd" if SYSTEM == "Windows" else "npm")
    if not npm:
        raise RuntimeError("Install Node.js 22.12+ with npm.")
    required = ("vite/bin/vite.js", "@tauri-apps/cli/tauri.js", "typescript/bin/tsc", "playwright/cli.js")
    if args.command == "setup" or not all((MODULES / file).is_file() for file in required):
        run(npm, "ci")
    if args.command == "dev":
        with vite(5183, fallback=True) as url:
            config = json.loads(os.environ.get("TAURI_CONFIG") or "{}")
            config.setdefault("build", {})["devUrl"] = url
            run("cargo", "run", cwd=RUST, env=dict(os.environ, TAURI_CONFIG=json.dumps(config)))
    elif args.command == "check":
        run("node", "node_modules/typescript/bin/tsc", "--noEmit")
        run("cargo", "fmt", "--all", "--", "--check", cwd=RUST)
        run("cargo", "clippy", "--workspace", "--all-targets", "--", "-D", "warnings", cwd=RUST)
    elif args.command == "test":
        tests(args.suite)
    elif args.command in ("build", "package"):
        build(npm, bundles)


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit(error.returncode or 1)
    except KeyboardInterrupt:
        sys.exit(130)
    except (OSError, RuntimeError, ValueError) as error:
        sys.exit(str(error))
