# AUV Browser 桌面预览版

Windows x64。运行 `npm ci` 和 `npm start` 开发，`node --test` 运行测试，`npm run dist:win` 生成 NSIS 安装程序和便携程序。CI 使用 Node 24。当前没有代码签名证书。

登录现有 AUV 账号后自动同步书签，之后每两分钟刷新，书签页可手动同步。访客收藏独立，浏览历史只保存在本机。下载列表仅显示本次会话。AI 支持云端配置、自定义 HTTPS 模型和网页选中文字提问。沙盒支持手动运行代码、附带文件、保存产物，大附件会占用较多内存。

AI 支持聊天、最多 20 个本机加密会话、流式回复与停止、主动附加网页正文或 64 KB 内文本文件、工具调用前逐项授权、打开新标签与云沙盒 Python 执行、OpenAI 兼容绘图模型，以及 MCP 的发现和逐次授权调用。绘图与 Agent 的确认结果由用户决定，模型不能自行点击同意。会话保存在操作系统密钥库保护的本地文件。卸载前请先导出。云端 AI 配置复用后台 endpoint、model、system_prompt。密钥不会同步至 AUV 服务端。自定义模型 endpoint 必须使用 HTTPS。

尚未实现通用浏览器控件自动操作、实时联网搜索、视频生成和后台持久任务。MCP 仅支持 HTTPS Streamable HTTP，不支持旧 SSE transport 或 OAuth。
