import type { Language } from '@shared/types'

const dict = {
  en: {
    browse: 'Browse',
    mapView: 'Map View',
    searchPlaceholder: 'Search filename, lens (168mm), device, or trip...',
    importCard: 'Import Card / Folder',
    rescan: 'Rescan',
    scanning: 'Scanning...',
    settings: 'Settings',
    libraryTree: 'Library Tree',
    readOnly: 'Read-Only',
    allLenses: 'All Lenses',
    lens: 'Lens',
    orientation: 'Orientation',
    all: 'All',
    horizontal: 'Horizontal',
    vertical: 'Vertical',
    type: 'Type',
    videos: 'Videos',
    photos: 'Photos',
    groupedBundles: 'Grouped Bundles',
    allRawFiles: 'All Raw Files',
    thumbnails: 'Thumbnails',
    details: 'Details',
    viewOnMap: 'View on Map',
    locateOnMap: 'Locate on Map',
    revealExplorer: 'Reveal in Explorer',
    exportGpx: 'Export GPX',
    allPois: 'All POIs',
    flightRoutes: 'Flight Routes & Pins',
    allDevices: 'All Devices (Universal)',
    openInBrowse: 'Open in Browse',
    satellite: 'Satellite',
    terrain: 'Terrain',
    hybrid: 'Hybrid',
    colorByClip: 'Color: Clip',
    colorByAlt: 'Color: Altitude',
    altProfile: 'Relative Altitude Profile (m) · Click or scrub to sync drone',
    noMediaMatch: 'No media matches the current filters.',
    resetFilters: 'Reset Filters',
    noApiKeyTitle: 'Google Maps API Key Not Configured',
    noApiKeyDesc: 'Add your key to .env.local or Settings to load live Google Satellite & Terrain maps.',
    driveDetected: 'Drone TF Card Detected',
    ingestTitle: 'Import Drone / Camera Media',
    separateMode: 'Separate per Device',
    universalMode: 'Universal by Trip',
    hybridMode: 'Trip + Device Subfolder',
    startImport: 'Start Import',
    importing: 'Importing...',
    dismiss: 'Dismiss',
    copyVerify: 'Copy & Verify (keep card intact)',
    moveFiles: 'Move Files',
    keepLrf: 'Keep .LRF proxies (0ms instant preview)'
  },
  zh: {
    browse: '文件浏览',
    mapView: '地图视图',
    searchPlaceholder: '搜索文件名、焦段 (168mm)、设备或地点...',
    importCard: '导入存储卡 / 目录',
    rescan: '重新扫描',
    scanning: '扫描中...',
    settings: '设置',
    libraryTree: '媒体目录树',
    readOnly: '只读',
    allLenses: '全部焦段',
    lens: '焦段',
    orientation: '画幅',
    all: '全部',
    horizontal: '横屏',
    vertical: '竖屏',
    type: '类型',
    videos: '视频',
    photos: '照片',
    groupedBundles: '合并素材组',
    allRawFiles: '展开原始文件',
    thumbnails: '缩略图',
    details: '详细列表',
    viewOnMap: '在地图查看',
    locateOnMap: '地图定位',
    revealExplorer: '资源管理器打开',
    exportGpx: '导出 GPX',
    allPois: '全部航拍点',
    flightRoutes: '航线与机位',
    allDevices: '全部设备 (统一视图)',
    openInBrowse: '在浏览页打开',
    satellite: '卫星图',
    terrain: '地形图',
    hybrid: '混合图',
    colorByClip: '着色: 素材',
    colorByAlt: '着色: 高度',
    altProfile: '相对高度曲线 (m) · 点击或拖动实时同步无人机位置',
    noMediaMatch: '当前筛选条件下没有匹配的素材。',
    resetFilters: '重置筛选',
    noApiKeyTitle: '尚未配置 Google Maps API Key',
    noApiKeyDesc: '请在 .env.local 或「设置」中填入 API Key 以加载 Google 卫星/地形地图。',
    driveDetected: '检测到无人机存储卡',
    ingestTitle: '导入无人机 / 相机素材',
    separateMode: '按设备分别归档',
    universalMode: '按行程统一合并',
    hybridMode: '行程目录 + 设备子目录',
    startImport: '开始导入',
    importing: '正在导入...',
    dismiss: '关闭',
    copyVerify: '安全复制并校验（保留原卡）',
    moveFiles: '移动文件',
    keepLrf: '保留 .LRF 代理文件（极速零延迟预览）'
  }
} as const

export type TranslationKey = keyof typeof dict.en

export function t(lang: Language, key: TranslationKey): string {
  return dict[lang]?.[key] || dict.en[key]
}

export function revealInOsLabel(lang: Language): string {
  const plat = typeof window !== 'undefined' ? window.droneMate?.platform : 'win32'
  if (plat === 'darwin') {
    return lang === 'zh' ? '在访达中显示' : 'Reveal in Finder'
  }
  if (plat === 'win32') {
    return lang === 'zh' ? '在资源管理器中显示' : 'Reveal in Explorer'
  }
  return lang === 'zh' ? '在文件管理器中显示' : 'Reveal in File Manager'
}
