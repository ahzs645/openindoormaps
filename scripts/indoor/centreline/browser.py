"""Read the delivered file offline in Chromium and test the real controls."""

from pathlib import Path
import csv, shutil, sys
from playwright.sync_api import sync_playwright

folder, proof = map(Path, sys.argv[1:3])
proof.mkdir(exist_ok=True, parents=True)
with (folder / "floors.csv").open(encoding="utf-8-sig") as fp:
    floors = [
        (r["Building"], r["Floor"])
        for r in csv.DictReader(fp)
        if int(r["Directory entries"]) > 0
    ]
with sync_playwright() as pw:
    browser = pw.chromium.launch(
        executable_path=shutil.which("chromium"), args=["--no-sandbox"]
    )
    for width, height, dpr in [(1340, 890, 1), (390, 845, 2)]:
        p = browser.new_page(
            viewport={"width": width, "height": height},
            device_scale_factor=dpr,
            has_touch=dpr == 2,
            offline=True,
        )
        errors = []
        p.on("pageerror", lambda e: errors.append(str(e)))
        p.on(
            "request",
            lambda req: errors.append(req.url) if req.url.startswith("http") else None,
        )
        p.set_default_timeout(3500)
        p.set_content((folder / "UNBC-Straightened.html").read_text())

        def check(text):
            msg = p.locator("#summary").inner_text()
            assert text in msg, msg

        check("1 floor change")
        p.click("#old")
        check("85.1 m")
        p.screenshot(
            path=proof / ("previous-" + str(width) + ".png"),
            full_page=True,
            scale="css",
        )
        p.click("#new")
        assert p.locator("#floor").input_value() == "3"
        p.screenshot(
            path=proof / ("building-03-" + str(width) + ".png"),
            full_page=True,
            scale="css",
        )
        p.click("#examples button:nth-of-type(2)")
        p.click("#swap")
        check("Same floor")
        p.click("#examples button:nth-of-type(3)")
        assert len(p.locator("#legs > *").all()) == 5
        for _ in range(4):
            p.click("#next")
        p.screenshot(
            path=proof / ("cross-campus-" + str(width) + ".png"),
            full_page=True,
            scale="css",
        )
        assert "10-3032" in p.locator("#context").inner_text()
        for num, expected in [
            ("07-152", "Hallway stop unavailable"),
            ("10-3034", "floor change"),
            ("10-4034", "floor change"),
            ("10-1504", "New connection"),
        ]:
            p.fill("#destination", num)
            p.press("#destination", "Enter")
            check(expected)
        p.click("#examples button:nth-of-type(4)")
        check("New connection")
        p.screenshot(
            path=proof / ("split-" + str(width) + ".png"), full_page=True, scale="css"
        )
        p.click("#old")
        check("No continuous route")
        p.click("#new")
        check("New connection")
        assert p.evaluate("step === 0 && !!journey")
        p.click("#examples button:nth-of-type(5)")
        check("New connection")
        assert len(floors) == 26
        for building, floor in floors:
            p.select_option("#building", building)
            p.select_option("#floor", floor)
            assert p.locator("#building").input_value() == building, (building, floor)
            assert p.locator("#floor").input_value() == floor
            assert p.evaluate("document.body.scrollWidth<=innerWidth")
        p.click("#plus")
        p.click("#fit")
        p.click("#examples button:nth-of-type(2)")
        p.locator("#plan").scroll_into_view_if_needed()
        # Find a selectable room on the visible canvas, then use pointer events.
        pos = p.evaluate(
            """() => {for(let y=30;y<plan.clientHeight-50;y+=11) for(let x=50;x<plan.clientWidth-50;x+=11) {let i=hit([x,y]); if(i>=0&&i!==src&&i!==dst) return {x,y,i}}}"""
        )
        pt = {"x": pos["x"], "y": pos["y"]}
        if dpr == 2:
            p.tap("#plan", position=pt)
        else:
            p.click("#plan", position=pt)
        assert p.evaluate("selected") == pos["i"]
        assert not errors, errors
        print(
            "PASS",
            width,
            height,
            "DPR",
            dpr,
            "offline inline HTML, comparison, routes, access limits, 26 building floors, no overflow, room selection, no errors",
        )
        p.close()
    browser.close()
