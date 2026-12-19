"""Publish only the stable OpenNex download URLs and prune legacy R2 copies."""
import hashlib
import json
import os
import re
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

BUCKET = "opennex-ci"
PREFIX = "tauri/latest/"
META = {"tauri-files.json", "tauri-updater.json"}
FEEDS = {"latest.json": Path("deploy/latest.json"),
         "tauri/latest.json": Path("deploy/tauri-latest.json")}
SIGNED = {
    "windows-x86_64-nsis": "OpenNex_x64-setup.exe",
    "windows-x86_64-msi": "OpenNex_x64_en-US.msi",
    "windows-aarch64-nsis": "OpenNex_arm64-setup.exe",
    "darwin-aarch64-app": "OpenNex.app.tar.gz",
    "linux-x86_64-appimage": "OpenNex_amd64.AppImage",
    "linux-x86_64-deb": "OpenNex_amd64.deb",
    "linux-aarch64-appimage": "OpenNex_aarch64.AppImage",
    "linux-aarch64-deb": "OpenNex_aarch64.deb",
}
PACKAGES = set(SIGNED.values()) | {"OpenNex_aarch64.dmg", "OpenNex_x64_portable.zip"}
ASSETS = PACKAGES | {name + ".sig" for name in SIGNED.values()}


def version(tag):
    if not re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", tag):
        raise ValueError(f"Invalid release tag: {tag!r}")
    return tuple(map(int, tag[1:].split(".")))


def obsolete(key, tag):
    if key.startswith(PREFIX):
        # Internal per-builder metadata was inadvertently uploaded here.
        return key[len(PREFIX):] in META
    folder, sep, name = key.partition("/")
    if not sep or not re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", folder):
        return False
    if version(folder) >= version(tag):
        return False
    if name in META | ASSETS:
        return True
    # Pre-Tauri installers include their exact release tag in the basename.
    return bool(re.fullmatch(
        rf"opennex-{re.escape(folder)}-(windows-x86_64\.(zip|msi)|"
        r"macos(-aarch64|-x86_64)?\.(tar\.gz|dmg)|linux-(x86_64\.tar\.gz|amd64\.deb))(\.sig)?",
        name))


def api(suffix, method="GET"):
    account = os.environ["CLOUDFLARE_ACCOUNT_ID"]
    url = f"https://api.cloudflare.com/client/v4/accounts/{account}/r2/buckets/{BUCKET}/objects"
    req = Request(url + suffix, method=method,
                  headers={"Authorization": "Bearer " + os.environ["CLOUDFLARE_API_TOKEN"]})
    for attempt in range(5):
        try:
            with urlopen(req, timeout=60) as response:
                body = response.read()
                if method == "DELETE" and not body:
                    return
                data = json.loads(body)
            if not data["success"]:
                raise RuntimeError(data.get("errors"))
            return data
        except (URLError, TimeoutError) as exc:
            if attempt == 4 or (isinstance(exc, HTTPError) and exc.code < 500 and exc.code != 429):
                raise
            time.sleep(2 ** attempt)


def inventory():
    objects = {}
    params = {"per_page": 1000}
    seen = set()
    while True:
        data = api("?" + urlencode(params))
        page = data["result"]
        info = data.get("result_info") or {}
        print(f"R2 page: {len(page)} objects, pagination fields: {sorted(info)}", flush=True)
        for obj in page:
            objects[obj["key"]] = int(obj["size"])
        cursor = info.get("cursor")
        if info.get("is_truncated") is False:
            return objects
        if cursor:
            params["cursor"] = cursor
        elif not page or (len(page) < 1000 and not info.get("is_truncated")):
            return objects
        else:
            params.pop("cursor", None)
            params["start_after"] = page[-1]["key"]
        marker = tuple(params.items())
        if marker in seen:
            raise RuntimeError("Incomplete R2 listing")
        seen.add(marker)


def live_tag():
    with tempfile.TemporaryDirectory() as tmp:
        tags = set()
        for key in FEEDS:
            path = Path(tmp, "manifest.json")
            transfer("get", key, path)
            tags.add("v" + json.loads(path.read_text())["version"])
    if len(tags) != 1:
        raise RuntimeError("R2 manifests disagree")
    return tags.pop()


