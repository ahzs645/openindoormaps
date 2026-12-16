from model import *
import time


def proof(tasks):
    i = 1
    while (base / ("batch%d.json" % i)).exists():
        i += 1
    name = "batch%d.json" % i
    out(name + ".tmp", tasks)
    (base / (name + ".tmp")).rename(base / name)
    result = base / (name + ".checked")
    print("checking", i, len(tasks))
    for _ in range(2400):
        if result.exists():
            break
        time.sleep(0.5)
    r = read(result)
    assert r["inputHash"] == sha(base / name) and r["sourceHash"] == net["source"]
    out("last-receipt.json", r)
    print(Counter(r["results"]))
    return r["results"]


def trial(c, a, b, ends=(), kind="path"):
    a, b = pair(a, b)
    return (c, a, b, tuple(sorted(ends)), kind)


def sq(c, p):
    return trial(c, along(p, (1, 0), -1), along(p, (1, 0), 1), (), "corner")
