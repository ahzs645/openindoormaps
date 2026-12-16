from pathlib import Path
import sys

root = Path(__file__).parent
out = Path(sys.argv[1])


def get(n):
    return (root / n).read_text()


data = (out / "display.json").read_text()
html = (
    get("map.html")
    .replace("/*ROUTER*/", get("router.js"))
    .replace(
        '<script src="viewer.js"></script>', "<script>" + get("viewer.js") + "</script>"
    )
    .replace("/*DATA*/", data.replace("</", "<\\/"))
)
assert "/*DATA*/" not in html and get("viewer.js") in html
(out / "UNBC-Straightened.html").write_text(html)
