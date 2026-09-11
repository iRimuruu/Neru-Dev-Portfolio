"""Sync ArtStation catalog -> assets/projects.json (newest videos first).

Usage:  py sync_artstation.py   (or double-click SYNC_ARTSTATION.bat)
Run this every time you update ArtStation, then refresh the site.
"""
import json
import os
import re
import time
import urllib.request
from html import unescape
from concurrent.futures import ThreadPoolExecutor

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) NeruDevSync/1.0"}
BASE = os.path.dirname(os.path.abspath(__file__))
USER = "nerudev"
CAT_OF = {
    "a0EkJq": ("anim", "Animation"),
    "V8gaWb": ("rig", "Rigging"),
    "q09vnD": ("script", "Scripting"),
}
DATE_PREFIX = {"anim": "Animation", "rig": "Rig test", "script": "Gameplay"}
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
          "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def get(url, timeout=30):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")


def get_json(url):
    return json.loads(get(url))


def clean_yt_title(t, prefix):
    t = (t or "").strip()
    t = re.sub(r"\s+by me\s*$", "", t, flags=re.I)
    m = re.match(r"^(\d{4})\s+(\d{2})\s+(\d{2})(?:\s+\d{2}\s+\d{2}\s+\d{2})?$", t)
    if m:
        y, mo, d = map(int, m.groups())
        if 1 <= mo <= 12:
            return "%s — %s %d, %d" % (prefix, MONTHS[mo - 1], d, y)
    return t or "Untitled video"


def clip_mp4(embed_src):
    try:
        html = unescape(get(embed_src, timeout=30))
    except Exception as e:
        return None, "fetch: %s" % e
    m = re.search(r'https?://[^\s"\'<>]+\.mp4[^\s"\'<>]*', html)
    if not m:
        return None, "no mp4 in embed"
    return m.group(0), None


def main():
    print("Fetching project list...")
    listing = get_json(
        "https://www.artstation.com/users/%s/projects.json?page=1" % USER)
    out = {"updated_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
           "projects": []}
    for p in listing.get("data", []):
        h = p.get("hash_id")
        if h not in CAT_OF:
            raise SystemExit("UNKNOWN ArtStation project %s (%s) — add it to CAT_OF in sync_artstation.py" % (h, p.get("title")))
        key, label = CAT_OF[h]
        print("Project %s (%s)..." % (label, h))
        det = get_json("https://www.artstation.com/projects/%s.json" % h)
        assets = [a for a in det.get("assets", [])
                  if a.get("asset_type") in ("video", "video_clip")]
        clips = [a for a in assets if a.get("asset_type") == "video_clip"]
        mp4s = {}

        def resolve(a):
            src = None
            pe = a.get("player_embedded") or ""
            m = re.search(r"""src=["']([^"']+)["']""", pe)
            if m:
                time.sleep(0.2)
                mp4, err = clip_mp4(m.group(1).replace("&amp;", "&"))
                if err:
                    print("  clip %s: %s" % (a.get("id"), err))
                return a.get("id"), mp4
            print("  clip %s: no embed src" % a.get("id"))
            return a.get("id"), None

        with ThreadPoolExecutor(max_workers=6) as ex:
            for aid, mp4 in ex.map(resolve, clips):
                if mp4:
                    mp4s[aid] = mp4
        print("  clips: %d/%d mp4 resolved" % (len(mp4s), len(clips)))

        entries = []
        for a in assets:
            aid = a.get("id")
            poster = a.get("image_url") or ""
            if a.get("asset_type") == "video_clip":
                if aid not in mp4s:
                    continue
                entries.append({"_aid": aid, "kind": "mp4",
                                "src": mp4s[aid], "poster": poster,
                                "title": ""})
            else:
                pe = a.get("player_embedded") or ""
                yt = re.search(r"youtube-nocookie\.com/embed/"
                               r"([A-Za-z0-9_-]{6,})", pe)
                ytt = re.search(r'title="([^"]+)"', pe)
                if not yt:
                    print("  video %s: no youtube id, skipped" % aid)
                    continue
                entries.append({"_aid": aid, "kind": "yt",
                                "id": yt.group(1), "poster": poster,
                                "title": clean_yt_title(
                                    ytt.group(1) if ytt else "",
                                    DATE_PREFIX.get(key, "Video"))})
        safe = []
        for v in entries:
            if v["kind"] == "mp4" and not v["src"].startswith("https://cdn.artstation.com/"):
                print("  skip mp4 with unexpected host: %s" % v["src"][:80])
                continue
            if not re.match(r"^https://(cdn[ab]?\.artstation\.com|i\.ytimg\.com)/", v.get("poster") or ""):
                print("  skip entry with unexpected poster: %s" % (v.get("poster") or "")[:80])
                continue
            if v["kind"] == "yt" and not re.match(r"^[A-Za-z0-9_-]{11}$", v.get("id") or ""):
                print("  skip entry with bad youtube id: %s" % v.get("id"))
                continue
            safe.append(v)
        entries = safe
        entries.sort(key=lambda v: v["_aid"], reverse=True)
        n = 0
        for v in entries:
            if v["kind"] == "mp4" and not v["title"]:
                n += 1
                v["title"] = "%s %02d" % (label, n)
            del v["_aid"]
        out["projects"].append({
            "key": key,
            "hash": h,
            "title": det.get("title") or label,
            "url": "https://%s.artstation.com/projects/%s" % (USER, h),
            "videos": entries,
        })
        print("  -> %d videos" % len(entries))

    dest = os.path.join(BASE, "assets", "projects.json")
    with open(dest, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    total = sum(len(p["videos"]) for p in out["projects"])
    print("Wrote %s (%d videos total)" % (dest, total))


if __name__ == "__main__":
    main()
