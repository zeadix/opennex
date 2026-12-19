import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import r2_release as r


class ReleaseTests(unittest.TestCase):
    def test_scope(self):
        for name in ["OpenNex.app.tar.gz", "OpenNex_amd64.deb.sig",
                     "opennex-v0.1.9-windows-x86_64.zip", "tauri-files.json"]:
            self.assertTrue(r.obsolete("v0.1.9/" + name, "v0.1.85"))
        for key in ["latest.json", "tauri/latest.json", "tauri/latest/OpenNex_amd64.deb",
                    "v0.1.85/OpenNex_amd64.deb", "v0.1.100/OpenNex_amd64.deb",
                    "v0.1.8/user.zip", "v0.1.8/other/OpenNex_amd64.deb",
                    "v0.1.9/opennex-v0.1.6-windows-x86_64.zip"]:
            self.assertFalse(r.obsolete(key, "v0.1.85"))

    def test_cursor(self):
        page = {"result": [{"key": "test", "size": 3}],
                "result_info": {"is_truncated": True, "cursor": "a=b"}}
        with patch.object(r, "api", side_effect=[page, {"result": [], "result_info": {}}]) as api:
            self.assertEqual(r.inventory(), {"test": 3})
            self.assertIn("cursor=a%3Db", api.call_args.args[0])
        with patch.object(r, "api", return_value=page), self.assertRaises(RuntimeError):
            r.inventory()

    def test_listing_without_metadata(self):
        page = {"result": [{"key": str(n), "size": 1} for n in range(1000)]}
        with patch.object(r, "api", side_effect=[page, {"result": []}]) as api:
            self.assertEqual(len(r.inventory()), 1000)
            self.assertIn("start_after=999", api.call_args.args[0])
        with patch.object(r, "api", return_value={"result": []}):
            self.assertEqual(r.inventory(), {})

    def test_delete_checked(self):
        old = {"v0.1.1/OpenNex_amd64.deb": 9, "v0.1.1/other": 4}
        old.update(dict.fromkeys([r.PREFIX + n for n in r.ASSETS] + list(r.FEEDS), 10))
        with patch.object(r, "inventory", return_value=old), patch.object(r, "api") as api:
            with self.assertRaises(RuntimeError):
                r.prune("v0.1.85")
            api.assert_called_once_with("/v0.1.1/OpenNex_amd64.deb", "DELETE")

    def test_release(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, R2_PUBLIC_URL="https://example.org"):
            cwd = Path.cwd()
            try:
                os.chdir(tmp)
                self.exercise()
            finally:
                os.chdir(cwd)

    def exercise(self):
        base = os.environ["R2_PUBLIC_URL"] + "/" + r.PREFIX
        bundle = Path("artifacts/tauri-test")
        bundle.mkdir(parents=True)
        for name in r.ASSETS:
            (bundle / name).write_bytes(b"new")
        Path("deploy").mkdir()
        downloads = {n: {"url": base+n, "sha256": r.digest(bundle/n)}
                     for n in r.PACKAGES - {"OpenNex.app.tar.gz"}}
        r.FEEDS["latest.json"].write_text(json.dumps(
            {"version": "0.1.85", "history": [{"tauri": {"test": downloads}}]}))
        platforms = {k: {"url": base+n, "signature": "new"} for k,n in r.SIGNED.items()}
        r.FEEDS["tauri/latest.json"].write_text(json.dumps(
            {"version": "0.1.85", "platforms": platforms}))
        tag = "v0.1.85"
        files = r.validate(tag)
        remote = dict.fromkeys(files, b'{"version":"0.1.84"}')
        original = remote.copy()
        release = {"isDraft": False, "assets": [{"name": n, "size": 3} for n in r.ASSETS]}

        def transfer(op, key, path):
            if op == "get":
                path.write_bytes(remote[key])
            else:
                remote[key] = path.read_bytes()
                if corrupt and key == "tauri/latest.json" and remote[key] != original[key]:
                    remote[key] = b"truncated"

        with patch.object(r, "transfer", transfer), patch.object(
                r.subprocess, "check_output", return_value=json.dumps(release)):
            corrupt = True
            with self.assertRaises(RuntimeError):
                r.publish(tag)
            self.assertEqual(remote, original)
            corrupt = False
            r.publish(tag)
            self.assertEqual(remote, {k: p.read_bytes() for k,p in files.items()})
            (bundle / "OpenNex.app.tar.gz.sig").unlink()
            with self.assertRaises(ValueError):
                r.publish(tag)


if __name__ == "__main__":
    unittest.main()
