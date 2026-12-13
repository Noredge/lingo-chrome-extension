[![Lingo 信笺版 · 钢笔、蓝墨水和一封来信](store/assets/marquee-1400x560.png)](https://noredge.github.io/lingo-chrome-extension/)

# Lingo · 划词翻译与写作

读到陌生的短语，选中它就能查释义。写一封回信，在输入框里逐条确认修改。需要调整语气时，可以对比改写前后，再决定用哪一版。

**[从 Chrome 商店安装](https://chromewebstore.google.com/detail/imofdjefcigddmfpoifioiejgkfnomip)**　·　[手动下载](https://github.com/Noredge/lingo-chrome-extension/releases/latest)　·　[使用帮助](https://noredge.github.io/lingo-chrome-extension/)　·　[隐私政策](https://noredge.github.io/lingo-chrome-extension/privacy.html#zh-CN)　·　[更新记录](CHANGELOG.md)

Translate a selection, look up a phrase or proofread a draft in Chrome. Try a sample edit offline. Bring your own Responses API key for live text. [English guide](https://noredge.github.io/lingo-chrome-extension/en.html) · [繁體中文指南](https://noredge.github.io/lingo-chrome-extension/zh-TW.html)

## 看看 Lingo 1.2

| 读一封来信 | 写一封回信 |
| --- | --- |
| [![选中文字，浮窗直接显示译文和复制按钮](docs/media/zh-CN/01-translation.webp)](store/assets/01-translation-1280x800.png) | [![输入框内的红色拼写语法提示和可选的绿色表达建议](docs/media/zh-CN/03-inline-suggestions.webp)](store/assets/03-inline-suggestions-1280x800.png) |
| [查短语与例句](store/assets/05-words-and-phrases-1280x800.png) | [比较改写结果](store/assets/02-refinement-1280x800.png) |

[信笺版设置页](store/assets/04-writing-settings-1280x800.png)　·　[English screenshots](https://noredge.github.io/lingo-chrome-extension/en.html#examples)　·　[繁體中文截圖](https://noredge.github.io/lingo-chrome-extension/zh-TW.html#examples)

截图采用虚构例句和固定回复。实际结果取决于所选模型。自动检查和表达建议默认关闭。

## 安装与使用

需要 Chrome 120 或更高版本。可从 Chrome Web Store 安装，首次打开时点「先试改一句」即可在本机体验，练习无需 API Key。连接自己的服务后，可以只授权常用网站。

手动安装时，在 Releases 的 Assets 中下载 `Lingo-<版本>-webstore.zip` 并解压，在 `chrome://extensions` 开启开发者模式，选择「加载已解压的扩展程序」，打开包含 `manifest.json` 的文件夹。手动更新后重载扩展并刷新网页。

- **划词翻译**　选中文字并点击「文」。译文和复制按钮在最上方，展开原文可以编辑。选择「单词与短语」查看释义、搭配和例句。
- **写作与校对**　展开「改写」选择语气、使用预设或输入要求。切换「结果 / 对比」检查变化，也可基于结果继续调整。普通文本框和简单富文本支持确认后替换及撤销。
- **行内建议**　右键检查当前输入框，也可以打开工具栏菜单检查。红线标出语法与拼写问题，绿线提供可选的表达建议。悬停或点击查看解释。在完整列表中可直接接受单处修改，关联修改先展开确认。
- **侧边栏**　PDF 划词后可用右键翻译或校对。使用 Google Docs 等复杂编辑器时，可在侧边栏粘贴原文，点击「校对原文」或「翻译」后复制结果。侧栏按标签页保留临时草稿，切换服务后需要重新提交。

浮窗可以拖动和缩放。设置、工具栏、浮窗和侧边栏使用同一套浅色信笺主题。点设置页例句旁的「换一句」切换本地校对、翻译和改写示例，无需 API Key。

界面支持简体中文、繁體中文和 English，翻译目标语言独立设置。打开设置可分别开启翻译与写作功能、管理网站授权及例外、维护词典和预设。

## API 与隐私

需要自备 API Key，用量由所选服务商计费。默认连接 OpenAI，也支持自定义 Base URL 的 Responses API 服务（仅支持 `/responses`），可保存多套配置。

请求直接发往所选服务。**自动检查默认关闭。** 启用后，首次检查发送当前编辑区全文，包括可能存在的邮件草稿。长文局部修改通常发送变动句段和邻近上下文，并保留未受影响的建议。手动检查、大范围修改或边界不明确时仍会发送全文。

扩展不持久保存原文和结果。Key 默认在本机加密保存，也可选择密码加密或仅会话保存。详见[随代码提供的隐私政策](docs/privacy.html#zh-CN)。

## 开发

需要 Node.js 22.12+ 和 npm。

```sh
npm ci
npm run typecheck
npm test
npm run build
```

构建后，在 `chrome://extensions` 加载生成的 `dist/` 文件夹。

浏览器测试与截图生成另需运行 `npx playwright install chromium`。构建后可用 `npm run test:experience` 复验引导、草稿、语言切换、侧栏和多标签页暂停。用 `npm run test:incremental` 复验长文局部检查。两者默认使用隔离浏览器和固定响应。可用 `npm run test:upgrade` 验证原目录更新及配置保留。默认使用模拟旧包，设置 `LINGO_UPGRADE_FROM` 为已解压的 1.1.x 正式版目录即可复测该版本的升级。其他回归命令见 `package.json` 的 `test:*`。发布打包另需 Python 3，构建后运行 `npm run store:assets && npm run package:store`。

[商店素材](store/assets/ASSETS.md)包括三种语言的截图、图标和宣传图。GitHub Pages 从 `docs/` 发布。更新截图后可安装 WebP 工具并运行 `python3 scripts/site-assets.py`，同步站点插图、分享图和轻量预览。扩展内与站点的隐私政策必须一致，打包时会自动比对。

[问题反馈](https://github.com/Noredge/lingo-chrome-extension/issues) · [MIT License](LICENSE) · Noredge
