# BILI CARD · B 站用户抽卡机

随机生成一个 B 站 UID，找到这个用户，把 TA 的公开资料做成一张六维雷达图卡片。

灵感来自 [100bcards.com](https://100bcards.com/)（《1000 亿分之一》历史人物卡），但抽的是真实存在的 B 站用户。

![首页](preview.png)

> 非官方粉丝项目，与哔哩哔哩无关。只读取公开信息，不登录、不保存 Cookie。

## 在线部署

- 前端（GitHub Pages）：<https://bilibili-driver166.github.io/bili-card/>
- 仓库：<https://github.com/bilibili-driver166/bili-card>
- 后端：`render.yaml` 已就绪，点 [Deploy to Render](https://render.com/deploy?repo=https://github.com/bilibili-driver166/bili-card) 登录 GitHub 后 Apply 即可；把生成的 Render 地址填进 `docs/config.js` 的 `BILI_API_BASE`，Pages 会自动重新发布。

> GitHub Pages 只能托管前端；抽卡时仍需要 Render/Python 后端。前端在后端未连接时会给出提示。

---

## 快速开始

需要 **Python 3.9+**，不需要安装任何第三方库。

### 方式一：双击

双击 `run.bat`，等待浏览器打开 <http://127.0.0.1:4173>。

### 方式二：终端

```bash
# 在项目文件夹里打开终端
python server.py
```

然后打开 <http://127.0.0.1:4173>。

> 不要直接双击 `index.html`。页面要通过本地的 `server.py` 代理 B 站接口，直接打开文件无法抽卡。

### 想部署到 GitHub Pages？

GitHub Pages 只能托管静态文件，不能运行 `server.py`。完整步骤见 [DEPLOY.md](DEPLOY.md)：把前端放 Pages，把 `server.py` 部署到 Render / Railway / VPS，然后在 `config.js` 里填后端地址。

如果 4173 端口被占用：

```bash
# Windows PowerShell
$env:PORT=4174; python server.py
# macOS / Linux
PORT=4174 python server.py
```

---

## 玩法

- **单抽**：生成 1 个随机 UID，实时查询 B 站公开资料。
- **十连**：一次抽 10 位，先显示 10 张卡背，逐张点击翻开；也可以点「自动翻开」让程序一张张翻，或「全部翻开」直接全开。接口失败时用本地缓存/保底池补齐，不会把十连退化成“只抽到一张”。
- **保底池**：`card-cache.json` 缓存抽过的卡，`pool.json` 是预生成的 2000 人池；B 站限流/断网时自动补位，卡片会标 `来自缓存/保底池`。
- **玩家等级**：每抽一张按稀有度给点数（N+1、R+2、SR+3、SSR+4、UR+5），升级所需经验为 `20 + (等级-1)×10`。**当前等级只做成长记录，暂不改变抽卡概率。**
- **图鉴**：按 UR / SSR / SR / R / N 筛选，记录你抽到过的所有用户。
- **成就**：首次相遇、十连、十人图鉴、抽到 R/SR/SSR/UR、抽到 16 位 UID、累计 50 抽等。
- **详情**：点击任意卡，查看六维雷达、具体数值、代表作/最近投稿，可跳转 B 站空间。
- **本地存档**：收藏、抽卡次数、成就、等级和音效开关都存在浏览器 `localStorage`，不上传服务器。

### 六维

| 维度 | 数据来源 |
| --- | --- |
| 粉丝 | 账号粉丝数 |
| 投稿 | 公开视频数 |
| 关注 | 账号关注数 |
| 获赞 | 所有作品累计获赞 |
| 总播放 | 公开投稿播放量之和（投稿很多时按前几页估算，卡片上标 `≈`） |
| 最高播放 | 单条投稿的最高播放量 |

### 稀有度

没有固定概率表。每次抽卡先算“六维战力”，只按战力分级：

- **UR**：战力 ≥ 88
- **SSR**：战力 ≥ 74
- **SR**：战力 ≥ 55
- **R**：战力 ≥ 34
- **N**：其余

六维分值用对数压缩到 0–100，避免大 UP 主把普通用户压成一条线。权重：粉丝 28%、投稿 10%、关注 5%、获赞 24%、总播放 22%、最高播放 11%。

UID 长度只在卡片上作为“年代感”信息展示，不再影响战力或稀有度；一个 5 位但没内容的账号就是 N，一个 16 位但数据很强的账号也可以 UR。

旧版本抽到的卡会在刷新页面后自动按新规则重算稀有度；如果统计数字看起来没变，清一次 `localStorage` 即可。

### 玩家等级

左上角 `PLAYER LEVEL` 是本地成长系统，与 B 站账号无关：

| 稀有度 | 每张获得 |
| --- | --- |
| N | +1 |
| R | +2 |
| SR | +3 |
| SSR | +4 |
| UR | +5 |

升级所需经验：`20 + (当前等级 - 1) × 10`。例如 Lv.1 需要 20 点，Lv.2 需要 30 点。

**当前版本等级不改变抽卡概率**，只是一个长期收集目标；后续可以再扩展“等级提高高级卡权重”的玩法。

---

## B 站 UID 说明

B 站同时存在两种 UID：

- **1–10 位老 UID**：数值从个位数到约 13 亿。
- **16 位新 UID**：2022 年中开始启用，数值约 3.4e15–3.8e15。

16 位 UID 不是连续分配的，只出现在长度 1000 的特定区间里，区间起点相差 2097152（2²¹）。本项目的生成策略：

- 85%：当前号段基址 `3745026337147319` + 0–999
- 15%：已知有内容的号段基址 `3546621134506684` + 0–19

所以你会抽到大量 `bili_...` 的空白新号，也会偶尔抽到 16 位账号里少见的活跃用户。这是真实分布的一部分。

---

## 数据与隐私

- 只调用 B 站 **公开** 接口：用户名片、关注/粉丝数、投稿列表、代表作。
- **不读取、不保存任何登录 Cookie**，不需要登录。
- 不把任何数据上传到第三方服务器；收藏只存在你自己的浏览器里。
- 请求频率刻意压低（十连顺序请求、单次最多读 5 页投稿），请不要拿它做批量抓取。
- 总播放量在投稿很多时是估算值，卡片和详情都会标注 `≈`；B 站数据本身也会随时间变化。
- 接口被风控或网络不通时，会优先用本地缓存和保底池补位，避免整次抽卡失败。

### 代理

`server.py` 会自动读取系统代理环境变量（`HTTPS_PROXY` / `HTTP_PROXY`）。如果你的网络需要代理才能访问 B 站：

```bash
# Windows PowerShell
$env:HTTPS_PROXY="http://127.0.0.1:1088"; python server.py
```

---

## 文件结构

```text
bilibili_users/
├── index.html      # 页面结构
├── styles.css      # 视觉、卡牌、雷达图、响应式
├── app.js          # 抽卡交互、图鉴、成就、本地存档
├── config.js       # 前端 API 地址（本地留空）
├── server.py       # 零依赖本地服务 + B 站接口代理 + 缓存/保底池
├── update_pool.py  # 一键补足/刷新保底池（默认 2000 人）
├── update_pool.bat # Windows 双击更新池子
├── pool.json       # 预生成保底池（首次运行可没有）
├── pool-seeds.json # 池子的候选 UID
├── card-cache.json # 抽过的卡缓存（首次运行可没有）
├── run.bat         # Windows 双击启动
├── DEPLOY.md       # GitHub Pages + 独立后端部署步骤
├── README.md
└── .nojekyll       # GitHub Pages 用
```

`server.js` 是早期 Node 版本，当前网络环境下 Node 直连 B 站会 `ECONNRESET`，已不再使用；最终目录不包含它。

### 本地接口

- `GET /api/health`：健康检查
- `GET /api/draw?count=1..10`：抽 1–10 张
- `GET /api/card/:uid`：查询指定 UID 的卡

返回示例：

```json
{
  "ok": true,
  "cards": [
    {
      "uid": "946974",
      "name": "影视飓风",
      "fans": 19235585,
      "posts": 958,
      "views": 4175521073,
      "maxViews": 17627124,
      "rarity": "UR",
      "power": 100,
      "scores": { "fans": 99.8, "posts": 99.4, "following": 76.7, "likes": 99.4, "views": 95.5, "max": 93.2 }
    }
  ]
}
```

> 示例数据会随时间变化；`views` 带估算，十连请求返回的 `cards` 里还有 `viewsEstimated` 标记。

---

## 保底池与更新

`update_pool.py` 负责维护 `pool.json`，默认目标 2000 人：

```bash
# 补足到 2000 人（断点续传，跳过已有账号）
python update_pool.py --target 2000

# 只收集候选 UID，不抓资料
python update_pool.py --seeds-only

# 重新抓取池子里所有账号的最新数据
python update_pool.py --refresh
```

池子由三部分组成：40 个排行榜/热门里的活跃 UP 种子、已抓取的高价值卡，以及 16 位新号段和 10 位老号段的随机用户；这样既保留大 UP 主，又不会被高战力卡刷屏。每抓 20 个写一次盘，中途被 B 站 412/断网打断后可以直接重跑。

`server.py` 启动时会读取 `pool.json` 和 `card-cache.json`；十连实时抓取不足时，会先补缓存、再补池子，并在返回里带 `cachedCount` / `poolCount`。

---

## 常见问题

**抽卡一直转圈/失败？**

B 站接口对非登录请求有风控。先确认能正常打开 <https://www.bilibili.com>；如果用了代理，确认 `HTTPS_PROXY` 正确。项目没有登录态，无法绕过严格风控，只能稍后再试。

**为什么抽到很多 0 投稿、0 粉丝的号？**

随机 UID 的真实分布就是这样。代码会优先尝试有内容的账号，但不会无限重试；16 位新号段尤其多空白号。

**为什么总播放是 `≈`？**

大 UP 主可能有上千条投稿，逐页读取太慢。服务端最多读 5 页（约 100 条），剩余部分用尾部均值估算，并在 UI 标注。想更精确可以调大 `server.py` 里的 `page_budget`，但会更慢。

**数据会存到服务器吗？**

不会保存你的登录信息。服务器只缓存 B 站公开资料（`card-cache.json`）和预生成池（`pool.json`）；你的收藏、等级、成就只在浏览器 `localStorage`，不会上传。

**怎么清空存档？**

浏览器开发者工具 → Application → Local Storage → 删除 `bili-card-state-v1`，或控制台执行 `localStorage.clear()`。

---

## 免责声明

本项目仅用于学习、娱乐和前端练习。卡片中的用户信息来自 B 站公开接口，不代表官方立场。请尊重每一位用户，不要用于骚扰、画像或商业用途。
