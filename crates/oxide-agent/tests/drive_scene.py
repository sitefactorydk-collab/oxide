"""Speaks to the game bridge as Oxide's window does, for `real_games.rs`:
drive_scene.py CHROME HOST_ORIGIN BASE_URL HASH_OF_OLD_MODEL."""

import json
import sys

from playwright.sync_api import sync_playwright

chrome, origin, base, old = sys.argv[1:5]
ARGS = [
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
    # As in Oxide's own windows: a page may show one of this computer.
    "--disable-features=LocalNetworkAccessChecks",
]
HOST = """<!doctype html><body style="margin:0"><iframe id="f" style="border:0;width:640px;height:400px"
 sandbox="allow-scripts allow-same-origin allow-pointer-lock"></iframe><script>
const f = document.getElementById("f");
window.got = [];
window.hello = false;
window.open_ = (url) => { window.got = []; window.hello = false; f.src = url; };
window.addEventListener("message", (e) => {
  if (e.source !== f.contentWindow) return;
  if (e.data.type === "hello") {
    window.hello = true;
    if (e.data.source === "oxide-game")
      f.contentWindow.postMessage({ source: "oxide-host", type: "connect", nonce: "n" }, "*");
  }
  window.got.push(e.data);
});
let next = 1;
window.ask = (type, more, answer) => new Promise((done) => {
  const id = next++;
  const listen = (e) => {
    if (e.data.type === answer && e.data.id === id) {
      window.removeEventListener("message", listen);
      done(e.data);
    }
  };
  window.addEventListener("message", listen);
  f.contentWindow.postMessage({ source: "oxide-host", nonce: "n", type, id, ...more }, "*");
});
window.tell = (m) => f.contentWindow.postMessage({ source: "oxide-host", nonce: "n", ...m }, "*");
</script>"""
problems = []


def said(m):
    # Chrome's remarks on the renderer and on how Oxide frames games aren't the game's.
    ours = "GL Driver Message" in m.text or "can escape its sandboxing" in m.text
    if m.type in ("error", "warning") and not ours:
        problems.append(f"{m.type}: {m.text}")


def close(a, b, by=0.02):
    return all(abs(x - y) <= by for x, y in zip(a, b))


