#!/usr/bin/env python3
"""NoteForge Android build by A.R.J — hardened shell pipeline.

Recursive class glob + compiled-vs-dex assertion, align/sign/verify/checksum
in-pipeline, runtime-only asset whitelist. Signs with the stable A.R.J key
(password via apksigner pass file only; never read or printed here).
"""
import hashlib, pathlib, re, shutil, subprocess, zipfile

ROOT = pathlib.Path.home() / "workspace"
APP = ROOT / "noteforge"
NB = ROOT / "native-build"
BT = NB / "toolchain/android-sdk/build-tools/35.0.0"
JAR = NB / "toolchain/android-sdk/platforms/android-35/android.jar"
JDK = NB / "toolchain/jdk21"
SIGN = ROOT / "native-signing"
EXPECTED = "9aa27638b892a5b50a9501d4039a158b54abbb75e5b633234c76dacfa7e9afdc"
VERSION = "1.0.4"
PKG = "com.arj.noteforge"
import os
env = dict(os.environ, JAVA_HOME=str(JDK),
           PATH=str(JDK / "bin") + ":" + os.environ["PATH"],
           TMPDIR=str(NB / "tmp"))

ASSETS = ["index.html", "style.css", "core.js", "app.js", "guide.js",
          "locale-en.js", "manifest.webmanifest", "icon.svg", "icon-192.png",
          "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png",
          "favicon.ico", "GUIDE.md", "LICENSE", "arj-home.webp",
          "arj-donate.webp"]

def run(cmd, **kw):
    subprocess.run([str(c) for c in cmd], check=True, env=env, **kw)

