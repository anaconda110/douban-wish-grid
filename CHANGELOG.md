# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 的结构，并使用语义化版本。

## [Unreleased]

## [1.9.0] - 2026-12-28

### Added

- 接入 ESLint 静态检查并加入 `npm test` 与 CI。

### Changed

- 收藏列表分页加载改为固定并发工作队列，重试等待支持 `Retry-After`。
- 所有豆瓣请求增加超时中止，避免加载或状态按钮永久卡住。
- 详情页资源入口收窄观察范围，标题晚到或替换后仍会自动出现。
- 搜索渠道刷新复用缓存的关键词并用 DocumentFragment 批量更新链接。
- 样式抽到 `src/styles.css` 由构建注入，搜索渠道弹窗拆分为多个小函数，常量集中管理。
- subject 链接选择器与详情页 URL 构造去重。
- 发布版本校验同时检查 `CHANGELOG.md` 是否包含对应版本小节；CI 升级 `actions/checkout` 与 `actions/setup-node` 到 v7，Playwright 升级到 1.66.1。

### Fixed

- 多语言片名的资源搜索只使用中文主片名，不再把原名拼进搜索关键词。
- 无标题条目在标题晚到时也能补全网格组件。
- Cookie 值含畸形转义时不再抛出 `URIError` 阻断状态更新。
- 多张卡片并发遇到 403 时共享同一次 `ck` 刷新结果。
- 移除列表加载中的死代码分支，README 的渠道按钮与「恢复默认」说明与行为一致。

[Unreleased]: https://github.com/anaconda110/douban-wish-grid/compare/v1.9.0...HEAD
[1.9.0]: https://github.com/anaconda110/douban-wish-grid/releases/tag/v1.9.0
[1.8.0]: https://github.com/anaconda110/douban-wish-grid/releases/tag/v1.8.0
