#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
预生成 / 更新 B 站用户卡池。

用法：
  python update_pool.py --target 2000      # 补足到 2000 个账号
  python update_pool.py --refresh          # 重新抓取池子里所有账号
  python update_pool.py --seeds-only       # 只收集候选 UID，不抓资料

脚本是断点续传的：每抓 20 个就写一次 pool.json，中途被 412/断网打断后，
重新执行会跳过已经抓过的账号。所有数据都来自 B 站公开接口。
"""

from __future__ import annotations

import argparse
import json
import os
import random
import sys
import time
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
POOL_FILE = BASE_DIR / "pool.json"
SEED_FILE = BASE_DIR / "pool-seeds.json"

# 热门 + 分区排行榜：用视频作者来收集活跃 UID，比纯随机 UID 命中率高得多
RIDS = [
    1, 3, 4, 5, 11, 13, 17, 19, 20, 21, 22, 23, 24, 25, 26, 27,
    28, 29, 30, 31, 32, 33, 34, 36, 37, 38, 39, 40, 41, 42, 43, 44,
]

SEARCH_KEYWORDS = [
    "生活", "游戏", "音乐", "动画", "科技", "美食", "旅行", "电影",
    "舞蹈", "知识", "搞笑", "宠物", "汽车", "健身", "手工", "绘画",
    "摄影", "数码", "鬼畜", "纪录片", "读书", "学习", "职场", "情感",
    "三农", "母婴", "时尚", "美妆", "穿搭", "家居", "户外", "运动",
    "篮球", "足球", "单机游戏", "手游", "原神", "我的世界", "王者荣耀",
    "英雄联盟", "编程", "AI", "Python", "前端", "设计", "乐器", "唱歌",
    "翻唱", "说唱", "街舞", "宅舞", "汉服", "cos", "手办", "模型",
]

# 让同目录的 server.py 可以被 import；它只有 __main__ 时才启动 HTTP。
sys.path.insert(0, str(BASE_DIR))
import server as bili  # noqa: E402


def load_json(path, default):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        return default


def write_json(path, data):
    tmp = path.with_suffix(path.suffix + ".tmp")
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def load_pool():
    data = load_json(POOL_FILE, {})
    cards = data.get("cards") if isinstance(data, dict) else None
    if not isinstance(cards, list):
        cards = []
    valid = []
    seen = set()
    for card in cards:
        if not isinstance(card, dict):
            continue
        uid = str(card.get("uid") or "")
        if not uid or uid in seen:
            continue
        seen.add(uid)
        valid.append(card)
    return valid


def save_pool(cards, seeds=None):
    payload = {
        "version": 1,
        "updatedAt": int(time.time() * 1000),
        "count": len(cards),
        "cards": cards,
    }
    write_json(POOL_FILE, payload)
    if seeds is not None:
        write_json(SEED_FILE, {"count": len(seeds), "uids": seeds})
    print(f"[pool] saved {len(cards)} cards -> {POOL_FILE}", flush=True)


def collect_seeds(target=2600):
    """从热门/排行榜收集活跃 UID，去重后返回。"""
    seeds = []
    seen = set()

    def add(uid):
        uid = str(uid or "").strip()
        if uid.isdigit() and 1 <= len(uid) <= 16 and uid not in seen:
            seen.add(uid)
            seeds.append(uid)

    # 已有池子/种子里的账号优先保留
    for card in load_pool():
        add(card.get("uid"))
    old_seed = load_json(SEED_FILE, {}).get("uids")
    if isinstance(old_seed, list):
        for uid in old_seed:
            add(uid)

    print(f"[seed] start with {len(seeds)} existing", flush=True)

    # 1) 热门：每页 50，最多 40 页
    for pn in range(1, 41):
        if len(seeds) >= target:
            break
        try:
            data = bili.web_api("/x/web-interface/popular", {"ps": 50, "pn": pn})
            items = (data.get("data") or {}).get("list") or []
            if data.get("code") != 0 or not items:
                print(f"[seed] popular pn={pn} empty/code={data.get('code')}", flush=True)
                break
            before = len(seeds)
            for item in items:
                owner = item.get("owner") or {}
                add(owner.get("mid"))
            print(f"[seed] popular pn={pn}: +{len(seeds) - before}, total {len(seeds)}", flush=True)
        except bili.BiliRateLimited as exc:
            print(f"[seed] rate limited: {exc}; stop collecting", flush=True)
            break
        except Exception as exc:
            print(f"[seed] popular pn={pn} error: {exc}", flush=True)
        time.sleep(0.18)

    # 2) 各分区最新投稿：热门只有 700 条左右，这里补足长尾
    for rid in RIDS:
        if len(seeds) >= target:
            break
        for pn in range(1, 6):
            if len(seeds) >= target:
                break
            try:
                data = bili.web_api(
                    "/x/web-interface/newlist",
                    {"rid": rid, "pn": pn, "ps": 50},
                )
                items = (data.get("data") or {}).get("archives") or []
                if data.get("code") != 0 or not items:
                    break
                before = len(seeds)
                for item in items:
                    owner = item.get("owner") or {}
                    add(owner.get("mid"))
                print(f"[seed] newlist rid={rid} pn={pn}: +{len(seeds) - before}, total {len(seeds)}", flush=True)
            except bili.BiliRateLimited as exc:
                print(f"[seed] rate limited: {exc}; stop collecting", flush=True)
                return seeds[:target]
            except Exception as exc:
                print(f"[seed] newlist rid={rid} pn={pn} error: {exc}", flush=True)
                break
            time.sleep(0.18)

    # 3) 用户搜索：补足冷门圈层
    for keyword in SEARCH_KEYWORDS:
        if len(seeds) >= target:
            break
        for page in range(1, 4):
            if len(seeds) >= target:
                break
            try:
                data = bili.web_api(
                    "/x/web-interface/search/type",
                    {"search_type": "bili_user", "keyword": keyword, "page": page},
                )
                result = (data.get("data") or {}).get("result") or []
                if data.get("code") != 0 or not result:
                    break
                before = len(seeds)
                for item in result:
                    add(item.get("mid"))
                print(f"[seed] user search {keyword} p{page}: +{len(seeds) - before}, total {len(seeds)}", flush=True)
            except bili.BiliRateLimited as exc:
                print(f"[seed] rate limited: {exc}; stop collecting", flush=True)
                return seeds[:target]
            except Exception as exc:
                print(f"[seed] user search {keyword} p{page} error: {exc}", flush=True)
                break
            time.sleep(0.2)

    # 4) 全站排行榜，补充不同圈层
    try:
        data = bili.web_api("/x/web-interface/ranking/v2", {"rid": 0, "type": "all"})
        items = (data.get("data") or {}).get("list") or []
        for item in items:
            owner = item.get("owner") or {}
            add(owner.get("mid"))
        print(f"[seed] rank all: total {len(seeds)}", flush=True)
    except Exception as exc:
        print(f"[seed] rank all error: {exc}", flush=True)

    # 4) 分区排行榜
    for rid in RIDS:
        if len(seeds) >= target:
            break
        try:
            data = bili.web_api("/x/web-interface/ranking/v2", {"rid": rid, "type": "all"})
            items = (data.get("data") or {}).get("list") or []
            if data.get("code") != 0 or not items:
                continue
            before = len(seeds)
            for item in items:
                owner = item.get("owner") or {}
                add(owner.get("mid"))
            print(f"[seed] rank rid={rid}: +{len(seeds) - before}, total {len(seeds)}", flush=True)
        except bili.BiliRateLimited as exc:
            print(f"[seed] rate limited: {exc}; stop collecting", flush=True)
            break
        except Exception as exc:
            print(f"[seed] rank rid={rid} error: {exc}", flush=True)
        time.sleep(0.18)

    return seeds[:target]


def random_seed_uids(count):
    """生成一批随机/新号段 UID，用来把池子从“全是排行榜大 UP”拉回真实分布。"""
    seeds = []
    seen = set()

    def add(uid):
        uid = str(uid)
        if uid not in seen:
            seen.add(uid)
            seeds.append(uid)

    # 当前 16 位活跃号段。这里大多数是 0 投稿的新号，抓取很快，正好做 N 卡保底。
    # 16 位号段按 2097152 的间隔成段出现，连续取 3 段，保证 2000 池子有足够候选。
    for interval in range(3):
        base = 3745026337147319 + interval * 2097152
        for offset in range(1000):
            add(base + offset)

    # 2024 年前后的 16 位号段，偶尔能碰到有内容的老号。
    for offset in range(20):
        add(3546621134506684 + offset)

    # 10 位老号段：1.0e9–1.25e9，仍有大量真实用户。
    while len(seeds) < count:
        add(random.randint(1_000_000_000, 1_250_000_000))

    return seeds[:count]


def fetch_card(uid, page_budget=30, time_budget=25.0):
    profile = bili.fetch_profile(uid)
    if not profile:
        return None
    # 0 投稿的号不需要再请求视频列表，否则 2000 个池子会被慢请求拖死。
    if bili.num(profile.get("archive_count")) > 0:
        videos = bili.fetch_videos(uid, (profile.get("card") or {}).get("name", ""), page_budget=page_budget, time_budget=time_budget)
    else:
        videos = {
            "count": 0, "fetched": 0, "exact": True, "pages": 0,
            "totalViews": 0, "maxViews": 0, "topVideo": None, "topVideos": [],
        }
    out = bili.build_card(uid, profile, videos)
    out["pooledAt"] = int(time.time() * 1000)
    out["poolSource"] = "popular+ranking+random"
    return out


def update_pool(target=2000, refresh=False):
    cards = load_pool()
    by_uid = {str(c.get("uid")): c for c in cards}
    seeds = load_json(SEED_FILE, {}).get("uids") if not refresh else []
    if not isinstance(seeds, list) or not seeds:
        seeds = collect_seeds(target=max(target + 600, 2600))

    # 排行榜种子只留 40 个，避免池子被大 UP 主统治；其余用随机/新号段补足。
    seeds = [str(uid) for uid in seeds if str(uid).isdigit()]
    if len(seeds) > 40:
        random.shuffle(seeds)
        seeds = seeds[:40]
    need = max(0, target * 2 - len(seeds))
    seeds.extend(random_seed_uids(need))

    # 去重，已有池子里的账号优先
    ordered = []
    seen = set()
    for card in cards:
        uid = str(card.get("uid") or "")
        if uid and uid not in seen:
            seen.add(uid)
            ordered.append(uid)
    for uid in seeds:
        uid = str(uid)
        if uid and uid not in seen:
            seen.add(uid)
            ordered.append(uid)

    print(f"[pool] candidates={len(ordered)}, existing={len(cards)}, target={target}, refresh={refresh}", flush=True)

    if refresh:
        work = [str(c.get("uid")) for c in cards]
    else:
        work = ordered

    processed = 0
    consecutive_errors = 0
    for uid in work:
        if not refresh and len(by_uid) >= target:
            break
        if not refresh and uid in by_uid:
            continue

        try:
            card = fetch_card(uid)
            consecutive_errors = 0
        except bili.BiliRateLimited as exc:
            print(f"[pool] rate limited at {uid}: {exc}; cooldown 30s", flush=True)
            time.sleep(30)
            continue
        except Exception as exc:
            consecutive_errors += 1
            print(f"[pool] {uid} error: {type(exc).__name__}: {exc}", flush=True)
            if consecutive_errors >= 8:
                print("[pool] too many consecutive errors, saving and stopping", flush=True)
                break
            time.sleep(1)
            continue

        if not card:
            print(f"[pool] {uid} skipped (no profile)", flush=True)
            continue

        by_uid[str(card["uid"])] = card
        processed += 1

        if processed % 20 == 0:
            save_pool(list(by_uid.values()), seeds)
            print(f"[pool] progress {len(by_uid)}/{target}", flush=True)

        time.sleep(0.12)

    save_pool(list(by_uid.values()), seeds)
    print(f"[pool] done: {len(by_uid)} cards, processed {processed} this run", flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--target", type=int, default=2000)
    parser.add_argument("--refresh", action="store_true", help="刷新池子里所有账号")
    parser.add_argument("--seeds-only", action="store_true", help="只收集候选 UID")
    args = parser.parse_args()

    if args.seeds_only:
        seeds = collect_seeds(target=max(args.target + 600, 2600))
        write_json(SEED_FILE, {"count": len(seeds), "uids": seeds})
        print(f"[seed] saved {len(seeds)} -> {SEED_FILE}", flush=True)
        return

    update_pool(target=args.target, refresh=args.refresh)


if __name__ == "__main__":
    main()
