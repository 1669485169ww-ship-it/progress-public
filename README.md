# 进步本（Progress）

个人学习工具：学完记一条 → AI 切成复习卡片 → 到期复习。记忆卡看答案自评，理解卡用费曼法讲一遍、由 AI 挑刺。另有知识库、心事日记、回顾、今日小实验和考试模式，支持 PWA 与多设备同步。

> 这是公开代码版，不包含任何真实用户数据、访问码或 API key。线上实例地址不公开。

## 技术栈

- 前端：React 19 + TypeScript + Vite（无 UI 框架，样式在 `src/app/theme.css` 与 `src/App.css`）
- 后端：Node 22 + Express 5，单文件 `server/index.cjs`，同时提供 `/api/*` 与打包后的前端
- 存储：浏览器 localStorage 作本机缓存；服务器按用户各存一份 JSON
- AI：通义千问 DashScope（默认），DeepSeek 可选备用；预算与频率上限在服务端控制

## 本地开发

需要 Node 20+。

```bash
npm install
cp server/.env.example server/.env   # 填自己的 DASHSCOPE_API_KEY / 模型 / APP_ACCESS_CODE
npm run dev       # 前端 Vite
npm run server    # 后端 http://localhost:3001
```

本地未配置 `APP_ACCESS_CODE` 时不校验访问码，只适合本机开发；`NODE_ENV=production` 时若没有合法访问码（每个至少 16 位、无占位文字），服务会拒绝启动。

## 测试与构建

```bash
npm test
npm run build     # tsc -b && vite build → dist/
npm run lint
```

## 自行部署

1. 本地 `npm run build`，把 `dist/` 放到服务器并由 `server/index.cjs` 提供静态文件，或用任意静态托管 + 反向代理 `/api`。
2. 在服务器上创建 `server/.env`（参考 `server/.env.example`），切勿把 `.env` 提交到仓库。
3. 用 systemd、pm2 或同类进程管理器常驻 `node server/index.cjs`，前面建议加 HTTPS 反向代理。
4. 不要覆盖或删除服务器上的 `server/.env` 与 `server/data/`；升级前先备份数据目录。

## 数据与安全

- 访问码即账号：`APP_ACCESS_CODE=名字:码,名字:码`，数据按名字分文件；换码不改名字，改名字等于换一个空数据空间。
- 同步合并按每条 `updatedAt` 取新，删除为软删除。
- 密钥、访问码、用户数据、`server/.env`、`server/data/` 绝不进仓库，`.gitignore` 已排除。

## 目录

```
src/app/          页面与纯函数逻辑（复习调度、考试队列、小实验、同步）
server/index.cjs  后端：访问码、AI 代理、预算、数据同步、静态文件
scripts/          单元测试脚本（虚构数据 + mock）
public/           PWA manifest、Service Worker、图标
```
