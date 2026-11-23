# 更新后的交付要求

完成修改后，运行与改动相关的检查，并向用户提供可直接执行的本地测试命令。通常使用 `bun run dev` 启动开发模式供用户体验，需要时补充相应的自动测试命令。

默认不编译生产版本、不打包，也不为每次修改保留应用包。检查确实需要构建时，可执行相应的测试构建；只有用户明确要求保留一份编译打包版本时，才执行 `bun run package`，生成 Windows x64 ZIP 目录免安装版和 Setup 安装版。

用户明确要求打包时，交付 `dist/LapChatNexus-<版本>-win-x64.zip` 与 `dist/LapChatNexus-<版本>-win-x64-Setup.exe` 的本地文件链接，并说明检查结果。ZIP 只需完整解压一次，之后运行其中的 `LapChat Nexus.exe`。单文件 portable 仅在用户明确要求时使用 `bun run package:portable`。编译输出 `out/` 不能替代可运行应用包；若打包失败，应明确报告原因。

Apple Silicon 自用包按明确的 Mac 打包或移植交付要求执行 `bun run package:mac`，交付 `dist/LapChatNexus-<版本>-mac-arm64.dmg`。在 macOS 上挂载 DMG，运行 `codesign --verify --deep --strict` 检查其中的应用，并报告已验证的启动与桌面行为。

## 提交与远端同步

每个功能彻底完成并通过相关检查后，默认提交并 push 到当前项目的 GitHub 远端，无需再次询问。初版、进行中的实现以及零星小修小改不自动 push；用户明确要求时仍按要求推送。
