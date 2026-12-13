import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useFileSystemEvents } from '~/composables/useFileSystemEvents'
import { AbsPath } from '~/domain/path'

import { useSceneTree } from '../useSceneTree'

import type { ScenePanelTreeNode } from '../scene-panel'
import type { EffectScope } from 'vue'

const { getFolderContents, invalidateFolderContents, useFileStore, useWorkspaceStore } = vi.hoisted(() => ({
  getFolderContents: vi.fn<(path: AbsPath) => Promise<ScenePanelTreeNode[]>>(),
  invalidateFolderContents: vi.fn(),
  useFileStore: Object.assign(vi.fn(), { $id: 'file' as const }),
  useWorkspaceStore: Object.assign(vi.fn(), { $id: 'workspace' as const }),
}))

vi.mock(import('~/stores/file'), () => ({ useFileStore }))
vi.mock(import('~/stores/workspace'), () => ({ useWorkspaceStore }))
vi.mock(import('@tauri-apps/plugin-log'), async original => ({ ...await original(), warn: vi.fn() }))

const root = AbsPath.from('/games/demo/game/scene')
const chapter = AbsPath.append(root, 'chapter')
const nextChapter = AbsPath.append(root, 'next')
const nested = AbsPath.append(chapter, 'nested')
const hidden = AbsPath.append(root, 'hidden')
const workspace = reactive<{ currentGame?: { path: AbsPath } }>({})
const { emit } = useFileSystemEvents()
let scope: EffectScope

function entry(path: AbsPath, isDir = false): ScenePanelTreeNode {
  return { id: path, isDir, name: AbsPath.basename(path), path }
}

function mockListings(listings: ReadonlyMap<AbsPath, ScenePanelTreeNode[]>) {
  getFolderContents.mockImplementation(async path => listings.get(path) ?? [])
}

function startTree() {
  const tree = scope.run(useSceneTree)
  if (!tree) {
    throw new Error('Expected an active test scope')
  }
  return tree
}

function readPaths() {
  return getFolderContents.mock.calls.map(([path]) => path)
}

async function flushEvents() {
  await nextTick()
  await vi.advanceTimersByTimeAsync(100)
  await nextTick()
}

beforeEach(() => {
  vi.useFakeTimers()
  scope = effectScope()
  workspace.currentGame = { path: AbsPath.from('/games/demo') }
  getFolderContents.mockReset()
  invalidateFolderContents.mockClear()
  useFileStore.mockReturnValue({ initialized: Promise.resolve(), getFolderContents, invalidateFolderContents })
  useWorkspaceStore.mockReturnValue(workspace)
})

afterEach(() => {
  scope.stop()
  vi.useRealTimers()
})

