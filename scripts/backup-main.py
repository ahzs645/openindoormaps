"""Build independently extractable ZIPs of a pushed Git tree, with no workspace files."""

import argparse
import hashlib
import json
import subprocess
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

# Keep each upload below 100 MB, including the ZIP central directory.
LIMIT = 94 * 1024 * 1024


def git(*args):
    return subprocess.check_output(["git", *args])


def group(name):
    if name.startswith("docs/"):
        return "04-Documentation"
    if name.startswith("public/data/"):
        return "03-Routing-and-plans"
    if name.startswith(("app/data/", "app/campus-map/", "public/geojson/")):
        return "02-Maps-and-venues"
    return "01-Source-and-tests"


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def snapshot(commit, output):
    # Read Git objects only. Untracked files, private exports and local changes
    # must never enter a repository backup.
    commit = (
        git("rev-parse", "--verify", "--end-of-options", commit + "^{commit}")
        .decode()
        .strip()
    )
    tree = git("rev-parse", commit + "^{tree}").decode().strip()
    groups = {}
    paths = set()
    for item in git("ls-tree", "-r", "-z", commit).split(b"\0"):
        if not item:
            continue
        meta, name = item.decode().split("\t", 1)
        mode, kind, oid = meta.split()
        if kind != "blob" or mode not in ("100644", "100755"):
            raise ValueError("Unsupported git entry: " + name)
        if ".." in name.split("/") or name.startswith("/") or "\\" in name:
            raise ValueError("Unsafe path: " + name)
        groups.setdefault(group(name), []).append((name, int(mode, 8), oid))
        paths.add(name)
    output.mkdir(parents=True, exist_ok=True)
    if any(output.iterdir()):
        raise ValueError("Use a fresh output directory")
    archives = []
    with subprocess.Popen(
        ["git", "cat-file", "--batch"], stdin=subprocess.PIPE, stdout=subprocess.PIPE
    ) as batch:

        def pack(label, entries):
            path = output / (label + ".zip")
            with ZipFile(path, "x") as z:
                for name, mode, oid in entries:
                    batch.stdin.write((oid + "\n").encode())
                    batch.stdin.flush()
                    actual, kind, size = batch.stdout.readline().decode().split()
                    data = batch.stdout.read(int(size))
                    if (
                        actual != oid
                        or kind != "blob"
                        or len(data) != int(size)
                        or batch.stdout.read(1) != b"\n"
                    ):
                        raise ValueError("Git read failed: " + name)
                    # Fixed timestamps allow unchanged ZIPs to be reused by checksum.
                    info = ZipInfo("openindoormaps/" + name)
                    info.create_system = 3
                    info.external_attr = mode << 16
                    z.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=6)
            if path.stat().st_size > LIMIT:
                path.unlink()
                if len(entries) == 1:
                    raise ValueError("Oversize file: " + entries[0][0])
                mid = len(entries) // 2
                pack(label + "-A", entries[:mid])
                pack(label + "-B", entries[mid:])
                return
            with ZipFile(path) as z:
                if len(z.infolist()) != len(entries):
                    raise ValueError("Incomplete ZIP")
                for name, mode, oid in entries:
                    entry = z.getinfo("openindoormaps/" + name)
                    data = z.read(entry)
                    actual = hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()
                    if actual != oid or entry.external_attr >> 16 != mode:
                        raise ValueError("ZIP differs from Git: " + name)
                    paths.remove(name)
            archives.append(
                {
                    "name": path.name,
                    "bytes": path.stat().st_size,
                    "sha256": sha(path),
                    "files": len(entries),
                }
            )

        for label, entries in sorted(groups.items()):
            pack(label, entries)
        batch.stdin.close()
    if paths or batch.returncode or not archives:
        raise ValueError("Incomplete snapshot")
    manifest = {
        "version": 1,
        "repository": "ahzs645/openindoormaps",
        "commit": commit,
        "tree": tree,
        "archives": archives,
        "restore": "Extract all numbered ZIPs into the same empty directory. They form one openindoormaps source tree including committed datasets. Run npm ci and npm run build:pages inside openindoormaps.",
    }
    (output / "snapshot.json").write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("commit")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    snapshot(args.commit, args.output)
