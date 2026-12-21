# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 的结构，并使用语义化版本。

## [Unreleased]

### Fixed

- 多语言片名的资源搜索只使用中文主片名，不再把原名拼进搜索关键词。

## [1.8.0] - 2026-11-02

### Added

- 自适应海报网格与全部分页自动加载。
- 「想看 / 在看 / 看过」三态快捷按钮。
- 状态更新保留评分、短评和标签；HTTP 403 后刷新 `ck` 并重试一次。
- 收藏卡片与影视详情页的云易搜、狗盘搜索入口。
- 用户脚本与 Chromium Manifest V3 扩展的统一构建流程。
- Playwright 模拟回归、GitHub Actions CI 和 Release 工作流。

[Unreleased]: https://github.com/anaconda110/douban-wish-grid/compare/v1.8.0...HEAD
[1.8.0]: https://github.com/anaconda110/douban-wish-grid/releases/tag/v1.8.0
