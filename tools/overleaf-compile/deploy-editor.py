"""Install the Texpile 2.3.0 renderer only. No app launch, user data or network."""
import argparse
import hashlib
import json
import os
import re
import shutil
import tempfile
import zipfile
from datetime import datetime
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
DIST = TOOLS.parents[1] / "apps/texpile-editor/dist"
INDEX = "index.html"
STOCK = "45a20424aa01859696b85ab46670b0213c54f1beae1223aee40a352ca098a4b8"


def check(ok, message):
    if not ok:
        raise RuntimeError(message)


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def tree(folder):
    return {p.relative_to(folder).as_posix(): digest(p) for p in sorted(folder.rglob("*")) if p.is_file()}


def verify_references(folder, files):
    html = (folder / INDEX).read_text("utf-8")
    direct = set(re.findall(r'(?:src|href)="\./([^"]+)"', html))
    check(direct and direct <= files.keys(), f"Missing entry assets: {direct - files.keys()}")
    links = re.compile(r"""(?:["'`](?:\./|(?:\.?/)?assets/)|(?:new URL|url)\(["'`]?(?:\./)?)([\w.-]+-[\w-]{8}\.[a-z0-9]+)["'`)]""")
    required = ["texpile:overleaf-build:", "-norc -no-shell-escape", ".texpile/local-build/",
                r"\u4E91\u7AEF\u7F16\u8BD1", r"\u672C\u5730\u7F16\u8BD1", r"\u7F16\u8BD1\u8BBE\u7F6E"]
    seen, todo = set(), list(direct)
    while todo:
        name = todo.pop()
        if name in seen:
            continue
        seen.add(name)
        check(name in files and (folder / name).is_file(), f"Missing linked asset: {name}")
        if name.endswith((".js", ".css", ".mjs")):
            text = (folder / name).read_text("utf-8")
            required = [term for term in required if term not in text]
            todo.extend("assets/" + leaf for leaf in links.findall(text))
    check(not required, f"Missing compile controls in active module graph: {required}")
    print(f"Entry references: {len(direct)}, reachable resources: {len(seen)}, compile controls: OK")


def originals():
    prefix = "resources/app-dist/"
    with zipfile.ZipFile(SETUP / "Texpile-2.3.0-portable.zip") as z:
        old = {name[len(prefix):]: hashlib.sha256(z.read(name)).hexdigest()
               for name in z.namelist() if name.startswith(prefix) and not name.endswith("/")}
    check(old[INDEX] == STOCK, "Unexpected stock package")
    return old


def protected_files():
    files = [ROOT / "App/Texpile.exe", ROOT / "App/resources/app.asar"]
    shortcut = ROOT.parent / "Texpile.lnk"
    if shortcut.is_file():
        files.append(shortcut)
    return {str(p): digest(p) for p in files}


def verify(backup):
    manifest = json.loads((backup / "manifest.json").read_text("utf-8"))
    old, new = manifest["original"], manifest["installed"]
    check(tree(backup / "app-dist") == old == originals(), "Backup mismatch")
    check(tree(DIST) == new, "Built files differ from release manifest")
    present = tree(ACTIVE)
    check(present == {**old, **new}, "Installed files differ from expected release and retained resources")
    check(protected_files() == manifest["untouched"], "Host files changed")
    verify_references(ACTIVE, new)
    print(f"VERIFIED {len(new)} built files, {len(old)} original files backed up, "
          f"{len(present)} live files. EXE, ASAR and desktop shortcut unchanged.")
    print("Active index SHA-256:", present[INDEX])
    print("Backup:", backup)


def deploy():
    old, new = originals(), tree(DIST)
    check(old == tree(ACTIVE), "Live resources differ from stock 2.3.0. Refusing overwrite.")
    check({k for k in new.keys() & old.keys() if new[k] != old[k]} == {INDEX}, "Unexpected name collision")
    added = sorted(new.keys() - old.keys())
    check(added and all(re.fullmatch(r"assets/[\w.-]+-[\w-]{8}\.[a-z0-9]+", k) for k in added),
          "Expected only new hashed assets")
    verify_references(DIST, new)
    backup = SETUP / ("original-2.3.0-" + datetime.now().strftime("%Y%m%d-%H%M%S"))
    backup.mkdir()
    shutil.copytree(ACTIVE, backup / "app-dist")
    check(tree(backup / "app-dist") == old, "Backup does not match upstream archive")
    manifest = {"original": old, "installed": new, "added": added, "untouched": protected_files()}
    (backup / "manifest.json").write_text(json.dumps(manifest, indent=2), "utf-8")
    shutil.copyfile(TOOLS / "restore-original.ps1", backup / "restore-original.ps1")
    (backup / "恢复原版.cmd").write_text(
        '@echo off\npowershell.exe -NoProfile -File "%~dp0restore-original.ps1"\n'
        'if errorlevel 1 (pause & exit /b 1)\npause\n', encoding="ascii", newline="\r\n")
    print("Backed up:", backup)
    for name in added:
        with (DIST / name).open("rb") as source, (ACTIVE / name).open("xb") as target:
            shutil.copyfileobj(source, target)
    check(tree(ACTIVE) == {**new, **old}, "Pre-switch verification failed")
    with tempfile.NamedTemporaryFile(dir=ACTIVE, delete=False, suffix=".tmp") as tmp:
        tmp.write((DIST / INDEX).read_bytes())
        staged = Path(tmp.name)
    check(digest(staged) == new[INDEX] and digest(ACTIVE / INDEX) == STOCK, "Unexpected entry point")
    os.replace(staged, ACTIVE / INDEX)
    verify(backup)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, help="Portable installation folder containing App and _setup")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--install", action="store_true")
    mode.add_argument("--verify", type=Path, metavar="BACKUP")
    mode.add_argument("--check-build", action="store_true")
    args = parser.parse_args()
    if args.check_build:
        verify_references(DIST, tree(DIST))
    else:
        if args.install and not args.root:
            parser.error("--install requires --root")
        ROOT = args.root.resolve() if args.root else args.verify.resolve().parent.parent
        ACTIVE = ROOT / "App/resources/app-dist"
        SETUP = ROOT / "_setup"
        if args.install:
            deploy()
        else:
            backup = args.verify.resolve()
            check(backup.parent == SETUP and backup.name.startswith("original-2.3.0-"),
                  "Expected a backup in the installation's _setup folder")
            verify(backup)