with sync_playwright() as p:
    page = p.chromium.launch(executable_path=chrome, args=ARGS).new_page(
        viewport={"width": 640, "height": 400}
    )
    page.on("console", said)
    page.on("pageerror", lambda e: problems.append(f"uncaught: {e}"))
    page.route(origin + "/**", lambda r: r.fulfill(content_type="text/html", body=HOST))
    page.goto(origin + "/")

    def play(path, ready="window.ready"):
        page.evaluate("(u) => open_(u)", base + path)
        page.wait_for_function("hello", timeout=30_000)
        game = next(f for f in page.frames if f.url.startswith(base))
        game.wait_for_function(ready, timeout=60_000)
        return game

    def tree():
        return page.evaluate("ask('scene', {}, 'scene')")

    def select(id):
        return page.evaluate("(o) => ask('select', { object: o }, 'object')", id)["object"]

    def picked(x, y):
        page.evaluate("got = []")
        page.mouse.click(x, y)
        page.wait_for_function("got.some((m) => m.type === 'object' && m.id === 0)")
        return page.evaluate("got.find((m) => m.type === 'object').object")

    lines = "document.querySelector('oxide-selection path')?.getAttribute('d') ?? ''"

    # ----- A template: entities, groups, picking -----
    game = play("", "window.game?.debug && window.game.time > 0.3")
    nodes = tree()["nodes"]
    assert nodes[0]["type"] == "Scene" and nodes[0]["depth"] == 0, nodes[0]
    ground = next(n for n in nodes if n["name"] == "ground")
    assert ground["entity"] == {"scene": "scenes/level.json", "id": "ground"}
    group = next(n for n in nodes if n.get("group"))
    assert (group["name"], group["group"]) == ("platform", 5), group
    members = [n for n in nodes if n["name"].startswith("platform-")]
    assert len(members) == 5 and all(m["depth"] == group["depth"] + 1 for m in members)
    before = game.evaluate("game.scene.children.length")
    o = select(ground["id"])
    assert o["size"] == [12, 1, 3] and o["position"] == [0, -0.5, 0] and o["bottom"] == -1, o
    assert o["materials"][0]["color"] == "#6f8f5a", o["materials"]
    game.wait_for_function(lines + ".length > 50")
    assert game.evaluate("game.scene.children.length") == before, "the scene stays as it is"
    # The box is where the ground is: its near left top corner.
    corner = game.evaluate("game.debug.screen(-6, 0, 1.5).map((n) => n.toFixed(1)).join(' ')")
    x, y = map(float, corner.split())
    ends = [
        list(map(float, q.split()))
        for q in game.evaluate(lines).replace("M", "|").replace("L", "|").split("|")
        if q
    ]
    assert any(close(q, (x, y), 4) for q in ends), (corner, ends)
    # A click selects, and the game doesn't get it.
    game.evaluate("window.clicks = 0; addEventListener('pointerdown', () => clicks++)")
    page.evaluate("tell({ type: 'pick', on: true })")
    game.wait_for_function("getComputedStyle(document.body).cursor === 'crosshair'")
    x, y = game.evaluate("game.debug.screen(3, -0.5, 1.5)")
    o = picked(x, y)
    assert o["entity"]["id"] == "ground" and o["path"][-1]["name"] == "scenes/level.json", o
    # The player is made by the code, of parts: a click on one means all of him.
    x, y = game.evaluate("game.debug.screen(game.player.x, game.player.y, 0.4)")
    o = picked(x, y)
    assert o["entity"]["id"] == "player" and o["type"] == "Group", o
    assert picked(5, 5) is None, "the sky"
    game.wait_for_function("!document.querySelector('oxide-selection')")
    assert game.evaluate("clicks") == 0
    page.evaluate("tell({ type: 'pick', on: false })")
    game.wait_for_function("getComputedStyle(document.body).cursor !== 'crosshair'")
    page.mouse.click(300, 200)
    assert game.evaluate("clicks") == 1

    # ----- Models: which file, copies, bones -----
    game = play("test-models.html")
    nodes = tree()["nodes"]
    crates = [n for n in nodes if n.get("file") == "assets/models/crate.glb"]
    assert len(crates) == 7, [(n["name"], n.get("file"), n["depth"]) for n in nodes]
    group = next(n for n in nodes if n.get("group"))
    assert group["group"] == 6 and group["triangles"] == 6 * 24, group
    x, y = game.evaluate("spot(3, 0.5, 0)")
    page.evaluate("tell({ type: 'pick', on: true })")
    o = picked(x, y)
    # The holder the game moves, not the mesh deep in the model.
    assert o["name"] == "holder-3" and o["file"] == "assets/models/crate.glb", o
    assert close(o["position"], [3, 0, 0]) and close(o["size"], [1, 1, 1]) and o["bottom"] == 0, o
    # Skinned: the box follows the bones, and the game's own bounds stay unset.
    worm = next(n for n in nodes if n["name"] == "worm")
    o = select(worm["id"])
    assert o["position"][0] == -4 and o["size"][1] > 3.5, o
    assert close(game.evaluate("tall"), [0, 1.7], 0.001), game.evaluate("tall")
    assert game.evaluate("worm.boundingBox === null && worm.geometry.boundingBox === null")
    x, y = game.evaluate("spot(-4, 3.2, 0)")
    assert picked(x, y)["name"] == "worm"
    # Hidden things can't be clicked; instanced ones can.
    x, y = game.evaluate("spot(0, 5, 0)")
    o = picked(x, y)
    assert o["name"] == "bricks" and close(o["size"], [9, 1, 1], 0.1), o

    # ----- Another scene, a camera without perspective, very many objects -----
    game = play("test-many.html")
    nodes = tree()["nodes"]
    assert len(nodes) == 2000 and nodes[0]["name"] == "many", (len(nodes), nodes[0])
    left = sum(n.get("hidden", 0) for n in nodes)
    grouped = sum(1 for n in nodes if n.get("group"))
    assert left + len(nodes) - grouped == game.evaluate("total"), (left, grouped)
    # The last thing beside a deep chain is there too.
    assert any(n["name"] == "beside" for n in nodes)
    game.evaluate("void swap()")
    page.wait_for_timeout(1300)
    nodes = tree()["nodes"]
    assert [n["name"] for n in nodes] == ["second", "ball"], nodes
    page.evaluate("tell({ type: 'pick', on: true })")
    assert picked(320, 200)["name"] == "ball"
    # What was selected goes away with its scene.
    gone = nodes[1]["id"]
    game.evaluate("void swap()")
    page.wait_for_timeout(1300)
    assert select(gone) is None

    # ----- What the AI hears about how things move, and one thing from close by -----
    game = play("test-walkers.html")

    def study(look, ms):
        more = {"look": look, "ms": ms, "maxSide": 600}
        return page.evaluate("(m) => ask('study', m, 'studied')", more)

    seen = study("over", 300)
    said_ = " ".join(seen["notes"])
    assert "“over” is 0.4 × 0.4 × 0.4 m" in said_ and "it moved between x -3." in said_, said_
    assert "over goes over the edge of platform" in said_, said_
    assert "deep is 0.2 m deep in platform" in said_ and "good goes" not in said_, said_
    assert "stuck stays where it is, though the game moves it" in said_, said_
    assert "over stays" not in said_ and "nobody stays" not in said_, said_
    assert "didn't move from its place" in " ".join(study("stuck", 100)["notes"])
    # It fills a good part of the close-up, from a camera 17 m away; the game's view is back.
    red = page.evaluate(
        """async (url) => {
          const i = new Image(); i.src = url; await i.decode();
          const c = document.createElement("canvas"); c.width = i.width; c.height = i.height;
          const g = c.getContext("2d"); g.drawImage(i, 0, 0);
          const d = g.getImageData(0, 0, c.width, c.height).data;
          let n = 0;
          for (let k = 0; k < d.length; k += 4) if (d[k] > 120 && d[k + 1] < 90) n++;
          return n / (c.width * c.height);
        }""",
        seen["data"],
    )
    assert red > 0.05, red
    seen = study("nobody", 100)
    assert seen["data"] is None and "nothing is drawn for it" in seen["notes"][0], seen
    seen = study("elsewhere", 100)
    assert "Nothing in the running game is called" in seen["notes"][0], seen
    assert "over" in seen["notes"][0], seen
    assert study(None, 100)["data"] is None

    # ----- No three.js -----
    play("test-plain.html")
    answer = tree()
    assert answer["nodes"] == [] and "three.js" in answer["problem"], answer
    assert not problems, problems

    # ----- The asset viewer -----
    page.evaluate("(u) => open_(u)", base + "__oxide/viewer.html")
    page.wait_for_function("hello", timeout=30_000)
    crate = {"url": base + "assets/models/crate.glb", "base": base + "assets/models/"}
    was = {"url": base + f"__oxide/old/{old}.glb", "base": base + "assets/models/"}
    page.evaluate("(m) => tell({ type: 'show', models: m })", [was, crate])
    page.wait_for_function("got.some((m) => m.type === 'shown')", timeout=30_000)
    assert page.evaluate("got.find((m) => m.type === 'shown').problems") == [None, None]
    page.wait_for_timeout(500)
    if len(sys.argv) > 5:
        page.screenshot(path=sys.argv[5])
    page.evaluate("(m) => tell({ type: 'thumb', key: 'a', ...m })", crate)
    page.evaluate("(m) => tell({ type: 'thumb', key: 'b', ...m, url: m.url + 'x' })", crate)
    page.wait_for_function("got.filter((m) => m.type === 'thumb').length === 2", timeout=30_000)
    a, b = page.evaluate("got.filter((m) => m.type === 'thumb').map((m) => m.data)")
    assert a.startswith("data:image/png;base64,") and len(a) > 1000 and b is None, (len(a), b)
    # What the AI gets: the front and the side in one picture.
    page.evaluate("(m) => tell({ type: 'look', ...m })", crate)
    page.wait_for_function("got.some((m) => m.type === 'looked')", timeout=30_000)
    seen = page.evaluate("got.find((m) => m.type === 'looked').data")
    assert seen.startswith("data:image/jpeg;base64,") and len(seen) > 5000, len(seen)
    print("scene view and asset viewer: ok")
