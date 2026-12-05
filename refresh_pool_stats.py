#!/usr/bin/env python3
"""Refresh pool stats by crawling every public video page.

Only total views / max views / top videos are updated. Accounts with no
public uploads are left at zero without extra requests.
"""
import argparse
import json
import sys
import time
from pathlib import Path

import server

POOL = Path(__file__).resolve().parent / "pool.json"


def save(data):
    tmp = POOL.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(POOL)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only-uid", default="")
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()

    data = json.loads(POOL.read_text(encoding="utf-8"))
    cards = data.get("cards", [])
    if args.only_uid:
        cards = [c for c in cards if str(c.get("uid")) == str(args.only_uid)]
    if args.limit:
        cards = cards[: args.limit]

    changed = 0
    total = len(cards)
    started = time.time()
    for i, card in enumerate(cards, 1):
        uid = str(card.get("uid") or "")
        posts = int(card.get("posts") or 0)
        if not uid:
            continue
        if posts <= 0:
            card.update({
                "views": 0, "maxViews": 0, "viewsEstimated": False,
                "fetchedVideos": 0, "videoCount": 0, "topVideo": None, "topVideos": [],
            })
        else:
            try:
                videos = server.fetch_videos(uid, str(card.get("name") or ""), page_budget=30, time_budget=25.0)
                card.update({
                    "views": int(videos.get("totalViews") or 0),
                    "maxViews": int(videos.get("maxViews") or 0),
                    "viewsEstimated": not bool(videos.get("exact")),
                    "fetchedVideos": int(videos.get("fetched") or 0),
                    "videoCount": int(videos.get("count") or posts),
                    "topVideo": videos.get("topVideo"),
                    "topVideos": videos.get("topVideos") or [],
                })
            except Exception as exc:
                print(f"[{i}/{total}] {uid} ERROR {exc}", flush=True)
                continue
        changed += 1
        if i % 5 == 0 or i == total:
            save(data)
            print(f"[{i}/{total}] {uid} views={card.get('views')} max={card.get('maxViews')} exact={not card.get('viewsEstimated')} elapsed={int(time.time()-started)}s", flush=True)

    save(data)
    print(f"done: {changed}/{total} cards, {int(time.time()-started)}s", flush=True)


if __name__ == "__main__":
    main()
