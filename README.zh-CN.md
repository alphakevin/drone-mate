<div align="center">

<img src="build/icon.png" alt="Drone Mate Logo" width="88" height="88" />

# Drone Mate — 航拍素材与飞行遥测工作室

**面向大疆无人机与航拍素材的本地化桌面管理、极速回放与 2D/3D 飞行轨迹可视化工具 — 100% 本地运行、无损管理、开箱即用。**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platforms](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey)](#下载与安装)
[![Release](https://img.shields.io/github/v/release/alphakevin/drone-mate?include_prereleases&label=Release)](https://github.com/alphakevin/drone-mate/releases)

[English](README.md) · [简体中文](README.zh-CN.md) · [官网与 15 秒演示](https://alphakevin.github.io/drone-mate/) · [下载安装包](https://github.com/alphakevin/drone-mate/releases)

<br />

<a href="docs/assets/intro-highlight.mp4">
  <img src="docs/assets/hero.png" alt="Drone Mate 3D 第一视角同步与遥测工作室" width="100%" />
</a>

<sub>
  <strong>3D 真实无人机第一视角同步（POV Sync）</strong> — 立体航迹丝带、照片打点、高度/速度遥测曲线与航拍视频实时联动。
  <a href="docs/assets/intro-highlight.mp4">观看 15 秒亮点演示视频</a>。
</sub>

</div>

---

## 为什么选择 Drone Mate？

航拍 TF 卡里动辄堆积数百个 `DJI_YYYYMMDD...` 文件夹、`.LRF` 代理文件与 `.SRT` 遥测字幕，普通文件管理器既难以按地点回忆，也无法结合飞行轨迹浏览素材。**Drone Mate** 在绝不修改原始素材的前提下，为你构建一站式本地航拍素材库：

- **无损 TF 卡 / 移动硬盘导入** — 插入无人机存储卡自动识别并记录设备指纹，默认完整保留原卡目录结构（`preserve-original`），在本地 SQLite 中生成可自由编辑的**虚拟标签**。
- **高效浏览与多维筛选** — 资源管理器式**虚拟标签**树（自动聚合日期 + 逆地理编码地名）与只读设备根目录并存，支持按**焦段/镜头**、**横竖屏方向**、**媒体类型**及**组合素材包 / 全部原始文件**组合筛选。
- **2D / 3D 航迹地图与第一视角同步** — 支持缩放聚合 POI 气泡、按片段或高度着色的航迹线、真北校准云台视场角（FOV）锥面、3D 航迹丝带，以及基于 GPS、高度、云台偏航/俯仰与焦距 60fps 还原的 **POV Sync / 3D 追随 / 自由环绕**视角。
- **免 Key 开箱即用，支持多地图源切换** — 默认内置 **OpenStreetMap (MapLibre)** 无需任何 API Key；按需接入 **高德地图（AMap）**、**Google Maps** 或 **ArcGIS** 获取高精度卫星图与 3D 地形。
- **极速 HUD 播放器与 GPX 导出** — 支持 **`LRF 代理`** 与 **`原始 MP4`** 秒级切换，拖动底部高度/速度曲线实时联动地图与画面，支持收藏标星与导出 **`.gpx`** 轨迹。
- **100% 本地隐私与中英双语** — 所有视频与照片均留在本地磁盘，地图 API Key 使用系统加密存储（macOS Keychain / Windows DPAPI），内置完整中英文界面与跨平台快捷键。

---

## 下载与安装

前往 [**GitHub Releases**](https://github.com/alphakevin/drone-mate/releases) 下载对应系统的安装包：

| 平台 | 安装包格式 |
| :--- | :--- |
| **macOS** | `.dmg` / `.zip` |
| **Windows** | `.exe`（NSIS 安装程序） |
| **Linux** | `.AppImage` / `.deb` |

> **关于未签名开源版本的提示：** 早期社区构建暂未购买付费签名证书。
> - **macOS：** 若提示“无法验证开发者”，请右键点击 **Drone Mate.app → 打开**，或在终端执行 `xattr -cr "/Applications/Drone Mate.app"`。
> - **Windows：** 若弹出 SmartScreen 提示，点击 **更多信息 → 仍要运行**。

---

## 支持的地图源

通过可扩展地图注册表（[`src/renderer/src/components/map/registry.ts`](src/renderer/src/components/map/registry.ts)），可在应用**偏好设置**中自由切换：

| 地图源 | 是否需要 API Key | 2D / 3D | 图层支持 | 适用场景 |
| :--- | :---: | :---: | :--- | :--- |
| **OpenStreetMap (MapLibre)** | 否（免费） | 2D + 3D | 路网地图 | 零配置开箱即用 |
| **高德地图（AMap）** | 可选配置 | 2D + 3D | 卫星图、混合图、路网 | 中国高清卫星图与 3D 地图支持 |
| **Google Maps** | 可选配置 | 2D + 3D | 卫星图、地形图、混合图 | 全球高精度 3D 卫星地形 |
| **ArcGIS** | 可选配置 | 2D | 卫星图、地形图、混合图、路网 | 全球高清卫星影像 |

---

## 支持的素材与遥测格式

基于 **DJI Mavic 4 Pro** 深度开发与测试，兼容主流大疆无人机素材与遥测结构：

- **视频与遥测：** `.MP4` + `.LRF` 代理视频 + `.SRT` 字幕遥测 + 内嵌 `djmd` protobuf 遥测
- **照片与拍摄模式：** `.JPG`、`.DNG`（RAW）、`PANORAMA` 全景、`HYPERLAPSE` 延时摄影
- **地图对齐：** 内置多区域地图对齐选项，确保海内外航迹与画面精准贴合

> 欢迎提交 [设备适配 / 功能建议](https://github.com/alphakevin/drone-mate/issues/new/choose)，帮助完善更多大疆机型（Mini、Air、Avata、Matrice 等）支持！

---

## 从源码构建

需要 **Node.js 20+**。

```bash
# 1. 克隆仓库并安装依赖
git clone https://github.com/alphakevin/drone-mate.git
cd drone-mate
npm install

# 2. 启动开发模式
npm run dev

# 3. 类型检查与生产构建
npm run typecheck
npm run build
```

本地打包桌面安装包：

```bash
npm run package:mac    # macOS (.dmg, .zip)
npm run package:win    # Windows (.exe)
npm run package:linux  # Linux (.AppImage, .deb)
```

如需配置高德 / Google / ArcGIS 地图 Key，可直接在应用内**偏好设置**填写（系统级加密存储），或参考 `.env.example` 创建本地 `.env.local`。

---

## 参与贡献

欢迎任何形式的贡献——包括新机型遥测解析、新地图源插件、多语言翻译或 Bug 修复。详见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 开源协议

基于 [MIT License](LICENSE) 开源 © 2026 Yi Ma
