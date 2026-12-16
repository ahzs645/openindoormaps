"""Read the delivered file offline in Chromium and test the real controls."""

from pathlib import Path
import csv, shutil, sys
from playwright.sync_api import sync_playwright

folder, proof = map(Path, sys.argv[1:3])
proof.mkdir(exist_ok=True, parents=True)
with (folder / "floors.csv").open(encoding="utf-8-sig") as fp:
    directory_floors = [
        (r["Building"], r["Floor"]) for r in csv.DictReader(fp) if int(r["Entries"]) > 0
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
        p.set_content((folder / "UNBC-Navigator.html").read_text())

        def check(text):
            msg = p.locator("#summary").inner_text()
            assert text in msg, msg

        check("1 floor change")
        p.click("#old")
        check("84.4 m")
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
        check("83.8 m")
        assert p.evaluate(
            "journey.kind==='direct' && journey.edges.some(t=>t.id===8418)"
        )

        def trip(i):
            p.click("#examples button:nth-of-type(" + str(i) + ")")
            assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")

        def capture(name):
            p.screenshot(
                path=proof / (name + "-" + str(width) + ".png"),
                full_page=True,
                scale="css",
            )

        trip(2)
        p.click("#swap")
        check("Same floor")
        trip(3)
        assert p.evaluate("journey.legs.length>2")
        for _ in range(p.evaluate("journey.legs.length - 1")):
            p.click("#next")
        assert "10-3032" in p.locator("#context").inner_text()
        trip(4)
        check("Same floor")
        trip(6)
        check("New connection")
        p.click("#old")
        check("No connected hallway stop")
        p.click("#new")
        check("New connection")
        trip(7)
        check("Room access required")
        p.get_by_text("Review model route", exact=True).click()
        check("Amber")
        assert p.evaluate(
            "journey.kind==='model' && journey.legs.some(t=>t.parts.some(s=>s.conditional))"
        )
        capture("room-review")
        p.click("#swap")
        check("Amber")
        p.click("#access")
        check("Room access required")
        trip(8)
        check("shorter original")
        p.click("#fast")
        assert p.evaluate("journey.kind==='direct'")
        p.click("#fast")
        trip(1)
        for num, text in [
            ("07-152", "No verified entrance"),
            ("07-702", "Staff restriction"),
        ]:
            p.fill("#destination", num)
            p.press("#destination", "Enter")
            check(text)
            assert p.evaluate("!journey && selected===dst")
        capture("held")
        trip(1)
        p.fill("#destination", "03-S204")
        p.press("#destination", "Enter")
        check("Room access required")
        p.get_by_text("Review model route", exact=True).click()
        check("Stair disabled")
        check("03-2041")
        capture("stair-door")
        p.click("#access")
        p.fill("#destination", "Native flat landing")
        p.press("#destination", "Enter")
        check("Existing landing")
        trip(1)
        p.fill("#destination", "80e3d57c")
        p.press("#destination", "Enter")
        check("Disabled stair")
        assert p.evaluate("places[dst][0]==='06-S205' && places[dst][3]==='2'")
        p.fill("#destination", "07-152")
        p.press("#destination", "Enter")
        assert p.locator("#floor").input_value() == "0.5"
        assert "Directory 1 · Plan 0.5" in p.locator("#context").inner_text()
        trip(1)
        assert len(directory_floors) == 26
        floors = p.evaluate(
            "Array.from(new Set(shapes.filter(t=>t.idx>=0).map(t=>places[t.idx][2]+'|'+t.floor))).map(t=>t.split('|'))"
        )
        assert len(floors) == 29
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
            "offline inline HTML, comparison, routes, access limits, 29 building/plan combinations, field lookup and level differences, no overflow, room selection, no errors",
        )
        p.close()
    browser.close()
