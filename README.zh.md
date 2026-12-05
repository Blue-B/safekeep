# Safekeep: 加密标签页与会话管理器

[English](README.md) | [한국어](README.ko.md) | [中文](README.zh.md)

[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-Install-blue?logo=google-chrome)](https://chromewebstore.google.com/detail/idilkfhikhppjciebljbfeejidkfalmd)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Safekeep 用于保存当前打开的窗口和标签页，并在以后恢复。你可以直接使用无需账号的本地模式，也可以把加密后的会话同步到自己拥有的私有 GitHub Gist。Safekeep 不运营专用服务器。

![Safekeep 界面](docs/assets/safekeep-overview.png)

## 主要功能

- 保存、搜索和选择性恢复窗口与标签页
- 复制全部或所选网址，每行一个
- 无痕窗口单独保存，并以无痕窗口恢复
- 恢复标签页分组（允许后包括名称和颜色）
- 保留窗口结构、标签页顺序和固定状态
- 1 到 60 分钟的可选自动保存
- 无需配置的本地模式
- 通过私有 GitHub Gist 跨设备同步

目前不支持缩略图或全局自定义快捷键。扩展程序不会向访问的网页注入 Content Script。

## GitHub 同步

每台设备都需要设置以下两项：

1. 仅授予 `gist` 权限的 GitHub Personal Access Token
2. 在所有设备上使用相同的同步口令，至少 12 个字符

新的云端数据使用 AES-256-GCM 加密。密钥通过 PBKDF2-SHA-256、随机 salt 和 310,000 次迭代从同步口令派生。加密与解密在扩展程序内完成，同步口令不会发送到 GitHub。

为了执行后台同步，GitHub Token 和同步口令保存在 Chrome 扩展程序的本地存储中。如果丢失同步口令，将无法解密已同步的会话。

详细设置、限制和开发说明请查看 [English README](README.md)。

## 许可证

[MIT](LICENSE)
