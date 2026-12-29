# 发布与上架步骤

## 1. 发布前检查

```bash
npm run check
npm test
npm pack --dry-run
```

确认打包列表包含 `index.js`、`client.js`、`host/`、`cordis.patch.yml`、`locale/*.json`、`icon.svg`、`docs/`、`README.md`、`CHANGELOG.md`、`PRIVACY.md`、`LICENSE`。

## 2. 发布到 npm

发布 scoped 包需要 npm 账号拥有 `@sysucy` 这个用户名或组织。当前机器尚未登录 npm，且 registry 指向 npmmirror（只读镜像），发布时要显式指向 npmjs：

```bash
npm login --registry=https://registry.npmjs.org/
npm whoami --registry=https://registry.npmjs.org/
npm publish --access public --registry=https://registry.npmjs.org/
```

如果 `@sysucy` scope 不属于你的账号，先创建同名组织或把包名与 `client.js` 的插件 id、`cordis.patch.yml` 一起改成你的 npm scope，并同步本机 DSH profile 链接。

## 3. 更新市场索引

```bash
npm run market:index
```

脚本会读取 `package.json`、`locale/en.json`、`locale/zh.json`、`icon.svg`，生成仓库根目录的 `index.json`（DSH 插件市场 format 1，`source.type: "npm"`，`engines.dsh` 与 `package.json` 一致）。发布新版本时在 `npm publish` 后运行一次并提交，`publishTimestamp` 会自动更新（同一版本重复运行保持原时间戳；需要指定时加 `--timestamp=<Unix秒>`）。

## 4. 托管索引

把仓库推到 GitHub 后，可直接把下面的地址添加到 DSH「插件 → 发现 → 添加索引源」：

- 直接 JSON：`https://raw.githubusercontent.com/SYSUCY/dsh-agent-hub/main/index.json`
- 或 Git 源：`https://github.com/SYSUCY/dsh-agent-hub.git`（读取默认分支根目录的 `index.json`）

若网络访问 raw 不稳定，可开启 GitHub Pages 并把 `index.json` 放到 Pages 站点；索引必须直接返回 2xx JSON 且不经过重定向。图标已内联为 base64 data URL（约 0.9 KB），无需额外托管。

## 5. 打 tag 与 Release

```bash
git tag -a vX.Y.Z -m "vX.Y.Z"
git push origin main
git push origin vX.Y.Z
```

（若当前网络无法直连 GitHub，可通过 GitHub API 创建 Release/tag，参考仓库历史提交方式。）

## 6. 验证

- 在干净环境或新 profile 中添加索引，确认插件卡片显示标题、描述、内联图标与版本兼容性（`engines.dsh`）。
- 安装该版本，确认右侧栏、`/dispatch`、会话输入框上方的派发状态条、额度与任务卡正常工作。
- 在 DSH 中切换英文与中文，确认插件详情页显示 `docs/DETAIL.md` / `docs/DETAIL.zh.md` 的预览图且不报错。
