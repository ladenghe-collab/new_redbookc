# RedBookC (Node.js 重构版)

> 小红书 AI 全自动运营发帖 Agent —— 纯 Node.js 全栈重构版

**技术栈：** Node.js · Express · SQLite · Playwright · Vue 3 · TailwindCSS · 通用大模型 API

---

## 🚀 这是什么

RedBookC 是一个小红书 AI 全自动运营 Agent。在用户自己绑定账号（注入 Chrome Profile）后，系统可全自动生成图片、撰写文案并完成自动发布。**让运营者彻底脱离双手，不需要手动打开 APP，不需要盯着屏幕。**

> **关于本次重构：**
> 本项目最初由 [Codong](https://codong.org) 语言构建，为了降低社区二次开发和维护的门槛，我们将其**全面重构为 100% 纯 Node.js (JavaScript) 全栈项目**。同时将大模型接口由单一的 Claude 升级为**兼容 OpenAI 格式的通用大模型调用**（支持 DeepSeek、通义千问、Kimi 等），并将前端面板重构为现代化、无编译负担的 Vue 3 + TailwindCSS 极简 UI。

---

## ✨ 核心功能

**1. 信号生成引擎（Signal Engine）**  
自动从 GitHub Trending、Hacker News、AI 科技媒体抓取最新资讯，调用大语言模型（如 DeepSeek/Qwen）生成符合小红书风格的短文案（正文不超过 20 个汉字 + 2~3 个话题标签），自动入队。

**2. 自动发布引擎（Publisher）**  
后台持续扫描发帖队列，到达计划时间后，自动通过 Playwright 无头浏览器接管真实的 Chrome Profile，打开小红书创作者后台，自动完成图片上传（或文字配图生成）、正文填写、点击发布。完全模拟真实用户行为，规避风控。

**3. 发帖队列管理**  
支持手动添加帖子、修改内容、更换图片、删除。队列按计划时间排序展示，状态实时更新。

**4. 多账号 + 多用户**  
系统支持多用户注册，每个用户可绑定多个小红书账号，每个账号拥有独立的发帖频率配置（每日上限、最小/最大随机间隔时间），极致模拟真人作息。

**5. 极简 Web Dashboard**  
使用 Vue 3 + TailwindCSS 重构的现代化浅色系控制台，直接在浏览器中管理账号、查看统计、干预发帖队列、控制信号引擎。

---

## 🛠 技术架构

重构后的项目结构极为精简，只需一个 Node.js 进程即可运行完整服务：

```text
RedBookC
├── src/                    # Node.js 核心源码
│   ├── server.js           # 路由注册、静态服务、主入口
│   ├── db.js               # SQLite 数据库初始化
│   ├── engine.js           # 信号生成引擎（RSS 抓取 + LLM 生成）
│   ├── publisher.js        # 发布引擎（Playwright 浏览器控制）
│   └── utils.js            # 工具与认证中间件
├── profiles/               # 小红书账号的 Chrome Profile 目录（需手动放置）
├── uploads/                # 用户手动上传的图片
├── dashboard.html          # 纯前端 Web UI (Vue 3 CDN + Tailwind)
├── .env                    # 环境变量配置
└── package.json
```

---

## 📦 快速部署与启动

### 1. 环境要求
- Node.js (v18+)
- 操作系统：Windows / Linux / macOS 均可

### 2. 安装依赖
```bash
git clone https://github.com/brettinhere/redbookc
cd redbookc

# 安装 Node.js 依赖
npm install

# 安装 Playwright 所需的 Chromium 浏览器内核
npx playwright install chromium
```

### 3. 配置环境变量
复制配置文件并填写你的大模型 API 密钥：
```bash
cp .env.example .env
```
编辑 `.env` 文件（默认推荐使用 DeepSeek，你也可以换成通义千问等其他兼容 OpenAI 格式的模型）：
```env
DASHBOARD_PORT=8084
DB_PATH=./redbookc.db

# 大语言模型配置 (兼容通用 OpenAI 格式)
LLM_API_KEY=sk-your-api-key-here
LLM_BASE_URL=https://api.deepseek.com/v1
LLM_MODEL_NAME=deepseek-chat
```

### 4. 启动服务
```bash
npm start
# 或者直接运行：node src/server.js
```
服务启动后，访问 `http://localhost:8084` 即可进入管理后台。

---

## 🛡️ 规避小红书风控的拟人化策略

1. **独立 Chrome Profile**：要求每个账号使用独立的浏览器数据目录，保留真实登录 Cookie 和设备指纹，绝不使用无痕模式。
2. **随机化发帖间隔**：支持配置 `interval_min` 与 `interval_max`，系统每次在区间内随机取值（如 3~8 小时发一篇），拒绝机械化的定时任务。
3. **底层反侦察注入**：Playwright 启动时主动注入脚本，抹除 `webdriver` 等自动化特征。
4. **操作延迟**：在寻找输入框、点击发布等动作之间加入随机的 `sleep` 延迟，模拟人类视觉搜寻与鼠标移动的时间。
5. **内容安全过滤**：代码内置敏感词词库，发帖前阻断包含“维权、诈骗、加密货币”等高危词汇的内容。

---

## 📝 如何添加账号 (Profile 提取)

系统本身不负责处理小红书的登录验证码，你需要先在本地用 Chrome 登录好，再将配置目录交给系统：

1. 在你的电脑上新建一个空文件夹，例如 `D:\profiles\xiaohongshu_01`。
2. 在终端运行命令启动全新的 Chrome 实例（请替换为你电脑上实际的 chrome.exe 路径）：
   ```bash
   "C:\Program Files\Google\Chrome\Application\chrome.exe" --user-data-dir="D:\profiles\xiaohongshu_01"
   ```
3. 在弹出的浏览器中访问 `https://creator.xiaohongshu.com`，扫码登录你的小红书账号。
4. 登录成功后，**关闭该浏览器**。
5. 进入 RedBookC 控制台的“账号管理”页面，点击添加账号，将刚才的文件夹绝对路径（`D:\profiles\xiaohongshu_01`）填入配置中即可。

---

## 📄 许可证

MIT License — 自由使用、修改、商用，保留原始版权声明即可。