def sha256(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()

def dex_classes(apk):
    with zipfile.ZipFile(apk) as z:
        dex = z.read("classes.dex")
    tmp = NB / "tmp/_noteforge_classes.dex"
    tmp.parent.mkdir(exist_ok=True)
    tmp.write_bytes(dex)
    out = subprocess.run([str(BT / "dexdump"), str(tmp)], env=env,
                         capture_output=True, text=True, check=True).stdout
    return re.findall(r"Class descriptor\s+:\s+'([^']+)'", out)

def main():
    work = APP / "android" / "build"
    if work.exists():
        shutil.rmtree(work)
    stage = work / "assets"
    stage.mkdir(parents=True)
    for name in ASSETS:
        src = APP / name
        assert src.exists(), src
        shutil.copy2(src, stage / name)
        assert sha256(stage / name) == sha256(src), \
            f"staged asset differs from source: {name}"
    assert (stage / "index.html").exists()

    run([BT / "aapt2", "compile", "--dir", APP / "android" / "res",
         "-o", work / "res.zip"])
    unsigned = work / "unsigned.apk"
    run([BT / "aapt2", "link", "-o", unsigned, "-I", JAR,
         "--manifest", APP / "android" / "AndroidManifest.xml",
         "-A", stage, work / "res.zip"])

    classes_dir = work / "classes"
    classes_dir.mkdir()
    src_file = APP / "android" / "src" / "com" / "arj" / "noteforge" / "MainActivity.java"
    run([JDK / "bin/javac", "-source", "8", "-target", "8",
         "-bootclasspath", JAR, "-d", classes_dir, src_file])
    class_files = sorted(classes_dir.rglob("*.class"))
    assert len(class_files) >= 4, class_files
    expected = {"L" + str(c.relative_to(classes_dir))[:-len(".class")] + ";"
                for c in class_files}
    run([BT / "d8", "--lib", JAR, "--output", work, *map(str, class_files)])
    with zipfile.ZipFile(unsigned, "a", zipfile.ZIP_DEFLATED) as z:
        z.write(work / "classes.dex", "classes.dex")
    in_dex = {c for c in dex_classes(unsigned)
              if c.startswith("L" + PKG.replace(".", "/") + "/")}
    # d8 may add synthetic backport helpers (e.g. try-with-resources);
    # every compiled class must be present, extras must be synthetic only.
    assert expected <= in_dex, ("dex missing", expected - in_dex)
    assert all("$$" in c for c in in_dex - expected), ("dex extra", in_dex - expected)
    expected = in_dex

    aligned = work / "aligned.apk"
    run([BT / "zipalign", "-f", "-p", "4", unsigned, aligned])
    out_dir = APP / "release"
    out_dir.mkdir(exist_ok=True)
    dest = out_dir / f"NoteForge-{VERSION}-android.apk"
    run([BT / "apksigner", "sign", "--ks", SIGN / "arj-release.keystore",
         "--ks-key-alias", "arj-release",
         "--ks-pass", f"file:{SIGN}/apksigner-pass.txt",
         "--key-pass", f"file:{SIGN}/apksigner-pass.txt",
         "--out", dest, aligned])
    v = subprocess.run([str(BT / "apksigner"), "verify", "--verbose",
                        "--print-certs", str(dest)], env=env, check=True,
                       capture_output=True, text=True).stdout
    assert "Verifies" in v
    digest = [l for l in v.splitlines()
              if "SHA-256 digest" in l][0].split(":")[-1].strip()
    assert digest == EXPECTED, digest
    run([BT / "zipalign", "-c", "-p", "4", dest])
    badging = subprocess.run([str(BT / "aapt2"), "dump", "badging", str(dest)],
                             env=env, check=True, capture_output=True,
                             text=True).stdout
    pkg_info = re.search(
        r"package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'",
        badging).groups()
    assert pkg_info == (PKG, "10004", VERSION), pkg_info
    final_dex = {c for c in dex_classes(dest)
                 if c.startswith("L" + PKG.replace(".", "/") + "/")}
    assert final_dex == expected, (final_dex, expected)
    with zipfile.ZipFile(dest) as z:
        shipped = sorted(n[7:] for n in z.namelist()
                         if n.startswith("assets/") and not n.endswith("/"))
        for name in ASSETS:
            digest = hashlib.sha256(z.read("assets/" + name)).hexdigest()
            assert digest == sha256(APP / name), \
                f"APK asset differs from source: {name}"
    assert shipped == sorted(ASSETS), shipped

    notes = out_dir / "RELEASE_NOTES.md"
    notes.write_text(
        "# NoteForge 1.0.4 for Android\n\n"
        "Fast, private notes. No account, no ads, no tracking, "
        "and no network permission: notes stay on the phone.\n\n"
        "- Notes with autosave, Markdown formatting toolbar and preview, "
        "and tickable checklists with progress.\n"
        "- Folders, tags, pinning, note colors, archive, and trash with "
        "30-day recovery.\n"
        "- Instant ranked search across titles, text, tags, and checklist "
        "items; grid/list layouts and sorting.\n"
        "- PIN or password app lock with AES-GCM encrypted on-device "
        "storage and auto-lock.\n"
        "- Backup export/import (merge or replace; imports can never change "
        "the app lock or settings) and Markdown export.\n"
        "- Complete in-app user guide and polished FORGE design with "
        "reduced-motion support.\n"
        "- Hardened Android shell: predictive back, WebView lifecycle "
        "teardown, file-chooser callback cleanup, state-restore fallback, "
        "and runtime-only asset whitelist.\n"
        "- Back law: Back on the main screen asks Stay/Exit; unsaved edits ask "
        "Discard/Keep editing instead of being lost silently.\n"
        "- Hardening: byte-consistent backup limits, quota-aware saves with rollback, imports queued behind the app lock, honest export outcomes, and build-time asset verification.\n"
        "- Removed the standalone credit text from the app "
        "interface; the © A.R.J line under the A.R.J link icons remains.\n"
        "- A.R.J link icons: GitHub, apps home "
        "(https://arj-apps.pages.dev), and coffee donate "
        "(https://arj-donate.pages.dev) circular icons with the updated "
        "padded apps-home artwork and © A.R.J (no year). No Pro checkout "
        "is configured in this release, and no payment is taken in the "
        "app; the free version is complete.\n"
        "- Signed with the A.R.J Android release key. Android only.\n")
    sums = out_dir / "SHA256SUMS"
    sums.write_text("".join(
        f"{sha256(out_dir / name)}  {name}\n"
        for name in (dest.name, "RELEASE_NOTES.md")))
    subprocess.run(["sha256sum", "-c", "SHA256SUMS"], cwd=out_dir,
                   check=True, capture_output=True, text=True)
    print(f"OK {dest} bytes={dest.stat().st_size} sha256={sha256(dest)} "
          f"pkg={pkg_info} dex={sorted(final_dex)} assets={len(shipped)}")

if __name__ == "__main__":
    main()