def prune(tag):
    version(tag)
    objects = inventory()
    live = {PREFIX + n for n in ASSETS} | FEEDS.keys()
    if not live.issubset(objects):
        raise RuntimeError(f"Missing live objects: {sorted(live - objects.keys())}")
    candidates = {k: size for k, size in objects.items() if obsolete(k, tag)}
    for key in sorted(candidates):
        print("Prune candidate", key, candidates[key], flush=True)
    print(f"R2 inventory: {len(objects)} objects, {len(candidates)} obsolete, live tag {tag}")
    for key in sorted(objects.keys() - candidates.keys() - live):
        if re.fullmatch(r"(v[0-9.]+|tauri/latest)/[a-zA-Z0-9_.-]+", key):
            print("Preserving unrecognized release file", key)
    for key in sorted(candidates):
        api("/" + quote(key, safe="/"), "DELETE")
    remaining = inventory()
    if not live.issubset(remaining) or any(obsolete(k, tag) for k in remaining):
        raise RuntimeError("R2 deletion incomplete")
    summary = f"R2 cleanup: {len(candidates)} objects removed, {sum(candidates.values())} bytes freed"
    print(summary)
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as out:
        print(summary, file=out)


def transfer(op, key, path):
    cmd = ["wrangler", "r2", "object", op, BUCKET + "/" + key, "--remote", "--file", str(path)]
    if op == "put" and key in FEEDS:
        cmd += ["--content-type", "application/json"]
    for attempt in range(3):
        try:
            if op == "get":
                path.unlink(missing_ok=True)
            subprocess.run(cmd, check=True)
            return
        except subprocess.CalledProcessError:
            if attempt == 2:
                raise
            time.sleep(3 ** attempt)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def validate(tag):
    version(tag)
    bundles = {}
    for path in Path("artifacts").glob("tauri-*/*"):
        if path.name in META:
            continue
        if path.name in bundles or not path.is_file() or not path.stat().st_size:
            raise ValueError(f"Invalid or duplicate asset: {path}")
        bundles[path.name] = path
    if bundles.keys() != ASSETS:
        raise ValueError(f"Missing or unexpected files: {bundles.keys() ^ ASSETS}")
    base = os.environ["R2_PUBLIC_URL"] + "/" + PREFIX
    site, feed = [json.loads(path.read_text()) for path in FEEDS.values()]
    if site["version"] != tag[1:] or feed["version"] != tag[1:]:
        raise ValueError("Manifest version mismatch")
    expected = {k: {"url": base + name, "signature": bundles[name + ".sig"].read_text().strip()}
                for k, name in SIGNED.items()}
    if feed["platforms"] != expected or not all(v["signature"] for v in expected.values()):
        raise ValueError("Incomplete signed updater feed")
    downloads = {item["url"]: item["sha256"] for group in site["history"][0]["tauri"].values()
                 for item in group.values()}
    if downloads != {base + n: digest(bundles[n]) for n in PACKAGES - {"OpenNex.app.tar.gz"}}:
        raise ValueError("Website downloads do not match bundles")
    return {PREFIX + name: path for name, path in bundles.items()} | FEEDS


def publish(tag):
    files = validate(tag)
    release = json.loads(subprocess.check_output(
        ["gh", "release", "view", tag, "--json", "assets,isDraft"]))
    sizes = {a["name"]: a["size"] for a in release["assets"]}
    if release["isDraft"] or any(sizes.get(path.name) != path.stat().st_size
                                 for key, path in files.items() if key not in FEEDS):
        raise RuntimeError("GitHub release assets incomplete")
    # Keep rollback copies on the ephemeral runner, never in a second R2 prefix.
    with tempfile.TemporaryDirectory() as tmp:
        old = {}
        for i, key in enumerate(files):
            old[key] = Path(tmp, str(i))
            transfer("get", key, old[key])
        for key in FEEDS:
            if version("v" + json.loads(old[key].read_text())["version"]) > version(tag):
                raise RuntimeError("Refusing to overwrite a newer release")
        changed = []
        try:
            for key, path in files.items():
                changed.append(key)
                transfer("put", key, path)
                check = Path(tmp, "check")
                transfer("get", key, check)
                if digest(check) != digest(path):
                    raise RuntimeError(f"R2 verification failed: {key}")
        except Exception:
            for key in reversed(changed):
                try:
                    transfer("put", key, old[key])
                except Exception:
                    print(f"::error::Rollback failed for {key}")
            raise


if __name__ == "__main__":
    import sys
    if os.environ["R2_BUCKET"] != BUCKET:
        raise ValueError("Unexpected bucket")
    if sys.argv[1] == "prune-live":
        prune(live_tag())
    else:
        {"validate": validate, "publish": publish, "prune": prune}[sys.argv[1]](os.environ["GITHUB_REF_NAME"])
