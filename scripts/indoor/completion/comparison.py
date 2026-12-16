"""Capture the actual default route in both modes at identical scale."""

from playwright.sync_api import sync_playwright
from pathlib import Path
import sys, shutil

release = Path(sys.argv[1])
page = (release / "UNBC-Navigator.html").read_text()
with sync_playwright() as pw:
    b = pw.chromium.launch(
        executable_path=shutil.which("chromium"), args=["--no-sandbox"]
    )
    p = b.new_page(viewport={"width": 1420, "height": 836}, offline=True)
    p.set_content(
        """<!doctype html><style>
    *{box-sizing:border-box}body{margin:0;background:#f5f6f3;font-family:Arial,sans-serif;color:#123e35}
    header{padding:20px 40px;color:#e3f5ed;background:#103e36;letter-spacing:1.5px;font-weight:bold;font-size:15px}
    header span{float:right;font-weight:normal} h1{font: bold 37px Georgia;margin:24px 40px 8px}
    main,footer{margin:0 40px;display:flex;gap:24px} section{width:658px}
    h2{display:flex;align-items:center;justify-content:space-between;font-size:20px;margin:16px 0 13px}
    h2 span{font-size:17px;font-weight:normal;color:#41685e}iframe{border:1px solid #c8dbd2;border-radius:12px;width:658px;height:554px;display:block;background:#eaf0ed}
    footer{margin-top:20px;justify-content:space-between;align-items:center;font-size:17px;color:#305d54}
    </style>
    <header>UNBC &nbsp; / &nbsp; PRINCE GEORGE CAMPUS<span>HALLWAY NETWORK &nbsp; / &nbsp; MODEL REVIEW</span></header>
    <h1>Building 03 &nbsp;·&nbsp; Doorway above 03-2058</h1>
    <main><section><h2>Previous<span>84.4 m total trip</span></h2><iframe></iframe></section>
    <section><h2>Revised<span>83.8 m total trip</span></h2><iframe></iframe></section></main>
    <footer><span>From 03-014 via Lift 03. Both views show the same stretch on floor 3.</span><strong>17.42 m aligned through one doorway</strong></footer>"""
    )
    views = []
    for n, f in enumerate(p.frames[1:]):
        f.set_content(page)
        f.add_style_tag(
            content=""".board{display:block!important;position:fixed!important;top:0!important;left:0!important;width:100vw!important;height:100vh!important;z-index:5000!important} canvas{height:100vh!important;width:100vw!important} .zoom{display:none!important}"""
        )
        f.evaluate("choose(1)")
        if not n:
            f.evaluate("compare(false)")
        f.evaluate("view={x:14.2,y:177.0,s:22.5};render()")
        views.append(f.evaluate("view"))
        assert f.evaluate("level.value==='3' && step===1")
        assert ("83.8 m" if n else "84.4 m") in f.locator("#summary").inner_text()
    assert views[0] == views[1], views
    p.screenshot(path=release / "UNBC-Door-comparison.png", full_page=True)
    b.close()
