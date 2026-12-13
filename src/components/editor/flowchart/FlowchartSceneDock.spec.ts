import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'

import { renderInBrowser } from '~/__tests__/browser-render'
import { AbsPath } from '~/domain/path'

import FlowchartSceneDock from './FlowchartSceneDock.vue'

import type { ScenePanelTreeNode } from '~/features/editor/scene-panel/scene-panel'

const { useFileStoreMock, useWorkspaceStoreMock } = vi.hoisted(() => ({
  useFileStoreMock: Object.assign(vi.fn(), { $id: 'file' as const }),
  useWorkspaceStoreMock: Object.assign(vi.fn(), { $id: 'workspace' as const }),
}))

vi.mock(import('~/stores/file'), () => ({ useFileStore: useFileStoreMock }))
vi.mock(import('~/stores/workspace'), () => ({ useWorkspaceStore: useWorkspaceStoreMock }))
vi.mock(import('~/stores/modal'), () => ({
  useModalStore: Object.assign(vi.fn(), { $id: 'modal' as const }),
}))

const workspace = reactive<{ currentGame?: { path: AbsPath } }>({})
const game = AbsPath.from('/games/demo')
const root = AbsPath.from('/games/demo/game/scene')
const getFolderContents = vi.fn<(path: AbsPath) => Promise<ScenePanelTreeNode[]>>()

describe('FlowchartSceneDock', () => {
  beforeEach(() => {
    workspace.currentGame = { path: game }
    getFolderContents.mockReset().mockResolvedValue([])
    useFileStoreMock.mockReturnValue({ initialized: Promise.resolve(), getFolderContents, invalidateFolderContents: vi.fn() })
    useWorkspaceStoreMock.mockReturnValue(workspace)
  })

  it('折叠与展开保留切换按钮的焦点', async () => {
    await renderInBrowser(FlowchartSceneDock)
    const toggle = page.getByTestId('flowchart-scene-dock-toggle')
    await toggle.click()
    await expect.element(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect.element(toggle).toHaveFocus()

    await toggle.click()
    await expect.element(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect.element(toggle).toHaveFocus()
  })

  it('展开浮层中的目录才读取子项', async () => {
    const chapter = AbsPath.append(root, 'chapter')
    getFolderContents
      .mockResolvedValueOnce([{ id: 'chapter', isDir: true, name: 'chapter', path: chapter }])
      .mockResolvedValueOnce([{ id: 'finish', isDir: false, name: 'finish.txt', path: AbsPath.append(chapter, 'finish.txt') }])
    await renderInBrowser(FlowchartSceneDock)
    await expect.element(page.getByRole('treeitem', { name: 'chapter', exact: true })).toHaveAttribute('aria-expanded', 'false')
    expect(getFolderContents.mock.calls).toEqual([[root]])

    await page.getByText('chapter', { exact: true }).click()
    await expect.element(page.getByText('finish.txt', { exact: true })).toBeVisible()
    expect(getFolderContents.mock.calls).toEqual([[root], [chapter]])
  })

  it('游戏关闭后清除浮层中的场景', async () => {
    getFolderContents.mockResolvedValueOnce([{ id: 'scene', isDir: false, name: 'start.txt', path: AbsPath.append(root, 'start.txt') }])
    await renderInBrowser(FlowchartSceneDock)
    await expect.element(page.getByText('start.txt', { exact: true })).toBeVisible()

    workspace.currentGame = undefined
    await expect.element(page.getByText('edit.flowchart.sceneDock.empty', { exact: true })).toBeVisible()
    expect(page.getByRole('treeitem').elements()).toEqual([])
  })
})
