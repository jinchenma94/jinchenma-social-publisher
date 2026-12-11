# 马上发

马上发是一款 Chrome 扩展。准备好一条视频，就能一起上传到抖音、小红书、视频号、B 站和 YouTube，并按平台填写标题、正文、话题或标签。最后由你到各平台核对内容，手动点击「发布」。

## 快速开始

### 1. 安装插件

使用电脑版 Chrome 118 或更高版本。

**通过 GitHub 安装**

1. 从 [Releases](https://github.com/jinchenma94/jinchenma-social-publisher/releases/latest) 下载附件中的插件 ZIP，解压到准备长期保留的位置。也可以[下载源码](https://github.com/jinchenma94/jinchenma-social-publisher/archive/refs/heads/main.zip)后解压，或直接使用已克隆的仓库文件夹。
2. 在 Chrome 地址栏打开 `chrome://extensions`，开启右上角的「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择打开后能看到 `manifest.json` 的那一层文件夹。
4. 点击 Chrome 工具栏的拼图图标，找到「马上发」，点旁边的图钉即可固定到工具栏。

**从 Chrome 应用商店安装（正在审核中）**

审核通过后，可在 Chrome 应用商店搜索「马上发」，点击「添加至 Chrome」。目前可以先通过 GitHub 安装。

### 2. 准备作品文件夹

每条作品建一个文件夹，把这次要用的文件放在一起。

| 文件 | 是否需要 | 用途 |
| --- | --- | --- |
| 视频 | 必需 | 上传到所选平台，多个平台可以共用同一个视频。 |
| 发布配置 `pub-conf.json` | 必需 | 指定视频文件名、目标平台，以及各平台的标题、正文和标签。可以让 AI 生成。 |
| 封面图片 | 按需 | 3:4 竖图可用于小红书、抖音或视频号；4:3 横图可用于 B 站、抖音或视频号；16:9 宽图可用作 YouTube 缩略图。只准备这次要用的比例即可。 |

**让 AI 帮你生成配置**：在插件顶部点「复制提示词」，或者把下面这段发给你的 AI 助手，补上最后三行。

```text
请按这个仓库的 docs/ai-publishing-prompt.md 帮我生成 pub-conf.json：
https://github.com/jinchenma94/jinchenma-social-publisher
核对视频和封面的实际文件名，只配置我选的平台，保留已定稿的文案。
请用仓库的 schema/pub-conf.schema.json 校验配置，把配置、视频和封面放在同一个作品文件夹。
如果你无法读取本地文件，请向我要文件名清单，并给我一份可保存的 pub-conf.json。

作品文件夹：
目标平台：
文稿或作品简介：
```

可以对照[配置样例](examples/demo-episode/pub-conf.json)查看填写结果。

### 3. 上传并填写

1. 在 Chrome 登录要使用的平台创作者后台，然后点工具栏里的「马上发」。
2. 点「选择本地文件夹」，选中这条作品的文件夹。首次使用时，将同一文件夹的完整路径粘贴到「文件夹完整路径」，点「检查路径」。
3. 勾选目标平台，点「检查登录」。首次使用建议看一眼「设置」里的原创声明和作品类型：小红书、视频号默认声明原创并确认须知，B 站默认为自制，可按作品调整。
4. 选择「同时上传」或「逐个上传」，点「开始填写」。插件会把视频和封面上传到所选平台，并填写文案。
5. 等平台状态显示「待你发布」，打开对应页面核对内容，再自行点击「发布」。

> 使用提示：我个人已稳定使用超过一个月，期间没有收到平台风险提醒，也没有观察到账号被限流。不同平台和账号仍可能遇到验证或风控，请以页面提示为准。

[配置说明](docs/pub-conf.md) · [隐私说明](docs/privacy.md) · [反馈问题](https://github.com/jinchenma94/jinchenma-social-publisher/issues) · [MIT 许可证](LICENSE)

## 关于作者

我是金尘马，AI 内容创作者、企业 AI 实战讲师，也是[尘AI派](https://chenaipai.com)社群的主理人。

- X：[@jinchenma_ai](https://x.com/jinchenma_ai)
- 抖音：[金尘马](https://v.douyin.com/n51hDk8pmGs)（抖音号 78151715599）
- 小红书：[金尘马](https://xhslink.com/m/8KZ5NO7DW29)（小红书号 5908880646）
- B 站：[金尘马](https://space.bilibili.com/3690985529805565)
- 微信公众号、微信视频号：在微信对应入口搜索「金尘马」。
