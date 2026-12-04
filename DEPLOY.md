# 部署到 GitHub Pages

## 先看清限制

GitHub Pages **只能托管静态文件**，不能运行 Python 服务。

当前项目的请求链路是：

```text
浏览器 → server.py（本地代理）→ B 站公开接口
```

`server.py` 不能跑在 GitHub Pages 上。所以现在有三种做法：

1. **推荐：GitHub Pages 托管前端 + 独立后端跑 `server.py`**（Render / Railway / Fly / VPS 都行）。
2. 只把界面部署到 Pages：能看首页，但点抽卡会失败，因为没有 `/api/draw`。
3. 改成纯静态卡池：预先生成一批卡片 JSON，前端只从 JSON 里抽；不再是实时随机 UID。本项目目前没有内置这个模式。

下面详细写第 1 种。

---

## 一、先让前端知道后端地址

项目里的 `config.js` 就是干这个的：

```js
// 本地运行留空；部署到 GitHub Pages 时填后端地址
window.BILI_API_BASE = 'https://bili-card-api.onrender.com';
```

- 本地运行：留空，前端会请求同源的 `/api/...`。
- Pages 部署：填后端完整地址，**不要以 `/` 结尾**。
- 不要填 `https://username.github.io`，那是前端地址，不是后端。

---

## 二、部署后端（Render 示例）

`server.py` 是零第三方依赖的 Python HTTP 服务，`requirements.txt` 里没有第三方包。

1. 把项目推到 GitHub。
2. 打开 <https://render.com> → New → Web Service → 连接这个仓库。
3. 配置：
   - Runtime：Python 3
   - Build Command：`pip install -r requirements.txt`
   - Start Command：`python server.py`
4. 环境变量：

```text
HOST=0.0.0.0
ALLOW_ORIGIN=https://你的用户名.github.io
```

说明：

- `HOST=0.0.0.0` 必须加，否则 Render 容器外访问不到。
- `ALLOW_ORIGIN` 是前端页面的 **origin**，不是完整路径。项目页 `https://user.github.io/bili-card/` 的 origin 仍然是 `https://user.github.io`；自定义域名则填 `https://card.example.com`。
- 如果暂时不想限制，可以设 `ALLOW_ORIGIN=*`；这个 API 不读 Cookie，公开数据，风险较低，但生产环境建议写死域名。
- Render 免费实例会休眠，第一次打开可能冷启动 30–60 秒，前端请求会显得很慢。

5. 部署完成后测试：

```bash
https://你的服务.onrender.com/api/health
https://你的服务.onrender.com/api/card/946974
```

健康检查返回 `{"ok": true, ...}` 即成功。

> 注意：Render / Railway 等云机房的出口 IP 可能被 B 站风控。若接口返回 412 / -799 / -352，说明 IP 被拦，Pages 这边无法解决，需要换有干净出口的 VPS，或加代理。不要把“能打开网页”误认为“能稳定抽卡”。

### 其他后端

- **Railway / Fly.io / 腾讯云轻量 / 阿里云 ECS**：同理，启动命令 `python server.py`，设 `HOST=0.0.0.0`、`PORT`（平台通常自动给）、`ALLOW_ORIGIN`。
- **自己的 Windows 电脑 + Cloudflare Tunnel**：适合临时演示，电脑关机就没了。
- **Cloudflare Worker**：需要把 `server.py` 的逻辑改写成 JS，并处理 B 站签名；当前仓库没有 Worker 版本，不要直接套用。

---

## 三、部署前端到 GitHub Pages

推荐把静态文件放进 `docs/`，这样 `server.py` 不会作为源码暴露在 Pages 上。

### 1. 准备 docs 目录

在项目根目录执行（Git Bash）：

```bash
mkdir -p docs
cp index.html styles.css app.js config.js preview.png .nojekyll docs/
```

PowerShell：

```powershell
New-Item -ItemType Directory -Force docs | Out-Null
Copy-Item index.html,styles.css,app.js,config.js,preview.png,.nojekyll docs
```

确认 `docs/config.js` 里已经填好后端地址。

### 2. 推到 GitHub

```bash
git init
git add .
git commit -m "feat: bili card gacha"
git branch -M main
git remote add origin https://github.com/你的用户名/bili-card.git
git push -u origin main
```

### 3. 开 Pages

GitHub 仓库 → **Settings** → **Pages**：

- Source：`Deploy from a branch`
- Branch：`main`
- Folder：`/docs`
- 点 **Save**

等待 Actions 完成，访问：

```text
https://你的用户名.github.io/bili-card/
```

如果仓库名就是 `你的用户名.github.io`，访问 `https://你的用户名.github.io/`。

### 4. 更新代码后

改完根目录文件后，重新同步到 `docs/`：

```bash
cp index.html styles.css app.js config.js preview.png .nojekyll docs/
git add docs
git commit -m "update site"
git push
```

---

## 四、常见问题

### 页面能开，但抽卡报“无法连接抽卡服务”

1. 检查 `docs/config.js` 是否填了后端地址，末尾有没有多余 `/`。
2. 浏览器控制台看请求是不是发到了 `https://.../api/draw`。
3. 后端 `/api/health` 是否能打开。
4. Render 免费实例是否在冷启动，等 60 秒再试。

### 浏览器报 CORS

后端 `ALLOW_ORIGIN` 必须和页面 origin 完全一致：

- 页面：`https://alice.github.io/bili-card/`
- origin：`https://alice.github.io`
- 设置：`ALLOW_ORIGIN=https://alice.github.io`

不要带 `/bili-card`。改完环境变量后重启后端。

### 抽卡 502 / “请求被拦截”

B 站对云机房 IP 有风控。先确认后端能访问 B 站；如果后端本身被拦，换 VPS 或代理，Pages 无法修复。

### 可以只部署 Pages 吗？

可以，但只能看界面。当前前端没有内置离线卡池，点抽卡会请求 `/api/draw` 并失败。要纯静态可玩，需要额外做“预生成卡池 JSON + 前端离线抽取”，这是另一个功能。

### 能不能把 `server.py` 放到 Pages 上？

不能。Pages 只返回文件，不执行 Python。把 `server.py` 放进去最多是让人下载源码。

---

## 五、最小检查清单

- [ ] 后端 `/api/health` 返回 200
- [ ] 后端 `/api/card/946974` 返回卡片
- [ ] `ALLOW_ORIGIN` 等于 Pages origin
- [ ] `docs/config.js` 指向后端
- [ ] Pages 的 Folder 选的是 `/docs`
- [ ] 手机/桌面都刷新一次，确认没有旧缓存
