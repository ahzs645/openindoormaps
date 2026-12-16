from data import *
import math

c = e[l[8344][3]]["nativeCellId"]
y = p[2748][1]
z = p[2748][2]


def flat(a):
    x = a[0]
    return [x, y + (x - p[2748][0]) * (p[2374][1] - y) / (p[2374][0] - p[2748][0]), z]


def make():
    prev = {tuple(p[i]) for i in (2742, 2744, 4026)} | {tuple(l[7626][6][1])}
    new = {t: flat(t) for t in prev}
    checks = [[c, flat(p[2744]), p[2748], [], "cross:" + l[5526][3]]]
    for j in [5522, 5523, 7707, 7627, 7626]:
        a, b, *_ = l[j]
        line = [new.get(tuple(pt), pt) for pt in l[j][-1]]
        for x1, x2 in zip(line, line[1:]):
            if tuple(x1) not in prev and tuple(x2) not in prev:
                checks.append(
                    [c, x1, x2, [v[i][0] for i in [a, b] if len(v[i]) == 1], "path"]
                )
    for x, y, z1 in new.values():
        checks.append([c, [x - 1, y, z1], [x + 1, y, z1], [], "corner"])
    return checks


if __name__ == "__main__":
    json.dump(make(), open("test/batch1.json", "w"))
    print(len(make()))