describe('useSceneTree', () => {
  it('恢复展开时逐层加载，不读取折叠祖先下的展开记录或无关目录', async () => {
    const hiddenChild = AbsPath.append(hidden, 'child')
    const scene = entry(AbsPath.append(nested, 'ending.txt'))
    mockListings(new Map([
      [root, [entry(chapter, true), entry(hidden, true)]],
      [chapter, [entry(nested, true)]],
      [nested, [scene]],
    ]))
    const tree = startTree()
    tree.setExpanded([nested, hiddenChild, chapter])
    await flushEvents()

    expect(readPaths()).toEqual([root, chapter, nested])
    expect(tree.items.value).toEqual([
      { ...entry(chapter, true), children: [{ ...entry(nested, true), children: [scene] }] },
      entry(hidden, true),
    ])
    tree.setExpanded([])
    await flushEvents()
    tree.setExpanded([chapter, nested])
    await flushEvents()
    expect(readPaths()).toEqual([root, chapter, nested])
  })

  it('折叠期间只失效目录，重新展开才读取新内容，空目录不会重复读取', async () => {
    const newScene = entry(AbsPath.append(chapter, 'new.txt'))
    const listings = new Map([[root, [entry(chapter, true), entry(hidden, true)]], [chapter, []]])
    mockListings(listings)
    const tree = startTree()
    tree.setExpanded([chapter])
    await flushEvents()
    tree.setExpanded([])
    await flushEvents()
    tree.setExpanded([chapter])
    await flushEvents()
    expect(readPaths()).toEqual([root, chapter])

    tree.setExpanded([])
    listings.set(chapter, [newScene])
    emit({ type: 'file:created', path: newScene.path })
    emit({ type: 'file:created', path: AbsPath.from('/games/demo/game/background/noise.png') })
    await flushEvents()
    expect(readPaths()).toEqual([root, chapter])
    expect(invalidateFolderContents.mock.calls).toEqual([[chapter]])

    tree.setExpanded([chapter])
    await flushEvents()
    expect(readPaths()).toEqual([root, chapter, chapter])
    expect(tree.items.value[0]?.children).toEqual([newScene])
    tree.refresh()
    await flushEvents()
    expect(readPaths()).toEqual([root, chapter, chapter, root, chapter])
  })

  it('跨目录移动会刷新两侧，删除的子树不会以旧内容重新出现', async () => {
    const there = AbsPath.append(nextChapter, 'nested')
    const before = entry(AbsPath.append(nested, 'before.txt'))
    const after = entry(AbsPath.append(there, 'after.txt'))
    const listings = new Map([
      [root, [entry(chapter, true), entry(nextChapter, true)]],
      [chapter, [entry(nested, true)]],
      [nextChapter, []],
      [nested, [before]],
    ])
    mockListings(listings)
    const tree = startTree()
    tree.setExpanded([chapter, nextChapter, nested])
    await flushEvents()
    getFolderContents.mockClear()

    listings.set(chapter, [])
    listings.set(nextChapter, [entry(there, true)])
    listings.set(there, [after])
    emit({ type: 'directory:renamed', oldPath: nested, newPath: there })
    await flushEvents()
    expect(readPaths()).toEqual([chapter, nextChapter])
    expect(tree.items.value).toEqual([entry(chapter, true), { ...entry(nextChapter, true), children: [entry(there, true)] }])

    tree.setExpanded([nextChapter, there])
    await flushEvents()
    expect(tree.items.value[1]?.children?.[0]?.children).toEqual([after])
  })

  it('文件事件作废正在读取的旧快照并合并同目录刷新', async () => {
    const oldList = Promise.withResolvers<ScenePanelTreeNode[]>()
    const before = entry(AbsPath.append(chapter, 'before.txt'))
    const after = entry(AbsPath.append(chapter, 'after.txt'))
    getFolderContents.mockResolvedValueOnce([entry(chapter, true)]).mockReturnValueOnce(oldList.promise).mockResolvedValueOnce([after])
    const tree = startTree()
    tree.setExpanded([chapter])
    await flushEvents()
    expect(readPaths()).toEqual([root, chapter])

    emit({ type: 'file:removed', path: before.path })
    emit({ type: 'file:created', path: after.path })
    oldList.resolve([before])
    await flushEvents()
    expect(readPaths()).toEqual([root, chapter, chapter])
    expect(tree.items.value[0]?.children).toEqual([after])
  })

  it('超时后允许重试，迟到的第一次读取不会覆盖重试结果', async () => {
    const first = Promise.withResolvers<ScenePanelTreeNode[]>()
    const folder = entry(chapter, true)
    const current = entry(AbsPath.append(chapter, 'current.txt'))
    getFolderContents.mockResolvedValueOnce([folder]).mockReturnValueOnce(first.promise).mockResolvedValueOnce([current])
    const tree = startTree()
    tree.setExpanded([chapter])
    await flushEvents()
    await vi.advanceTimersByTimeAsync(1_5000)
    expect(tree.directoryStatus(folder)).toBe('error')

    await expect(tree.ensureDirectory(chapter)).resolves.toBe(true)
    first.resolve([entry(AbsPath.append(chapter, 'stale.txt'))])
    await flushEvents()
    expect(tree.items.value[0]?.children).toEqual([current])
    expect(readPaths()).toEqual([root, chapter, chapter])
  })

  it('上级目录通知可恢复不可用的场景根，关闭游戏后不再读取', async () => {
    const started = entry(AbsPath.append(root, 'start.txt'))
    getFolderContents.mockRejectedValueOnce(new Error('VFS unavailable')).mockResolvedValueOnce([started])
    const tree = startTree()
    await flushEvents()
    expect(tree.rootFailed.value).toBe(true)

    emit({ type: 'directory:modified', path: AbsPath.parent(root) })
    await flushEvents()
    expect(tree.items.value).toEqual([started])

    workspace.currentGame = undefined
    await flushEvents()
    expect(tree.items.value).toEqual([])
    expect(readPaths()).toEqual([root, root])
  })

  it('离开游戏时尚未完成初始化，不会开始读取旧根目录', async () => {
    const initialization = Promise.withResolvers<void>()
    useFileStore.mockReturnValue({ initialized: initialization.promise, getFolderContents, invalidateFolderContents })
    const tree = startTree()
    await flushEvents()
    workspace.currentGame = undefined
    initialization.resolve()
    await flushEvents()

    expect(readPaths()).toEqual([])
    expect(tree.items.value).toEqual([])
  })

  it('切换游戏不等待旧分支，迟到结果不能污染新树', async () => {
    const oldList = Promise.withResolvers<ScenePanelTreeNode[]>()
    const secondGame = AbsPath.from('/games/new')
    const secondRoot = AbsPath.from('/games/new/game/scene')
    const secondScene = entry(AbsPath.append(secondRoot, 'start.txt'))
    getFolderContents.mockResolvedValueOnce([entry(chapter, true)]).mockReturnValueOnce(oldList.promise).mockResolvedValueOnce([secondScene])
    const tree = startTree()
    tree.setExpanded([chapter])
    await flushEvents()
    workspace.currentGame = { path: secondGame }
    await flushEvents()
    expect(tree.items.value).toEqual([secondScene])
    oldList.resolve([entry(AbsPath.append(chapter, 'old.txt'))])
    await flushEvents()
    expect(tree.items.value).toEqual([secondScene])
  })
})
