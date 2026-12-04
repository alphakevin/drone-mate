import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Film,
  Folder,
  FolderOpen,
  Globe,
  HardDrive,
  Image as ImageIcon,
  LayoutGrid,
  List,
  MapPin,
  Maximize2,
  Pencil,
  Play,
  SlidersHorizontal,
  Star
} from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { revealInOsLabel, t } from '../i18n'
import {
  dedupeBundlesByAsset,
  formatBytes,
  formatDuration,
  formatVirtualTagDisplay,
  getVirtualTagGroupMeta,
  thumbUrl
} from '../utils/format'
import { SelectMenu } from './SelectMenu'
import {
  getShortcutLabel,
  hasNonShiftModifier,
  isCopyPathShortcut,
  isEditTagShortcut,
  isMacPlatform,
  isRevealShortcut,
  isTextInputTarget,
  withShortcutHint
} from '../utils/shortcuts'
import type { FolderTreeNode, MediaBundle } from '@shared/types'

interface RawRow {
  rowId: string
  bundle: MediaBundle
  displayName: string
  rawExt?: string
  rawPath?: string
  rawSize?: number
}

export const BrowseView: React.FC = () => {
  const {
    settings,
    bundles,
    pois,
    tree,
    selectedTreeId,
    setSelectedTreeId,
    browseMode,
    setBrowseMode,
    bundleMode,
    setBundleMode,
    browseLens,
    setBrowseLens,
    browseOrient,
    setBrowseOrient,
    browseKind,
    setBrowseKind,
    selectedBrowseBundleId,
    setSelectedBrowseBundleId,
    searchQuery,
    openMapFromBrowse,
    jumpBundleToMap,
    openFullscreen,
    openEditTagModal,
    toggleStar,
    updateSettings,
    renameLibraryRoot,
    handleMissingSource,
    showToast
  } = useAppStore()

  const lang = settings?.language || 'en'
  const showTagDate = settings?.showTagDate ?? true
  const showTagPlace = settings?.showTagPlace ?? true
  const virtualTagGroupBy = settings?.virtualTagGroupBy || 'none'
  const dateFormat = settings?.dateFormat || 'iso'

  const toggleTagPart = (part: 'date' | 'place'): void => {
    if (part === 'date') {
      const nextDate = !showTagDate
      void updateSettings({ showTagDate: nextDate, showTagPlace: nextDate ? showTagPlace : true })
    } else {
      const nextPlace = !showTagPlace
      void updateSettings({ showTagPlace: nextPlace, showTagDate: nextPlace ? showTagDate : true })
    }
  }
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [renamingRootId, setRenamingRootId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const gridRef = useRef<HTMLDivElement | null>(null)
  const itemRefs = useRef<Record<string, HTMLElement | null>>({})
  const [contextMenu, setContextMenu] = useState<
    | { kind: 'file'; x: number; y: number; row: RawRow }
    | { kind: 'folder'; x: number; y: number; node: FolderTreeNode; realPath: string | null; poiKey: string | null }
    | null
  >(null)

  useEffect(() => {
    if (!contextMenu) return
    const close = (): void => setContextMenu(null)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setContextMenu(null)
    }
    window.addEventListener('click', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [contextMenu])

  const openFileContextMenu = (e: React.MouseEvent, row: RawRow): void => {
    e.preventDefault()
    e.stopPropagation()
    setSelectedBrowseBundleId(row.rowId)
    const menuW = 224
    const menuH = 240
    const x = Math.min(e.clientX, window.innerWidth - menuW - 8)
    const y = Math.min(e.clientY, window.innerHeight - menuH - 8)
    setContextMenu({ kind: 'file', x: Math.max(8, x), y: Math.max(8, y), row })
  }

  const openFolderContextMenu = (e: React.MouseEvent, node: FolderTreeNode): void => {
    e.preventDefault()
    e.stopPropagation()
    setSelectedTreeId(node.id)
    let realPath: string | null = null
    let poiKey: string | null = null
    if (node.kind === 'root' || node.kind === 'folder') {
      realPath = node.path
      const matchBundle = bundles.find((b) => b.folderPath.toLowerCase() === node.path.toLowerCase())
      if (matchBundle) poiKey = matchBundle.poiKey || `${matchBundle.dateKey}_${matchBundle.folderName}`
    } else if (node.kind === 'universal-trip') {
      poiKey = node.path
      const matchedPoi = pois.find((p) => p.id === node.path)
      realPath = matchedPoi?.folderPaths[0] || null
      if (!realPath) {
        const matchedBundle = bundles.find((b) => (b.poiKey || `${b.dateKey}_${b.folderName}`) === node.path)
        realPath = matchedBundle?.folderPath || null
      }
    }
    const menuW = 228
    const menuH = 195
    const x = Math.min(e.clientX, window.innerWidth - menuW - 8)
    const y = Math.min(e.clientY, window.innerHeight - menuH - 8)
    setContextMenu({ kind: 'folder', x: Math.max(8, x), y: Math.max(8, y), node, realPath, poiKey })
  }

  const isExpanded = (node: FolderTreeNode, depth: number): boolean => {
    if (expanded[node.id] !== undefined) return expanded[node.id]
    // Auto-expand root levels & Organized folder by default
    return depth < 2 || node.name.toLowerCase() === 'organized'
  }

  const toggleNode = (id: string, current: boolean): void => {
    setExpanded((prev) => ({ ...prev, [id]: !current }))
  }

  const displayTree = useMemo<FolderTreeNode[]>(() => {
    if (virtualTagGroupBy === 'none') return tree
    return tree.map((node) => {
      if (node.kind !== 'universal-root') return node
      const groupMap = new Map<string, { label: string; children: FolderTreeNode[]; count: number }>()
      for (const child of node.children) {
        const meta = getVirtualTagGroupMeta(child.name, virtualTagGroupBy, dateFormat, lang)
        const existing = groupMap.get(meta.key)
        if (existing) {
          existing.children.push(child)
          existing.count += child.count
        } else {
          groupMap.set(meta.key, { label: meta.label, children: [child], count: child.count })
        }
      }
      const groupNodes: FolderTreeNode[] = Array.from(groupMap.entries())
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([key, g]) => ({
          id: `universal-group::${key}`,
          name: g.label,
          path: key,
          rootId: 'universal',
          kind: 'universal-group',
          count: g.count,
          children: g.children
        }))
      return { ...node, children: groupNodes }
    })
  }, [tree, virtualTagGroupBy, dateFormat, lang])

  // Find selected folder node metadata
  const selectedNode = useMemo(() => {
    const find = (nodes: FolderTreeNode[]): FolderTreeNode | null => {
      for (const n of nodes) {
        if (n.id === selectedTreeId) return n
        const child = find(n.children)
        if (child) return child
      }
      return null
    }
    return find(displayTree)
  }, [displayTree, selectedTreeId])

  // Bundles inside the selected folder branch
  const folderBundles = useMemo(() => {
    if (!selectedNode) return bundles
    if (selectedNode.kind === 'universal-root') {
      return dedupeBundlesByAsset(
        bundles.filter(
          (b) =>
            b.kind !== 'panorama' &&
            b.kind !== 'hyperlapse' &&
            !/^(panorama|hyperlapse)$/i.test(b.folderName.trim())
        )
      )
    }
    if (selectedNode.kind === 'universal-group') {
      const poiKeySet = new Set(selectedNode.children.map((c) => c.path))
      return dedupeBundlesByAsset(
        bundles.filter((b) => {
          if (
            b.kind === 'panorama' ||
            b.kind === 'hyperlapse' ||
            /^(panorama|hyperlapse)$/i.test(b.folderName.trim())
          ) {
            return false
          }
          const poiId = b.poiKey || `${b.dateKey}_${b.folderName}`
          return poiKeySet.has(poiId)
        })
      )
    }
    if (selectedNode.kind === 'universal-trip') {
      const targetPoiKey = selectedNode.path
      return dedupeBundlesByAsset(
        bundles.filter((b) => {
          if (
            b.kind === 'panorama' ||
            b.kind === 'hyperlapse' ||
            /^(panorama|hyperlapse)$/i.test(b.folderName.trim())
          ) {
            return false
          }
          const poiId = b.poiKey || `${b.dateKey}_${b.folderName}`
          return poiId === targetPoiKey
        })
      )
    }
    if (selectedNode.kind === 'root') {
      return bundles.filter((b) => b.rootId === selectedNode.rootId)
    }
    const targetPrefix = selectedNode.path.toLowerCase()
    return bundles.filter((b) => {
      const fp = b.folderPath.toLowerCase()
      return fp === targetPrefix || fp.startsWith(targetPrefix + '\\') || fp.startsWith(targetPrefix + '/')
    })
  }, [bundles, pois, selectedNode])

  // Dynamically derive available lens focal lengths from the current folder (or full library)
  const availableLenses = useMemo(() => {
    const set = new Set<number>()
    folderBundles.forEach((b) => {
      if (b.focalLength) set.add(b.focalLength)
    })
    return Array.from(set).sort((a, b) => a - b)
  }, [folderBundles])

  // Apply Lens, Orientation, Type, Search filters & optional raw unbundling
  const rows: RawRow[] = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const filtered = folderBundles.filter((b) => {
      if (browseLens !== 'all' && b.focalLength !== browseLens) return false
      if (browseOrient !== 'all' && b.orientation !== browseOrient) return false
      if (browseKind === 'video' && b.kind !== 'video' && b.kind !== 'hyperlapse') return false
      if (browseKind === 'photo' && b.kind !== 'photo' && b.kind !== 'panorama') return false
      if (q) {
        const hay = `${b.baseName} ${b.folderName} ${b.deviceName} ${b.focalLength || ''}mm`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })

    if (bundleMode) {
      return filtered.map((b) => ({
        rowId: b.id,
        bundle: b,
        displayName: b.baseName
      }))
    }

    const out: RawRow[] = []
    for (const b of filtered) {
      for (const sc of b.sidecars) {
        out.push({
          rowId: `${b.id}::${sc.path}`,
          bundle: b,
          displayName: `${b.baseName}${sc.ext.startsWith('.') ? sc.ext : ` (${sc.ext})`}`,
          rawExt: sc.ext.replace(/^\./, ''),
          rawPath: sc.path,
          rawSize: sc.size
        })
      }
    }
    return out
  }, [folderBundles, browseLens, browseOrient, browseKind, searchQuery, bundleMode])

  const selectedRow = rows.find((r) => r.rowId === selectedBrowseBundleId) || rows[0] || null
  const uniquePlaylistIds = useMemo(() => Array.from(new Set(rows.map((r) => r.bundle.id))), [rows])

  // Always stat file first whenever selected in Thumbnail or Details List view
  const selectBrowseRow = (row: RawRow): void => {
    setSelectedBrowseBundleId(row.rowId)
    const targetPath = row.rawPath || row.bundle.masterPath
    void handleMissingSource(row.bundle, targetPath)
  }

  // BrowseView keyboard shortcuts (navigation, preview, triage, filters, OS actions)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || contextMenu) return
      const state = useAppStore.getState()
      if (state.mainView !== 'browse') return
      if (
        state.fullscreenBundleId ||
        state.settingsOpen ||
        state.ingestModalOpen ||
        Boolean(state.editingTagPoiKey) ||
        state.shortcutsModalOpen
      ) {
        return
      }
      if (isTextInputTarget(e.target)) return

      // Reveal in Finder / Explorer (⌥⌘R / Shift+Alt+R)
      if (isRevealShortcut(e)) {
        if (selectedRow) {
          e.preventDefault()
          const target = selectedRow.rawPath || selectedRow.bundle.masterPath
          void window.droneMate.revealInExplorer(target).then((ok) => {
            if (ok === false) void handleMissingSource(selectedRow.bundle, target)
          })
        }
        return
      }

      // Copy File Path (⌥⌘C / Ctrl+Shift+C)
      if (isCopyPathShortcut(e)) {
        if (selectedRow) {
          e.preventDefault()
          const target = selectedRow.rawPath || selectedRow.bundle.masterPath
          void navigator.clipboard.writeText(target)
          showToast(lang === 'zh' ? '已复制文件路径' : 'Copied file path')
        }
        return
      }

      // macOS ⌘↑ / ⌘↓ jump to first / last item
      if (isMacPlatform() && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && rows.length > 0) {
          e.preventDefault()
          const next = e.key === 'ArrowUp' ? rows[0] : rows[rows.length - 1]
          selectBrowseRow(next)
          itemRefs.current[next.rowId]?.scrollIntoView({ block: 'nearest' })
          return
        }
      }

      // Edit Date & Place Tag (T or Windows F2)
      if (isEditTagShortcut(e)) {
        const key =
          selectedRow
            ? selectedRow.bundle.poiKey || `${selectedRow.bundle.dateKey}_${selectedRow.bundle.folderName}`
            : selectedNode?.kind === 'universal-trip'
              ? selectedNode.path
              : null
        if (key) {
          e.preventDefault()
          openEditTagModal(key)
        }
        return
      }

      if (hasNonShiftModifier(e)) return

      // Reset filters (Shift+X)
      if (e.shiftKey && e.key.toLowerCase() === 'x') {
        e.preventDefault()
        setBrowseLens('all')
        setBrowseOrient('all')
        setBrowseKind('all')
        return
      }

      if (e.shiftKey) return

      // Grid / List navigation
      if (
        rows.length > 0 &&
        (e.key === 'ArrowRight' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowDown' ||
          e.key === 'ArrowUp' ||
          e.key === 'Home' ||
          e.key === 'End')
      ) {
        e.preventDefault()
        const curIdx = selectedRow ? rows.findIndex((r) => r.rowId === selectedRow.rowId) : -1
        let cols = 1
        if (browseMode === 'grid' && gridRef.current) {
          const tpl = window.getComputedStyle(gridRef.current).gridTemplateColumns
          const count = tpl ? tpl.trim().split(/\s+/).length : 1
          cols = Math.max(1, count)
        }
        let nextIdx = curIdx < 0 ? 0 : curIdx
        if (e.key === 'Home') nextIdx = 0
        else if (e.key === 'End') nextIdx = rows.length - 1
        else if (e.key === 'ArrowRight') nextIdx = Math.min(rows.length - 1, nextIdx + 1)
        else if (e.key === 'ArrowLeft') nextIdx = Math.max(0, nextIdx - 1)
        else if (e.key === 'ArrowDown') nextIdx = Math.min(rows.length - 1, nextIdx + cols)
        else if (e.key === 'ArrowUp') nextIdx = Math.max(0, nextIdx - cols)

        const targetRow = rows[nextIdx]
        if (targetRow) {
          selectBrowseRow(targetRow)
          itemRefs.current[targetRow.rowId]?.scrollIntoView({ block: 'nearest' })
        }
        return
      }

      // Space or Enter -> Open Full-Screen Preview
      if ((e.key === ' ' || e.key === 'Enter') && selectedRow) {
        e.preventDefault()
        openFullscreen(selectedRow.bundle.id, uniquePlaylistIds)
        return
      }

      const lower = e.key.toLowerCase()
      if (lower === 'g') {
        e.preventDefault()
        setBrowseMode('grid')
      } else if (lower === 'l') {
        e.preventDefault()
        setBrowseMode('list')
      } else if (lower === 'b') {
        e.preventDefault()
        setBundleMode(!bundleMode)
      } else if (lower === 'p' && selectedRow) {
        e.preventDefault()
        void toggleStar(selectedRow.bundle.id)
      } else if (lower === 'm') {
        e.preventDefault()
        if (selectedRow?.bundle.lat != null) {
          jumpBundleToMap(selectedRow.bundle)
        } else {
          openMapFromBrowse(selectedTreeId)
        }
      } else if (lower === '1') {
        e.preventDefault()
        setBrowseKind('all')
      } else if (lower === '2') {
        e.preventDefault()
        setBrowseKind('video')
      } else if (lower === '3') {
        e.preventDefault()
        setBrowseKind('photo')
      } else if (lower === 'o') {
        e.preventDefault()
        const order: Array<'all' | 'landscape' | 'portrait'> = ['all', 'landscape', 'portrait']
        const idx = order.indexOf(browseOrient === 'square' ? 'all' : browseOrient)
        setBrowseOrient(order[(idx + 1) % order.length])
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    contextMenu,
    rows,
    selectedRow,
    selectedNode,
    selectedTreeId,
    browseMode,
    bundleMode,
    browseOrient,
    uniquePlaylistIds,
    lang
  ])

  // Watch the currently viewed physical folder so external file deletions auto-refresh the view
  useEffect(() => {
    if (!window.droneMate.watchFolder) return
    const targetDir =
      selectedNode && (selectedNode.kind === 'folder' || selectedNode.kind === 'root')
        ? selectedNode.path
        : selectedRow?.bundle.folderPath || null
    void window.droneMate.watchFolder(targetDir)
  }, [selectedNode?.id, selectedNode?.path])

  const renderTreeNodes = (nodes: FolderTreeNode[], depth = 0): React.ReactNode => {
    return nodes.map((node) => {
      const hasChildren = node.children.length > 0
      const open = isExpanded(node, depth)
      const isSelected = node.id === selectedTreeId

      const Icon =
        node.kind === 'universal-root'
          ? Globe
          : node.kind === 'root'
            ? HardDrive
            : open && hasChildren
              ? FolderOpen
              : Folder

      return (
        <div key={node.id}>
          <div
            onClick={() => setSelectedTreeId(node.id)}
            onContextMenu={(e) => openFolderContextMenu(e, node)}
            style={{ paddingLeft: `${depth * 14 + 8}px` }}
            className={`group flex items-center justify-between gap-1.5 pr-2 py-1.5 rounded-md text-xs cursor-pointer transition border ${
              isSelected
                ? 'bg-sky-500/15 text-sky-300 border-sky-500/35 font-medium'
                : 'border-transparent text-slate-300 hover:bg-slate-800/70 hover:text-white'
            }`}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              {hasChildren ? (
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    toggleNode(node.id, open)
                  }}
                  className="p-0.5 -ml-1 rounded hover:bg-slate-700/60 text-slate-400"
                >
                  {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                </button>
              ) : (
                <span className="w-4 shrink-0" />
              )}
              <Icon
                className={`w-3.5 h-3.5 shrink-0 ${
                  node.kind === 'universal-root'
                    ? 'text-cyan-400'
                    : node.kind === 'root'
                      ? 'text-amber-400'
                      : isSelected
                        ? 'text-sky-400'
                        : 'text-slate-400'
                }`}
              />
              {node.kind === 'root' && renamingRootId === node.rootId ? (
                <input
                  type="text"
                  autoFocus
                  value={renameDraft}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation()
                    if (e.key === 'Enter') {
                      const next = renameDraft.trim()
                      if (next && next !== node.name) {
                        void renameLibraryRoot(node.rootId, next)
                      }
                      setRenamingRootId(null)
                    } else if (e.key === 'Escape') {
                      setRenamingRootId(null)
                    }
                  }}
                  onBlur={() => {
                    const next = renameDraft.trim()
                    if (next && next !== node.name) {
                      void renameLibraryRoot(node.rootId, next)
                    }
                    setRenamingRootId(null)
                  }}
                  className="flex-1 min-w-0 h-5 px-1.5 rounded bg-slate-950 border border-sky-400 text-xs text-white focus:outline-none"
                />
              ) : (
                <span
                  className="truncate"
                  title={node.kind === 'universal-root' ? (lang === 'zh' ? '全部媒体' : 'All Media') : node.name}
                >
                  {node.kind === 'universal-root'
                    ? lang === 'zh'
                      ? '全部媒体'
                      : 'All Media'
                    : node.kind === 'universal-trip'
                      ? formatVirtualTagDisplay(
                          node.name,
                          showTagDate,
                          showTagPlace,
                          dateFormat,
                          virtualTagGroupBy,
                          lang
                        )
                      : node.name}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {node.kind === 'root' && renamingRootId !== node.rootId && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    setRenamingRootId(node.rootId)
                    setRenameDraft(node.name)
                  }}
                  title={lang === 'zh' ? '重命名虚拟目录' : 'Rename virtual folder'}
                  className="p-0.5 rounded opacity-0 group-hover:opacity-100 hover:bg-slate-700/80 text-slate-400 hover:text-amber-300 transition"
                >
                  <Pencil className="w-3 h-3" />
                </button>
              )}
              {node.kind === 'universal-root' && (
                <div
                  className="inline-flex items-center gap-0.5 mr-0.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => toggleTagPart('date')}
                    title={lang === 'zh' ? '显示或隐藏日期' : 'Show or hide date in Virtual Tags'}
                    className={`px-1.5 py-0.5 rounded text-[10px] border transition ${
                      showTagDate
                        ? 'bg-sky-500/20 border-sky-500/50 text-sky-300 font-medium'
                        : 'bg-slate-900/70 border-slate-700/80 text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    {lang === 'zh' ? '日期' : 'Date'}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleTagPart('place')}
                    title={lang === 'zh' ? '显示或隐藏地点' : 'Show or hide place in Virtual Tags'}
                    className={`px-1.5 py-0.5 rounded text-[10px] border transition ${
                      showTagPlace
                        ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300 font-medium'
                        : 'bg-slate-900/70 border-slate-700/80 text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    {lang === 'zh' ? '地点' : 'Place'}
                  </button>
                </div>
              )}
              {node.kind === 'root' && node.readOnly && (
                <span className="text-[10px] px-1 rounded bg-emerald-500/15 text-emerald-400 font-mono">RO</span>
              )}
              <span className="text-[11px] font-mono text-slate-500">{node.count}</span>
            </div>
          </div>
          {hasChildren && open && <div>{renderTreeNodes(node.children, depth + 1)}</div>}
        </div>
      )
    })
  }

  const handleOpenFolderOnMap = (): void => {
    openMapFromBrowse(selectedTreeId)
  }

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden">
      {/* Left Pane: Windows Explorer Folder Tree */}
      <aside className="w-64 lg:w-72 shrink-0 border-r border-slate-800 bg-[#0e1520] flex flex-col min-h-0">
        <div className="px-3 py-2.5 border-b border-slate-800 flex items-center justify-between text-xs">
          <span className="font-semibold uppercase tracking-wider text-slate-400">{t(lang, 'browse.libraryTree')}</span>
          <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 font-mono text-[10px]">
            {t(lang, 'browse.readOnly')}
          </span>
        </div>

        <div className="flex-1 overflow-y-auto custom-scroll p-2 space-y-0.5">
          {displayTree.length > 0 ? (
            renderTreeNodes(displayTree)
          ) : (
            <div className="p-4 text-xs text-slate-500 text-center">No library folders configured yet.</div>
          )}
        </div>

        <div className="p-3 border-t border-slate-800 bg-slate-900/50 text-xs space-y-1">
          <div className="flex items-center justify-between text-slate-400">
            <span>Indexed Bundles</span>
            <span className="font-mono text-sky-400">{bundles.length}</span>
          </div>
          <div className="flex items-center justify-between text-slate-400">
            <span>.LRF Proxy Engine</span>
            <span className="text-emerald-400 font-medium">Instant</span>
          </div>
        </div>
      </aside>

      {/* Right Pane: Explorer Toolbar + Lens/Orientation Filters + Square Cover Grid / Details */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#0b1018]">
        {/* Row 1: Breadcrumb + Bundle Toggle + Thumbnails/Details Switcher */}
        <div className="px-4 py-2 border-b border-slate-800 bg-[#101826] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 text-xs min-w-0">
            <Folder className="w-4 h-4 text-sky-400 shrink-0" />
            <span className="font-mono text-slate-200 truncate">
              {selectedNode
                ? selectedNode.kind === 'universal-root'
                  ? lang === 'zh'
                    ? '全部媒体'
                    : 'All Media'
                  : selectedNode.kind === 'universal-group'
                    ? `${lang === 'zh' ? '全部媒体' : 'All Media'} › ${selectedNode.name}`
                    : selectedNode.kind === 'universal-trip'
                      ? `${lang === 'zh' ? '全部媒体' : 'All Media'} › ${formatVirtualTagDisplay(
                          selectedNode.name,
                          showTagDate,
                          showTagPlace,
                          dateFormat,
                          virtualTagGroupBy,
                          lang
                        )}`
                    : selectedNode.kind === 'root'
                      ? selectedNode.name
                      : selectedNode.path.replace(/\\/g, ' › ')
                : lang === 'zh'
                  ? '全部媒体'
                  : 'All Media'}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-400 font-mono shrink-0">
              {rows.length}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <SelectMenu
              prefix={lang === 'zh' ? '显示' : 'Files'}
              icon={<SlidersHorizontal className="w-3.5 h-3.5 text-cyan-400" />}
              value={bundleMode ? 'bundles' : 'raw'}
              onChange={(val) => setBundleMode(val === 'bundles')}
              options={[
                {
                  value: 'bundles',
                  label: t(lang, 'browse.groupedBundles'),
                  description:
                    lang === 'zh'
                      ? '将同组 MP4+LRF+SRT 与 DNG+JPG 合并显示为一条素材'
                      : 'Pairs MP4+LRF+SRT and DNG+JPG into one clean shot card'
                },
                {
                  value: 'raw',
                  label: t(lang, 'browse.allRawFiles'),
                  description:
                    lang === 'zh'
                      ? '像资源管理器一样逐个展开全部原始文件和附属文件'
                      : 'Lists every individual file separately like Windows Explorer'
                }
              ]}
            />

            <div className="inline-flex rounded-lg border border-slate-700 bg-slate-950 p-0.5">
              <button
                onClick={() => setBrowseMode('grid')}
                title={withShortcutHint(
                  t(lang, browseMode === 'grid' ? 'browse.thumbnailsActiveTip' : 'browse.thumbnailsSwitchTip'),
                  'browse-grid',
                  lang
                )}
                className={`px-2.5 py-1 rounded-md flex items-center gap-1 transition ${
                  browseMode === 'grid'
                    ? 'bg-sky-500 text-slate-950 font-semibold shadow-sm'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>{t(lang, 'browse.thumbnails')}</span>
              </button>
              <button
                onClick={() => setBrowseMode('list')}
                title={withShortcutHint(
                  t(lang, browseMode === 'list' ? 'browse.detailsActiveTip' : 'browse.detailsSwitchTip'),
                  'browse-list',
                  lang
                )}
                className={`px-2.5 py-1 rounded-md flex items-center gap-1 transition ${
                  browseMode === 'list'
                    ? 'bg-sky-500 text-slate-950 font-semibold shadow-sm'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                <span>{t(lang, 'browse.details')}</span>
              </button>
            </div>

            <button
              onClick={handleOpenFolderOnMap}
              title={withShortcutHint(t(lang, 'browse.viewOnMap'), 'browse-map', lang)}
              className="h-7 px-2.5 rounded-md bg-sky-500/15 text-sky-300 border border-sky-500/35 hover:bg-sky-500/25 font-medium flex items-center gap-1 transition"
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>{t(lang, 'browse.viewOnMap')}</span>
            </button>
          </div>
        </div>

        {/* Row 2: Lens Type + Vertical/Horizontal Orientation + Media Type Filter Ribbon */}
        <div className="px-4 py-2 border-b border-slate-800/90 bg-[#0d1420] flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-slate-400 font-medium mr-0.5">{t(lang, 'browse.lens')}:</span>
            <button
              onClick={() => setBrowseLens('all')}
              className={`px-2.5 py-1 rounded-full border transition ${
                browseLens === 'all'
                  ? 'bg-sky-500 text-slate-950 border-sky-500 font-semibold'
                  : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-sky-500/60'
              }`}
            >
              {t(lang, 'browse.allLenses')}
            </button>
            {availableLenses.map((fl) => (
              <button
                key={fl}
                onClick={() => setBrowseLens(fl)}
                className={`px-2.5 py-1 rounded-full border font-mono transition ${
                  browseLens === fl
                    ? 'bg-sky-500 text-slate-950 border-sky-500 font-semibold'
                    : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-sky-500/60'
                }`}
              >
                {fl}mm
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Orientation Filter */}
            <div className="flex items-center gap-1">
              <span className="text-slate-400 font-medium">{t(lang, 'browse.orientation')}:</span>
              {(['all', 'landscape', 'portrait'] as const).map((o) => (
                <button
                  key={o}
                  onClick={() => setBrowseOrient(o)}
                  className={`px-2 py-0.5 rounded border transition ${
                    browseOrient === o
                      ? 'bg-sky-500 text-slate-950 border-sky-500 font-medium'
                      : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                  }`}
                >
                  {o === 'all'
                    ? t(lang, 'common.all')
                    : o === 'landscape'
                      ? `▭ ${t(lang, 'browse.horizontal')}`
                      : `▯ ${t(lang, 'browse.vertical')}`}
                </button>
              ))}
            </div>

            {/* Type Filter */}
            <div className="flex items-center gap-1">
              <span className="text-slate-400 font-medium">{t(lang, 'browse.type')}:</span>
              {(['all', 'video', 'photo'] as const).map((k) => (
                <button
                  key={k}
                  onClick={() => setBrowseKind(k)}
                  className={`px-2 py-0.5 rounded border transition ${
                    browseKind === k
                      ? 'bg-sky-500 text-slate-950 border-sky-500 font-medium'
                      : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                  }`}
                >
                  {k === 'all' ? t(lang, 'common.all') : k === 'video' ? t(lang, 'browse.videos') : t(lang, 'browse.photos')}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Explorer Media Area */}
        <div className="flex-1 overflow-y-auto custom-scroll p-4">
          {rows.length === 0 ? (
            <div className="h-56 flex flex-col items-center justify-center gap-3 text-xs text-slate-400">
              <span>{t(lang, 'common.noMediaMatch')}</span>
              <button
                onClick={() => {
                  setBrowseLens('all')
                  setBrowseOrient('all')
                  setBrowseKind('all')
                }}
                className="px-3 py-1.5 rounded-md border border-slate-700 bg-slate-900 hover:border-sky-500 text-slate-200"
              >
                {t(lang, 'common.resetFilters')}
              </button>
            </div>
          ) : browseMode === 'grid' ? (
            <div ref={gridRef} className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
              {rows.map((r) => {
                const b = r.bundle
                const isSelected = selectedRow?.rowId === r.rowId
                const isVert = b.orientation === 'portrait'
                return (
                  <div
                    key={r.rowId}
                    ref={(el) => {
                      itemRefs.current[r.rowId] = el
                    }}
                    onClick={() => selectBrowseRow(r)}
                    onDoubleClick={() => openFullscreen(b.id, uniquePlaylistIds)}
                    onContextMenu={(e) => openFileContextMenu(e, r)}
                    className={`rounded-xl border overflow-hidden cursor-pointer transition flex flex-col bg-[#111927] ${
                      isSelected
                        ? 'border-sky-400 ring-1 ring-sky-400'
                        : 'border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    {/* 1:1 Square Edge-to-Edge Smart Cover Thumbnail */}
                    <div className="aspect-square relative bg-slate-900 overflow-hidden group">
                      <img
                        src={thumbUrl(b.id)}
                        alt={r.displayName}
                        loading="lazy"
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                        onError={(e) => {
                          ;(e.target as HTMLImageElement).style.opacity = '0'
                        }}
                      />
                      <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-transparent to-black/65 pointer-events-none" />

                      {/* Top Badges: Lens + Orientation */}
                      <div className="absolute top-2 inset-x-2 flex items-center justify-between gap-1 text-[10px] font-mono pointer-events-none">
                        {b.focalLength ? (
                          <span className="px-1.5 py-0.5 rounded hud-glass border border-slate-700/70 text-sky-300 font-semibold">
                            {b.focalLength}mm
                          </span>
                        ) : (
                          <span />
                        )}
                        <span className="px-1.5 py-0.5 rounded hud-glass border border-slate-700/70 text-slate-200">
                          {isVert ? '9:16' : '16:9'}
                        </span>
                      </div>

                      {/* Center Play Indicator for Videos */}
                      {b.kind === 'video' && (
                        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                          <span className="w-8 h-8 rounded-full bg-black/50 border border-white/35 text-white flex items-center justify-center backdrop-blur-sm">
                            <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                          </span>
                        </div>
                      )}

                      {/* Bottom Sidecar Badges & Duration/Size */}
                      <div className="absolute bottom-2 inset-x-2 flex items-center justify-between gap-1 text-[10px] font-mono pointer-events-none">
                        <div className="flex items-center gap-1 overflow-hidden">
                          {(r.rawExt ? [r.rawExt] : b.sidecars.map((s) => s.ext.replace(/^\./, ''))).slice(0, 3).map((ext) => (
                            <span
                              key={ext}
                              className="px-1 py-0.5 rounded bg-slate-950/85 border border-slate-700/80 text-slate-200"
                            >
                              {ext}
                            </span>
                          ))}
                        </div>
                        <span className="px-1.5 py-0.5 rounded bg-slate-950/85 text-slate-200 shrink-0">
                          {b.durationSec ? formatDuration(b.durationSec) : formatBytes(r.rawSize ?? b.totalSize)}
                        </span>
                      </div>
                    </div>

                    {/* Caption Footer */}
                    <div className="p-2 space-y-1 border-t border-slate-800/80">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-mono font-semibold text-slate-100 truncate" title={r.displayName}>
                          {r.displayName}
                        </span>
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            void toggleStar(b.id)
                          }}
                          className="shrink-0 text-slate-500 hover:text-amber-400"
                        >
                          <Star className={`w-3.5 h-3.5 ${b.starred ? 'fill-amber-400 text-amber-400' : ''}`} />
                        </button>
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono tabular-nums">
                        <span className="truncate">{b.capturedAt.slice(5, 16).replace('T', ' ')}</span>
                        <span className="shrink-0">{b.relAlt != null ? `${b.relAlt.toFixed(0)}m` : b.deviceName.slice(0, 10)}</span>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            /* Windows Explorer Details Table View */
            <div className="rounded-xl border border-slate-800 bg-[#101826] overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-900/90 text-slate-400">
                    <th className="py-2 px-3 font-medium">Name</th>
                    <th className="py-2 px-3 font-medium">Device</th>
                    <th className="py-2 px-3 font-medium">Lens</th>
                    <th className="py-2 px-3 font-medium">Frame</th>
                    <th className="py-2 px-3 font-medium">Sidecars</th>
                    <th className="py-2 px-3 font-medium">Captured</th>
                    <th className="py-2 px-3 font-medium">Rel / Abs Alt</th>
                    <th className="py-2 px-3 font-medium">GPS (WGS-84)</th>
                    <th className="py-2 px-3 font-medium text-right">Size</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 font-mono tabular-nums">
                  {rows.map((r) => {
                    const b = r.bundle
                    const isSelected = selectedRow?.rowId === r.rowId
                    return (
                      <tr
                        key={r.rowId}
                        ref={(el) => {
                          itemRefs.current[r.rowId] = el
                        }}
                        onClick={() => selectBrowseRow(r)}
                        onDoubleClick={() => openFullscreen(b.id, uniquePlaylistIds)}
                        onContextMenu={(e) => openFileContextMenu(e, r)}
                        className={`cursor-pointer transition ${
                          isSelected ? 'bg-sky-500/15 text-white' : 'text-slate-300 hover:bg-slate-800/50'
                        }`}
                      >
                        <td className="py-2 px-3 font-semibold flex items-center gap-2">
                          <button
                            onClick={(e) => {
                              e.stopPropagation()
                              void toggleStar(b.id)
                            }}
                            className="text-slate-500 hover:text-amber-400"
                          >
                            <Star className={`w-3.5 h-3.5 ${b.starred ? 'fill-amber-400 text-amber-400' : ''}`} />
                          </button>
                          {b.kind === 'video' ? (
                            <Film className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                          ) : (
                            <ImageIcon className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          )}
                          <span className="truncate max-w-[230px]" title={r.displayName}>
                            {r.displayName}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-slate-400">{b.deviceName}</td>
                        <td className="py-2 px-3 text-sky-300 font-semibold">{b.focalLength ? `${b.focalLength}mm` : '—'}</td>
                        <td className="py-2 px-3 text-slate-300">{b.orientation === 'portrait' ? '▯ 9:16' : '▭ 16:9'}</td>
                        <td className="py-2 px-3">
                          <div className="flex items-center gap-1">
                            {(r.rawExt ? [r.rawExt] : b.sidecars.map((s) => s.ext.replace(/^\./, ''))).map((ext) => (
                              <span key={ext} className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px]">
                                {ext}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="py-2 px-3 text-slate-400">{b.capturedAt.slice(0, 19).replace('T', ' ')}</td>
                        <td className="py-2 px-3">
                          {b.relAlt != null ? `${b.relAlt.toFixed(1)}m / ${b.absAlt?.toFixed(0) ?? '—'}m` : '—'}
                        </td>
                        <td className="py-2 px-3 text-slate-400">
                          {b.lat != null && b.lng != null ? `${b.lat.toFixed(5)}, ${b.lng.toFixed(5)}` : '—'}
                        </td>
                        <td className="py-2 px-3 text-right">{formatBytes(r.rawSize ?? b.totalSize)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Bottom Quick Inspector Status Bar */}
        <div className="border-t border-slate-800 bg-[#0e1520] px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          {selectedRow ? (
            <>
              <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums min-w-0">
                <span className="font-semibold text-slate-100 truncate max-w-[260px]">{selectedRow.displayName}</span>
                <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300">
                  {selectedRow.bundle.deviceName}
                </span>
                {selectedRow.bundle.focalLength && (
                  <span className="text-sky-300">{selectedRow.bundle.focalLength}mm</span>
                )}
                {selectedRow.bundle.iso && (
                  <span className="text-slate-400">
                    ISO {selectedRow.bundle.iso} · {selectedRow.bundle.shutter || '—'} · f/{selectedRow.bundle.fnum || '—'}
                  </span>
                )}
                {selectedRow.bundle.lat != null && selectedRow.bundle.lng != null && (
                  <span className="text-slate-400">
                    GPS {selectedRow.bundle.lat.toFixed(6)}, {selectedRow.bundle.lng.toFixed(6)}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={async () => {
                    const target = selectedRow.rawPath || selectedRow.bundle.masterPath
                    const ok = await window.droneMate.revealInExplorer(target)
                    if (ok === false) void handleMissingSource(selectedRow.bundle, target)
                  }}
                  title={withShortcutHint(revealInOsLabel(lang), 'reveal-in-os')}
                  className="px-2.5 py-1 rounded-md border border-slate-700 bg-slate-900 hover:border-slate-500 text-slate-200 flex items-center gap-1"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>{revealInOsLabel(lang)}</span>
                </button>
                {selectedRow.bundle.lat != null && (
                  <button
                    onClick={() => jumpBundleToMap(selectedRow.bundle)}
                    title={withShortcutHint(t(lang, 'browse.locateOnMap'), 'browse-map', lang)}
                    className="px-2.5 py-1 rounded-md bg-sky-500 text-slate-950 font-medium hover:bg-sky-400 flex items-center gap-1"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>{t(lang, 'browse.locateOnMap')}</span>
                  </button>
                )}
              </div>
            </>
          ) : (
            <span className="text-slate-500">Select a shot to inspect telemetry</span>
          )}
        </div>
      </div>

      {/* Right-Click Context Menu for Tree Folders & Media Files */}
      {contextMenu && (
        <div
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-56 rounded-xl border border-slate-700 bg-[#101826] shadow-2xl p-1.5 text-xs text-slate-200 space-y-0.5"
        >
          {contextMenu.kind === 'folder' ? (
            <>
              <div className="px-2.5 py-1 text-[10px] font-mono text-slate-400 truncate border-b border-slate-800 mb-1">
                {contextMenu.node.kind === 'universal-root'
                  ? lang === 'zh'
                    ? '虚拟标签'
                    : 'Virtual Tags'
                  : contextMenu.node.kind === 'universal-trip'
                    ? formatVirtualTagDisplay(contextMenu.node.name, showTagDate, showTagPlace)
                    : contextMenu.node.name}
              </div>

              {contextMenu.poiKey && (
                <button
                  onClick={() => {
                    if (contextMenu.poiKey) openEditTagModal(contextMenu.poiKey)
                    setContextMenu(null)
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-amber-500/15 hover:text-amber-200 flex items-center gap-2 transition"
                >
                  <Pencil className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>{lang === 'zh' ? '编辑日期与地点标签...' : 'Edit Date & Place Tag...'}</span>
                </button>
              )}

              {(contextMenu.node.kind === 'universal-root' || contextMenu.node.kind === 'universal-trip') && (
                <>
                  <button
                    onClick={() => {
                      toggleTagPart('date')
                      setContextMenu(null)
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-800 flex items-center justify-between gap-2 transition"
                  >
                    <span>{lang === 'zh' ? '标签显示日期' : 'Show Date in Tags'}</span>
                    {showTagDate && <Check className="w-3.5 h-3.5 text-sky-400 shrink-0" />}
                  </button>
                  <button
                    onClick={() => {
                      toggleTagPart('place')
                      setContextMenu(null)
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-800 flex items-center justify-between gap-2 transition"
                  >
                    <span>{lang === 'zh' ? '标签显示地点' : 'Show Place in Tags'}</span>
                    {showTagPlace && <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                  </button>
                  <div className="my-1 border-t border-slate-800" />
                </>
              )}

              {contextMenu.node.kind === 'root' && (
                <button
                  onClick={() => {
                    setRenamingRootId(contextMenu.node.rootId)
                    setRenameDraft(contextMenu.node.name)
                    setContextMenu(null)
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-amber-500/15 hover:text-amber-200 flex items-center gap-2 transition"
                >
                  <Pencil className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>{lang === 'zh' ? '重命名虚拟目录...' : 'Rename Virtual Folder...'}</span>
                </button>
              )}

              {contextMenu.realPath && (
                <button
                  onClick={() => {
                    if (contextMenu.realPath) void window.droneMate.revealInExplorer(contextMenu.realPath)
                    setContextMenu(null)
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-sky-500/15 hover:text-sky-200 flex items-center gap-2 transition"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span>{revealInOsLabel(lang)}</span>
                </button>
              )}

              <button
                onClick={() => {
                  const targetNode = contextMenu.node
                  setContextMenu(null)
                  openMapFromBrowse(targetNode.id)
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-800 flex items-center gap-2 transition"
              >
                <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{t(lang, 'browse.viewOnMap')}</span>
              </button>

              {contextMenu.node.kind === 'root' && (
                <button
                  onClick={() => {
                    setRenamingRootId(contextMenu.node.rootId)
                    setRenameDraft(contextMenu.node.name)
                    setContextMenu(null)
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-amber-500/15 hover:text-amber-200 flex items-center gap-2 transition"
                >
                  <Pencil className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>{lang === 'zh' ? '重命名虚拟目录...' : 'Rename Virtual Folder...'}</span>
                </button>
              )}

              {contextMenu.realPath && (
                <button
                  onClick={() => {
                    if (contextMenu.realPath) {
                      void navigator.clipboard.writeText(contextMenu.realPath)
                      showToast(lang === 'zh' ? '已复制文件夹路径' : 'Copied folder path')
                    }
                    setContextMenu(null)
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-800 flex items-center gap-2 transition"
                >
                  <Copy className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>{lang === 'zh' ? '复制文件夹路径' : 'Copy Folder Path'}</span>
                </button>
              )}
            </>
          ) : (
            <>
              <div className="px-2.5 py-1 text-[10px] font-mono text-slate-400 truncate border-b border-slate-800 mb-1">
                {contextMenu.row.displayName}
              </div>

              <button
                onClick={async () => {
                  const row = contextMenu.row
                  const target = row.rawPath || row.bundle.masterPath
                  setContextMenu(null)
                  const ok = await window.droneMate.revealInExplorer(target)
                  if (ok === false) void handleMissingSource(row.bundle, target)
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-sky-500/15 hover:text-sky-200 flex items-center justify-between gap-2 transition"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <FolderOpen className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span className="truncate">{revealInOsLabel(lang)}</span>
                </span>
                <span className="text-[10px] font-mono text-slate-500 shrink-0">{getShortcutLabel('reveal-in-os')}</span>
              </button>

              <button
                onClick={() => {
                  openFullscreen(contextMenu.row.bundle.id, uniquePlaylistIds)
                  setContextMenu(null)
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-800 flex items-center justify-between gap-2 transition"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Maximize2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="truncate">{lang === 'zh' ? '全屏播放 / 预览' : 'Open Full-Screen Player'}</span>
                </span>
                <span className="text-[10px] font-mono text-slate-500 shrink-0">{t(lang, 'common.keySpace')}</span>
              </button>

              {contextMenu.row.bundle.lat != null && (
                <button
                  onClick={() => {
                    jumpBundleToMap(contextMenu.row.bundle)
                    setContextMenu(null)
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-800 flex items-center justify-between gap-2 transition"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span className="truncate">{t(lang, 'browse.locateOnMap')}</span>
                  </span>
                  <span className="text-[10px] font-mono text-slate-500 shrink-0">M</span>
                </button>
              )}

              {(contextMenu.row.bundle.poiKey || `${contextMenu.row.bundle.dateKey}_${contextMenu.row.bundle.folderName}`) && (
                <button
                  onClick={() => {
                    const key =
                      contextMenu.row.bundle.poiKey ||
                      `${contextMenu.row.bundle.dateKey}_${contextMenu.row.bundle.folderName}`
                    openEditTagModal(key)
                    setContextMenu(null)
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-amber-500/15 hover:text-amber-200 flex items-center justify-between gap-2 transition"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Pencil className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span className="truncate">{lang === 'zh' ? '编辑日期与地点标签...' : 'Edit Date & Place Tag...'}</span>
                  </span>
                  <span className="text-[10px] font-mono text-slate-500 shrink-0">{getShortcutLabel('browse-edit-tag')}</span>
                </button>
              )}

              <div className="my-1 border-t border-slate-800" />

              <button
                onClick={() => {
                  void toggleStar(contextMenu.row.bundle.id)
                  setContextMenu(null)
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-800 flex items-center justify-between gap-2 transition"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Star
                    className={`w-3.5 h-3.5 shrink-0 ${
                      contextMenu.row.bundle.starred ? 'fill-amber-400 text-amber-400' : 'text-slate-400'
                    }`}
                  />
                  <span className="truncate">
                    {contextMenu.row.bundle.starred
                      ? lang === 'zh'
                        ? '取消星标'
                        : 'Remove Pick / Star'
                      : lang === 'zh'
                        ? '标记精选'
                        : 'Mark as Pick / Star'}
                  </span>
                </span>
                <span className="text-[10px] font-mono text-slate-500 shrink-0">P</span>
              </button>

              {contextMenu.row.bundle.hasTrack && (
                <button
                  onClick={async () => {
                    const id = contextMenu.row.bundle.id
                    setContextMenu(null)
                    const saved = await window.droneMate.exportGpx(id)
                    if (saved) showToast(`Exported GPX: ${saved}`)
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-800 flex items-center gap-2 transition"
                >
                  <Download className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>{t(lang, 'common.exportGpx')}</span>
                </button>
              )}

              <button
                onClick={() => {
                  const target = contextMenu.row.rawPath || contextMenu.row.bundle.masterPath
                  void navigator.clipboard.writeText(target)
                  showToast(lang === 'zh' ? '已复制文件路径' : 'Copied file path')
                  setContextMenu(null)
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-800 flex items-center justify-between gap-2 transition"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Copy className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="truncate">{lang === 'zh' ? '复制文件路径' : 'Copy File Path'}</span>
                </span>
                <span className="text-[10px] font-mono text-slate-500 shrink-0">{getShortcutLabel('copy-path')}</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
