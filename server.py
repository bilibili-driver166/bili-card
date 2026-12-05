#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
B 站用户抽卡机 · 本地服务
============================================================
- 托管 index.html / styles.css / app.js
- 代理 B 站公开接口（浏览器直连会被 CORS 拦截）
- 把公开数据整理成一张卡（六维、战力、稀有度）

只读取公开数据，不使用任何登录 Cookie。
运行：python server.py
"""

import hashlib
import http.client
import json
import gzip
import math
import mimetypes
import os
import random
import re
import secrets
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
PORT = int(os.environ.get("PORT", "4173"))
HOST = os.environ.get("HOST", "127.0.0.1")
ALLOW_ORIGIN = os.environ.get("ALLOW_ORIGIN", "*")

APPKEY = os.environ.get("BILI_APPKEY", "1d8b6e7d45233436")
APPSECRET = os.environ.get("BILI_APPSECRET", "560c52ccd288fed045859ed18bffd973")

UA_WEB = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)
UA_APP = (
    "Mozilla/5.0 BiliDroid/8.13.0 (bbcallen@gmail.com) os/android "
    "model/phone mobi_app/android build/8130300 channel/master "
    "innerVer/8130300 osVer/13 network/2"
)

RARITY_ORDER = {"N": 0, "R": 1, "SR": 2, "SSR": 3, "UR": 4}

CAPS = {
    "fans": 20_000_000,
    "posts": 1_000,
    "following": 5_000,
    "likes": 150_000_000,
    "views": 12_000_000_000,
    "max": 60_000_000,
}

WEIGHTS = {
    "fans": 0.28,
    "posts": 0.10,
    "following": 0.05,
    "likes": 0.24,
    "views": 0.22,
    "max": 0.11,
}

# 16 位 UID 的号段。当前号段 + 一个已知有内容的旧号段。
SIXTEEN_BASES = [
    (3745026337147319, 1000, 85),
    (3546621134506684, 20, 15),
]

CACHE = {}
CACHE_LOCK = threading.Lock()
CACHE_TTL = 10 * 60
DRAW_LOCK = threading.Lock()

# L1 卡片缓存：成功抓到的卡会落盘，服务重启后仍能兜底
CACHE_FILE = BASE_DIR / "card-cache.json"
CACHE_DIRTY = 0

# L2 预生成保底池：pool.json 由 update_pool.py 维护
POOL_FILE = BASE_DIR / "pool.json"
POOL = []
POOL_LOCK = threading.Lock()


# ---------------------------------------------------------------------------
# 基础工具
# ---------------------------------------------------------------------------

def num(value):
    try:
        n = float(value)
        return int(n) if n > 0 and math.isfinite(n) else 0
    except (TypeError, ValueError):
        return 0


def clamp(value, low, high):
    return max(low, min(high, value))


def md5(text):
    return hashlib.md5(text.encode("utf-8")).hexdigest()


# ---------------------------------------------------------------------------
# 本地缓存 / 预生成保底池
# ---------------------------------------------------------------------------

def load_pool_file():
    """加载 pool.json；坏文件/不存在时返回空列表，不影响服务启动。"""
    global POOL
    try:
        with open(POOL_FILE, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        cards = data.get("cards") if isinstance(data, dict) else None
        if isinstance(cards, list):
            POOL = [
                c for c in cards
                if isinstance(c, dict) and str(c.get("uid") or "").isdigit()
            ]
    except Exception:
        POOL = []
    print(f"[pool] loaded {len(POOL)} cards", flush=True)


def load_cache_file():
    """加载 L1 缓存；过期也保留，作为限流时的兜底。"""
    try:
        with open(CACHE_FILE, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        cards = data.get("cards") if isinstance(data, dict) else None
        if not isinstance(cards, list):
            return
        now = time.time()
        with CACHE_LOCK:
            for card in cards:
                if not isinstance(card, dict):
                    continue
                uid = str(card.get("uid") or "")
                if not uid.isdigit():
                    continue
                CACHE[uid] = {"value": card, "expires": now + CACHE_TTL}
    except Exception:
        pass


def save_cache(force=False):
    """把内存缓存写到 card-cache.json，最多保留 800 张。"""
    global CACHE_DIRTY
    with CACHE_LOCK:
        if not force and CACHE_DIRTY < 8:
            return
        cards = [dict(item["value"]) for item in CACHE.values()]
        CACHE_DIRTY = 0
    cards.sort(key=lambda c: int(c.get("pulledAt") or 0), reverse=True)
    payload = {
        "version": 1,
        "updatedAt": int(time.time() * 1000),
        "count": len(cards[:800]),
        "cards": cards[:800],
    }
    try:
        tmp = CACHE_FILE.with_suffix(".tmp")
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False, indent=1)
        os.replace(tmp, CACHE_FILE)
    except Exception:
        # 缓存写失败不影响抽卡
        pass


def cache_put(card):
    global CACHE_DIRTY
    uid = str(card.get("uid") or "")
    if not uid:
        return
    with CACHE_LOCK:
        CACHE[uid] = {"value": dict(card), "expires": time.time() + CACHE_TTL}
        CACHE_DIRTY += 1
    save_cache()


def pick_fallback(count, used):
    """先从 L1 缓存，再从 L2 池子补卡；返回副本并标记 cached/fromPool。"""
    if count <= 0:
        return []

    pool = []
    with CACHE_LOCK:
        for item in CACHE.values():
            card = item.get("value")
            if isinstance(card, dict):
                pool.append(card)
    with POOL_LOCK:
        pool.extend(POOL)

    random.shuffle(pool)
    picked = []
    seen = set(used)
    for card in pool:
        uid = str(card.get("uid") or "")
        if not uid or uid in seen:
            continue
        seen.add(uid)
        copy = dict(card)
        copy["cached"] = True
        copy["fromPool"] = True
        copy["pulledAt"] = int(time.time() * 1000)
        picked.append(copy)
        if len(picked) >= count:
            break
    return picked


PITY_LIMIT = 100
PITY_RARITIES = ("SSR", "UR")

PACK_DEFS = {
    "standard": {
        "name": "标准卡包",
        "desc": "全站随机，实时抓取",
        "dailyLimit": 0,
    },
    "newbie": {
        "name": "萌新卡包",
        "desc": "粉丝 < 1000、投稿 ≤ 5 的普通用户",
        "dailyLimit": 0,
    },
    "famous": {
        "name": "知名 UP 主卡包",
        "desc": "粉丝 ≥ 10 万且有投稿",
        "dailyLimit": 3,
    },
    "legend": {
        "name": "传说卡包",
        "desc": "只出 SSR / UR",
        "dailyLimit": 1,
    },
}
PACK_ORDER = ("standard", "newbie", "famous", "legend")


def card_matches_pack(pack, card):
    if not isinstance(card, dict):
        return False
    if pack == "newbie":
        return num(card.get("fans")) < 1000 and num(card.get("posts")) <= 5
    if pack == "famous":
        return num(card.get("fans")) >= 100000 and num(card.get("posts")) > 0
    if pack == "legend":
        return card.get("rarity") in PITY_RARITIES
    return True


def pick_pack_cards(pack, count, used=None):
    """从缓存/池子里按卡包条件取卡；特殊卡包不实时抓 B 站，保证条件命中。"""
    used = set(used or ())
    pool = []
    with CACHE_LOCK:
        for item in CACHE.values():
            card = item.get("value")
            if isinstance(card, dict):
                pool.append(card)
    with POOL_LOCK:
        pool.extend(POOL)

    candidates = [card for card in pool if card_matches_pack(pack, card)]
    random.shuffle(candidates)
    picked = []
    for card in candidates:
        uid = str(card.get("uid") or "")
        if not uid or uid in used:
            continue
        used.add(uid)
        copy = dict(card)
        copy["cached"] = False
        copy["fromPool"] = True
        copy["pack"] = pack
        copy["pulledAt"] = int(time.time() * 1000)
        picked.append(copy)
        if len(picked) >= count:
            break

    if len(picked) < count and candidates:
        # 卡包池较小时允许重复，保证十连不会缺位
        while len(picked) < count:
            card = random.choice(candidates)
            copy = dict(card)
            copy["cached"] = False
            copy["fromPool"] = True
            copy["pack"] = pack
            copy["pulledAt"] = int(time.time() * 1000)
            picked.append(copy)

    return picked


def pick_pity_card(used):
    """从缓存/池子里取一张 SSR 或 UR，作为 100 抽保底。"""
    pool = []
    with CACHE_LOCK:
        for item in CACHE.values():
            card = item.get("value")
            if isinstance(card, dict):
                pool.append(card)
    with POOL_LOCK:
        pool.extend(POOL)

    candidates = [
        card for card in pool
        if isinstance(card, dict) and card.get("rarity") in PITY_RARITIES
    ]
    random.shuffle(candidates)
    for card in candidates:
        uid = str(card.get("uid") or "")
        if not uid or uid in used:
            continue
        copy = dict(card)
        copy["cached"] = False
        copy["fromPool"] = True
        copy["pity"] = True
        copy["pulledAt"] = int(time.time() * 1000)
        return copy
    return None


def apply_pity(cards, pity):
    """按顺序结算保底：pity 是抽卡前“距离上次 SSR+”的计数。"""
    since = int(clamp(pity, 0, PITY_LIMIT - 1))
    used = {str(card.get("uid") or "") for card in cards if card.get("uid")}

    for index, card in enumerate(cards):
        if since >= PITY_LIMIT - 1:
            high = pick_pity_card(used)
            if high:
                used.add(str(high["uid"]))
                cards[index] = high
                card = high

        if card.get("rarity") in PITY_RARITIES:
            since = 0
        else:
            since += 1

    return cards, since


# ---------------------------------------------------------------------------
# B 站 HTTP 客户端
# ---------------------------------------------------------------------------
# 本机代理对 B 站是通的，但每次新建 TLS 连接都要 ~4.7s；复用 keep-alive
# 连接后单次请求约 0.07s。这里按“线程 + 目标域名”维护长连接。
# ---------------------------------------------------------------------------

def _proxy_config():
    raw = (
        os.environ.get("HTTPS_PROXY")
        or os.environ.get("https_proxy")
        or os.environ.get("HTTP_PROXY")
        or os.environ.get("http_proxy")
        or urllib.request.getproxies().get("https")
        or urllib.request.getproxies().get("http")
        or ""
    )
    if not raw:
        return None
    parsed = urllib.parse.urlparse(raw if "://" in raw else "http://" + raw)
    if not parsed.hostname:
        return None
    headers = {}
    if parsed.username:
        import base64
        token = f"{parsed.username}:{parsed.password or ''}".encode("utf-8")
        headers["Proxy-Authorization"] = "Basic " + base64.b64encode(token).decode("ascii")
    return parsed.hostname, parsed.port or 8080, headers


PROXY = _proxy_config()
SSL_CONTEXT = ssl.create_default_context()


class BiliRateLimited(RuntimeError):
    """B 站明确返回 412/429 或风控 code，立即停止重试。"""


class BiliHttp:
    def __init__(self):
        self.local = threading.local()

    def _connections(self):
        if not hasattr(self.local, "connections"):
            self.local.connections = {}
        return self.local.connections

    def _new_connection(self, host):
        if PROXY:
            proxy_host, proxy_port, proxy_headers = PROXY
            conn = http.client.HTTPSConnection(
                proxy_host,
                proxy_port,
                timeout=12,
                context=SSL_CONTEXT,
            )
            conn.set_tunnel(host, 443, headers=proxy_headers)
            return conn
        return http.client.HTTPSConnection(host, 443, timeout=12, context=SSL_CONTEXT)

    def _get_connection(self, host):
        connections = self._connections()
        conn = connections.get(host)
        if conn is None:
            conn = self._new_connection(host)
            connections[host] = conn
        return conn

    def _drop(self, host):
        connections = self._connections()
        conn = connections.pop(host, None)
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass

    def get_json(self, host, path, headers):
        last_error = None
        for attempt in range(2):
            conn = self._get_connection(host)
            try:
                conn.request(
                    "GET",
                    path,
                    headers={
                        "Host": host,
                        "Accept": "application/json, text/plain, */*",
                        "Accept-Encoding": "identity",
                        "Connection": "keep-alive",
                        **headers,
                    },
                )
                response = conn.getresponse()
                body = response.read()
                if response.status in (412, 429):
                    self._drop(host)
                    raise BiliRateLimited(f"B站接口风控 HTTP {response.status}")
                if response.status != 200:
                    raise RuntimeError(f"B站接口 HTTP {response.status}")
                return json.loads(body.decode("utf-8"))
            except BiliRateLimited:
                raise
            except Exception as exc:
                last_error = exc
                self._drop(host)
                # 连接可能被代理/服务端回收，换一条新连接重试一次
        raise last_error if last_error else RuntimeError("B站接口请求失败")


BILI_HTTP = BiliHttp()


def request_json(host, path, headers):
    return BILI_HTTP.get_json(host, path, headers)


def web_api(path, params=None):
    params = {k: v for k, v in (params or {}).items() if v not in (None, "")}
    query = urllib.parse.urlencode(params, quote_via=urllib.parse.quote)
    path = path + ("?" + query if query else "")
    return request_json(
        "api.bilibili.com",
        path,
        {
            "User-Agent": UA_WEB,
            "Referer": "https://www.bilibili.com/",
            "Origin": "https://www.bilibili.com",
        },
    )


def app_api(path, params=None):
    params = dict(params or {})
    params.update(
        {
            "appkey": APPKEY,
            "build": "8130300",
            "mobi_app": "android",
            "platform": "android",
            "ts": str(int(time.time())),
        }
    )
    query = "&".join(
        f"{key}={urllib.parse.quote(str(params[key]), safe='')}"
        for key in sorted(params)
    )
    sign = md5(query + APPSECRET)
    path = f"{path}?{query}&sign={sign}"
    return request_json(
        "app.biliapi.com",
        path,
        {"User-Agent": UA_APP, "Referer": "https://www.bilibili.com/"},
    )


# ---------------------------------------------------------------------------
# 抓取
# ---------------------------------------------------------------------------

def fetch_profile(uid):
    try:
        data = web_api("/x/web-interface/card", {"mid": uid})
        if not isinstance(data, dict):
            return None
        code = data.get("code")
        if code in (-412, -799, -352):
            raise BiliRateLimited(f"B站接口风控 code {code}")
        if code != 0:
            return None
        payload = data.get("data") or {}
        return payload if payload.get("card") else None
    except BiliRateLimited:
        raise
    except Exception:
        return None


def fetch_videos(uid, owner_name="", page_budget=5, time_budget=5.0):
    started = time.time()
    aid = ""
    count = 0
    has_next = False
    exact = False
    items = []
    pages = 0

    try:
        while pages < page_budget:
            params = {"vmid": uid, "order": "click", "ps": "20"}
            if aid:
                params["aid"] = aid
            data = app_api("/x/v2/space/archive/cursor", params)
            if not isinstance(data, dict) or data.get("code") != 0:
                break
            payload = data.get("data") or {}
            count = num(payload.get("count"))
            batch = payload.get("item") if isinstance(payload.get("item"), list) else []
            items.extend(batch)
            pages += 1
            has_next = bool(payload.get("has_next"))

            if not has_next or len(items) >= count or not batch:
                exact = True
                break
            if time.time() - started > time_budget:
                break

            last = batch[-1]
            if not isinstance(last, dict) or not last.get("param"):
                break
            aid = str(last["param"])
    except BiliRateLimited:
        raise
    except Exception:
        pass

    seen = set()
    unique = []
    for item in items:
        key = str(item.get("param") or item.get("bvid") or item.get("title") or "")
        if not key or key in seen:
            continue
        seen.add(key)
        unique.append(item)
    items = unique

    # 合作投稿会出现在多个 UP 的空间里，但 B 站个人页的总播放只算
    # 自己作为第一作者的稿件。app 接口里合作稿 author 形如
    # "江肥肠 等联合创作"，用作者名过滤掉别人的合作稿。
    owned = []
    for item in items:
        author = str(item.get("author") or "")
        if "等联合创作" in author:
            first = author.split("等联合创作")[0].strip()
            if owner_name and first != owner_name:
                continue
        owned.append(item)
    if owned:
        items = owned

    plays = [num(item.get("play")) for item in items]
    total = sum(plays)
    maximum = max(plays) if plays else 0

    # 未读全时只显示已读稿件的实际总和，不再用尾部均值外推：
    # 20 条样本外推会把总播放放大到几千万甚至上亿，和 B 站主页差距很大。
    # 需要精确值时由 refresh_pool_stats.py 逐条爬完。
    total = max(total, maximum)

    def clean(item):
        cover = str(item.get("cover") or item.get("pic") or "")
        if cover.startswith("http:"):
            cover = "https:" + cover[5:]
        return {
            "title": item.get("title") or "",
            "bvid": item.get("bvid") or "",
            "aid": str(item.get("param") or ""),
            "play": num(item.get("play")),
            "cover": cover,
            "duration": num(item.get("duration")),
            "publishText": item.get("publish_time_text") or "",
            "tname": item.get("tname") or "",
        }

    return {
        "count": count or len(items),
        "fetched": len(items),
        "exact": exact,
        "pages": pages,
        "totalViews": total,
        "maxViews": maximum,
        "topVideo": clean(items[0]) if items else None,
        "topVideos": [clean(item) for item in items[:3]],
        "error": None,
    }


# ---------------------------------------------------------------------------
# 评分与稀有度
# ---------------------------------------------------------------------------

def log_score(value, cap):
    if not value or value <= 0:
        return 0.0
    return clamp((math.log10(1 + value) / math.log10(1 + cap)) * 100, 0, 100)


def rarity_from_power(power):
    if power >= 88:
        return "UR"
    if power >= 74:
        return "SSR"
    if power >= 55:
        return "SR"
    if power >= 34:
        return "R"
    return "N"


def make_serial(uid):
    return str(int(md5(str(uid))[:6], 16) % 1_000_000).zfill(6)


def build_card(uid, profile, videos):
    card = profile.get("card") or {}
    data = profile or {}

    fans = num(data.get("follower") or card.get("fans"))
    following = num(card.get("attention") or data.get("following"))
    likes = num(data.get("like_num"))
    posts = num(data.get("archive_count") or (videos or {}).get("count"))
    level_info = card.get("level_info") or {}
    level = num(level_info.get("current_level"))
    uid_text = str(uid)
    uid_len = len(uid_text)
    is_16 = uid_len >= 16

    stats = {
        "fans": fans,
        "posts": posts,
        "following": following,
        "likes": likes,
        "views": num((videos or {}).get("totalViews")),
        "max": num((videos or {}).get("maxViews")),
    }
    scores = {key: log_score(value, CAPS[key]) for key, value in stats.items()}

    weighted = sum(scores[key] * WEIGHTS[key] for key in WEIGHTS)
    level_bonus = min(8, level * 1.1)
    power = clamp(weighted + level_bonus, 0, 100)

    rarity = rarity_from_power(power)

    face = str(card.get("face") or "")
    if face.startswith("http:"):
        face = "https:" + face[5:]

    return {
        "uid": uid_text,
        "uidLen": uid_len,
        "is16": is_16,
        "scoringVersion": 2,
        "name": str(card.get("name") or f"UID {uid_text}"),
        "face": face,
        "sign": str(card.get("sign") or ""),
        "sex": str(card.get("sex") or ""),
        "level": level,
        "fans": stats["fans"],
        "following": stats["following"],
        "likes": stats["likes"],
        "posts": stats["posts"],
        "views": stats["views"],
        "maxViews": stats["max"],
        "viewsEstimated": bool(videos and not videos.get("exact") and videos.get("fetched", 0) > 0),
        "fetchedVideos": (videos or {}).get("fetched", 0),
        "videoCount": (videos or {}).get("count", posts),
        "topVideo": (videos or {}).get("topVideo"),
        "topVideos": (videos or {}).get("topVideos", []),
        "scores": {key: round(value, 1) for key, value in scores.items()},
        "power": round(power, 1),
        "rarity": rarity,
        "rarityIndex": RARITY_ORDER[rarity],
        "serial": make_serial(uid_text),
        "vip": bool((card.get("vip") or {}).get("vipStatus") == 1),
        "vipLabel": ((card.get("vip") or {}).get("label") or {}).get("text") or "",
        "official": (
            (card.get("official_verify") or {}).get("desc")
            if (card.get("official_verify") or {}).get("type", 0) > 0
            else ""
        ),
        "nameplate": (card.get("nameplate") or {}).get("name") or "",
        "pulledAt": int(time.time() * 1000),
    }


# ---------------------------------------------------------------------------
# 随机 UID
# ---------------------------------------------------------------------------

def rand_below(n):
    return secrets.randbelow(n)


def random_sixteen_uid():
    total = sum(weight for _, _, weight in SIXTEEN_BASES)
    roll = random.random() * total
    chosen = SIXTEEN_BASES[0]
    for base, span, weight in SIXTEEN_BASES:
        roll -= weight
        if roll <= 0:
            chosen = (base, span, weight)
            break
    base, span, _ = chosen
    return str(base + rand_below(span))


def random_uid():
    roll = random.random()

    # 5%：16 位新号段（2022 年后）
    if roll >= 0.95:
        return random_sixteen_uid()

    # 3%：1–5 位远古号
    if roll < 0.03:
        return str(rand_below(99_999) + 1)

    # 10%：6 位（老用户密度高）
    if roll < 0.13:
        return str(rand_below(900_000) + 100_000)

    # 15%：7 位
    if roll < 0.28:
        return str(rand_below(9_000_000) + 1_000_000)

    # 20%：8 位
    if roll < 0.48:
        return str(rand_below(90_000_000) + 10_000_000)

    # 27%：9 位
    if roll < 0.75:
        return str(rand_below(900_000_000) + 100_000_000)

    # 20%：10 位（老号段上限约 13 亿）
    return str(rand_below(250_000_000) + 1_000_000_000)


# ---------------------------------------------------------------------------
# 抽一张卡
# ---------------------------------------------------------------------------

def draw_one(quick=False, exclude=None):
    max_attempts = 8 if quick else 10
    require_interesting_until = 3 if quick else 5
    last_valid = None
    exclude = exclude or set()

    for attempt in range(max_attempts):
        uid = random_uid()
        if uid in exclude:
            continue

        with CACHE_LOCK:
            cached = CACHE.get(uid)
        if cached and cached["expires"] > time.time():
            card = dict(cached["value"])
            card.update({"cached": True, "attempts": attempt + 1})
            return card

        profile = fetch_profile(uid)
        if not profile:
            continue

        card_data = profile.get("card") or {}
        pre_posts = num(profile.get("archive_count"))
        pre_fans = num(profile.get("follower") or card_data.get("fans"))
        interesting = pre_posts > 0 or pre_fans > 0

        # 0 投稿账号没有可拉取的视频，直接跳过，避免无谓的接口等待
        if pre_posts <= 0:
            videos = {
                "count": 0,
                "fetched": 0,
                "exact": True,
                "pages": 0,
                "totalViews": 0,
                "maxViews": 0,
                "topVideo": None,
                "topVideos": [],
            }
        else:
            videos = fetch_videos(
                uid,
                (profile.card or {}).get("name", ""),
                page_budget=2 if quick else 4,
                time_budget=1.5 if quick else 3.0,
            )

        card = build_card(uid, profile, videos)
        cache_put(card)
        last_valid = card

        if interesting:
            card.update({"cached": False, "attempts": attempt + 1})
            return card

        # 空白号先留作保底；再试几次有内容的账号后接受它
        if attempt >= require_interesting_until:
            card.update({"cached": False, "attempts": attempt + 1})
            return card

    if last_valid:
        last_valid.update({"cached": False, "attempts": max_attempts})
        return last_valid
    raise RuntimeError("连续多次没有抽到有效 UID，请再试一次")


def draw_batch(count):
    """顺序抽取，失败卡位补抽；绝不再并发打 B 站接口。"""
    cards = []
    used = set()
    errors = []

    # 十连允许补抽几轮，但不要无限重试把风控拖得更久
    max_rounds = count + 4 if count > 1 else 2
    for _ in range(max_rounds):
        if len(cards) >= count:
            break
        try:
            card = draw_one(quick=count > 1, exclude=used)
            uid = str(card.get("uid") or "")
            if uid in used:
                continue
            used.add(uid)
            cards.append(card)
            # 十连时给 B 站留一点呼吸空间，降低同 IP 连续请求触发风控的概率
            if count > 1 and len(cards) < count:
                time.sleep(0.15)
        except BiliRateLimited as exc:
            errors.append(str(exc))
            break
        except Exception as exc:
            errors.append(str(exc) or "抽卡失败")
            # 连续失败时早停，避免对着限流接口反复请求
            if len(errors) >= 3 and not cards:
                break
            time.sleep(0.8 if count > 1 else 1.0)

    # 网络/风控失败时，用本地缓存 + 预生成保底池补齐；不让十连退化成单抽
    if len(cards) < count:
        fallback = pick_fallback(count - len(cards), used)
        for card in fallback:
            uid = str(card.get("uid") or "")
            if not uid or uid in used:
                continue
            used.add(uid)
            cards.append(card)

    return cards, errors


# ---------------------------------------------------------------------------
# HTTP 服务
# ---------------------------------------------------------------------------

MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
}


class Handler(BaseHTTPRequestHandler):
    server_version = "BiliCardGacha/1.0"

    def log_message(self, fmt, *args):
        # 只保留错误，避免控制台被静态请求刷屏
        if args and str(args[1] if len(args) > 1 else "").startswith(("4", "5")):
            super().log_message(fmt, *args)

    def send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", ALLOW_ORIGIN)
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Vary", "Origin")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_text(self, status, text, content_type="text/plain; charset=utf-8"):
        body = text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", ALLOW_ORIGIN)
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Max-Age", "86400")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)

        if path.startswith("/api/"):
            try:
                self.handle_api(path, query)
            except Exception as exc:
                self.send_json(500, {"ok": False, "error": str(exc) or "服务器开小差了"})
            return

        self.serve_static(path)

    def handle_api(self, path, query):
        if path == "/api/health":
            self.send_json(200, {"ok": True, "service": "bili-card-gacha", "time": int(time.time() * 1000)})
            return

        if path == "/api/draw":
            try:
                count = int((query.get("count") or ["1"])[0])
            except ValueError:
                count = 1
            count = int(clamp(count, 1, 10))
            try:
                pity = int((query.get("pity") or ["0"])[0])
            except ValueError:
                pity = 0
            pity = int(clamp(pity, 0, PITY_LIMIT - 1))
            started = time.time()

            try:
                pack = (query.get("pack") or ["standard"])[0]
                if pack not in PACK_DEFS:
                    pack = "standard"
                pack_meta = PACK_DEFS[pack]

                # 全局串行：避免两个浏览器/两次点击同时并发打 B 站
                with DRAW_LOCK:
                    if pack == "standard":
                        cards, errors = draw_batch(count)
                    else:
                        cards, errors = pick_pack_cards(pack, count), []
                    cards, pity_after = apply_pity(cards, pity)

                if not cards:
                    detail = errors[0] if errors else "B站接口没有返回有效账号"
                    raise RuntimeError(f"B站接口暂时不可用（可能被限流），请稍后再试：{detail}")

                self.send_json(
                    200,
                    {
                        "ok": True,
                        "cards": cards,
                        "elapsedMs": int((time.time() - started) * 1000),
                        "partial": len(cards) < count,
                        "requested": count,
                        "pack": pack,
                        "packName": pack_meta["name"],
                        "dailyLimit": pack_meta["dailyLimit"],
                        "cachedCount": sum(1 for c in cards if c.get("cached")),
                        "poolCount": sum(1 for c in cards if c.get("fromPool")),
                        "pityAfter": pity_after,
                        "pityCount": sum(1 for c in cards if c.get("pity")),
                        "errors": errors[:3],
                        "source": "pack:" + pack if pack != "standard" else "bilibili-public-api+cache+pool",
                    },
                )
            except Exception as exc:
                self.send_json(502, {"ok": False, "error": str(exc) or "抽卡失败，请稍后重试"})
            return

        match = re.fullmatch(r"/api/card/(\d{1,16})", path)
        if match:
            uid = match.group(1)
            profile = fetch_profile(uid)
            if not profile:
                self.send_json(404, {"ok": False, "error": "这个 UID 不存在或已注销"})
                return
            videos = fetch_videos(uid, (profile.get("card") or {}).get("name", ""), page_budget=30, time_budget=25.0)
            card = build_card(uid, profile, videos)
            self.send_json(200, {"ok": True, "card": card})
            return

        self.send_json(404, {"ok": False, "error": "Unknown API"})

    def serve_static(self, path):
        rel = urllib.parse.unquote(path)
        if rel == "/":
            rel = "/index.html"
        file_path = (BASE_DIR / rel.lstrip("/")).resolve()

        try:
            file_path.relative_to(BASE_DIR)
        except ValueError:
            self.send_json(403, {"ok": False, "error": "Forbidden"})
            return

        if not file_path.is_file():
            self.send_json(404, {"ok": False, "error": "Not found"})
            return

        body = file_path.read_bytes()
        suffix = file_path.suffix.lower()
        content_type = MIME.get(suffix) or mimetypes.guess_type(str(file_path))[0] or "application/octet-stream"

        headers = {
            "Content-Type": content_type,
            "Cache-Control": "no-cache" if suffix == ".html" else "public, max-age=3600",
        }
        if suffix in {".html", ".css", ".js", ".json", ".svg", ".txt"} and "gzip" in self.headers.get("Accept-Encoding", ""):
            body = gzip.compress(body, compresslevel=6)
            headers["Content-Encoding"] = "gzip"

        self.send_response(200)
        for key, value in headers.items():
            self.send_header(key, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main():
    print()
    print(f"  B站用户抽卡机  http://{HOST}:{PORT}")
    print("  数据来自 B 站公开接口，仅供学习与娱乐。")
    print()
    load_pool_file()
    load_cache_file()
    server = Server((HOST, PORT), Handler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n  再见。")
    finally:
        save_cache(force=True)
        server.server_close()


if __name__ == "__main__":
    main()
