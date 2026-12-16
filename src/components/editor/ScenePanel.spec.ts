import { createPinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { renderInBrowser } from '~/__tests__/browser-render'
import { useFileSystemEvents } from '~/composables/useFileSystemEvents'
import { AbsPath } from '~/domain/path'
import { useEditorUIStateStore } from '~/stores/editor-ui-state'

import ScenePanel from './ScenePanel.vue'

import type { ScenePanelTreeNode } from '~/features/editor/scene-panel/scene-panel'

const mocks = vi.hoisted(() => ({
  diagnostics: Object.assign(vi.fn(), { $id: 'editor-diagnostics' as const }),
  file: Object.assign(vi.fn(), { $id: 'file' as const }),
  modal: Object.assign(vi.fn(), { $id: 'modal' as const }),
  tabs: Object.assign(vi.fn(), { $id: 'tabs' as const }),
  workspace: Object.assign(vi.fn(), { $id: 'workspace' as const }),
  dropTarget: { value: undefined as AbsPath | undefined },
}))

vi.mock(import('~/stores/editor-diagnostics'), () => ({ useEditorDiagnosticsStore: mocks.diagnostics }))
vi.mock(import('~/stores/file'), () => ({ useFileStore: mocks.file }))
vi.mock(import('~/stores/modal'), () => ({ useModalStore: mocks.modal }))
vi.mock(import('~/stores/tabs'), () => ({ useTabsStore: mocks.tabs }))
vi.mock(import('~/stores/workspace'), () => ({ useWorkspaceStore: mocks.workspace }))
vi.mock(import('@tauri-apps/plugin-log'), async original => ({ ...await original(), warn: vi.fn() }))
vi.mock(import('~/features/editor/external-file-import/useExternalFileDropImport'), () => ({
  useExternalFileDropImport: () => ({ targetDirectory: shallowRef(mocks.dropTarget.value) }),
}))

const game = AbsPath.from('/games/demo')
const root = AbsPath.from('/games/demo/game/scene')
const chapter = AbsPath.append(root, 'chapter-1')
const otherChapter = AbsPath.append(root, 'chapter-2')
const start = AbsPath.append(root, 'start.txt')
const branch = AbsPath.append(chapter, 'branch.txt')
const listings = new Map([
  [root, [entry(start), entry(chapter, true), entry(otherChapter, true)]],
  [chapter, [entry(branch)]],
])
const getFolderContents = vi.fn<(path: AbsPath) => Promise<ScenePanelTreeNode[]>>()
const openTab = vi.fn()
const tabs = reactive({ activeTab: undefined as { path: AbsPath } | undefined, openTab })

function entry(path: AbsPath, isDir = false): ScenePanelTreeNode {
  return { id: path, isDir, name: AbsPath.basename(path), path }
}

function sceneRow(path: AbsPath) {
  return page.getByRole('treeitem').filter({ has: page.getByText(AbsPath.basename(path), { exact: true }) })
}

async function focusChapter() {
  const row = sceneRow(chapter)
  await expect.element(row).toBeVisible()
  const element = await row.element() as HTMLElement
  element.focus()
}

describe('ScenePanel', () => {
  beforeEach(() => {
    mocks.dropTarget.value = undefined
    getFolderContents.mockReset().mockImplementation(async path => listings.get(path) ?? [])
    openTab.mockClear()
    tabs.activeTab = undefined
    mocks.file.mockReturnValue({ initialized: Promise.resolve(), getFolderContents, invalidateFolderContents: vi.fn() })
    mocks.diagnostics.mockReturnValue({ getHighestSeverity: (path: AbsPath) => path === start ? 'error' : undefined })
    mocks.tabs.mockReturnValue(tabs)
    mocks.workspace.mockReturnValue({ currentGame: { id: 'demo', path: game } })
  })

  it('首屏只读取根目录，键盘展开只读取当前文件夹', async () => {
    await renderInBrowser(ScenePanel)
    await expect.element(sceneRow(chapter)).toHaveAttribute('aria-expanded', 'false')
    expect(getFolderContents.mock.calls).toEqual([[root]])
    await focusChapter()
    await userEvent.keyboard('{ArrowRight}')

    await expect.element(sceneRow(branch)).toBeVisible()
    expect(getFolderContents.mock.calls).toEqual([[root], [chapter]])
  })

  it('初次挂载恢复已保存的展开状态', async () => {
    const pinia = createPinia()
    useEditorUIStateStore(pinia).setFileTreeExpanded('demo', 'scene', [chapter])
    await renderInBrowser(ScenePanel, { browser: { pinia } })

    await expect.element(sceneRow(branch)).toBeVisible()
    expect(getFolderContents.mock.calls).toEqual([[root], [chapter]])
  })

  it('新建等待同级文件加载后聚焦输入框并检查重名', async () => {
    const pending = Promise.withResolvers<ScenePanelTreeNode[]>()
    getFolderContents.mockImplementation(path => path === chapter ? pending.promise : Promise.resolve(listings.get(path) ?? []))
    await renderInBrowser(ScenePanel)
    await focusChapter()
    await userEvent.keyboard('{Space}')
    await expect.element(sceneRow(chapter)).toHaveAttribute('aria-expanded', 'false')
    await page.getByRole('button', { name: 'edit.fileTree.newFile', exact: true }).click()
    expect(page.getByRole('textbox').elements()).toEqual([])

    pending.resolve([entry(branch)])
    const input = page.getByRole('textbox')
    await expect.element(input).toHaveFocus()
    await input.fill('branch.txt')
    await expect.element(input).toHaveClass('text-destructive')
  })

  it('等待读取时切换标签，不再显示旧目录的新建输入框', async () => {
    const pending = Promise.withResolvers<ScenePanelTreeNode[]>()
    getFolderContents.mockImplementation(path => path === chapter ? pending.promise : Promise.resolve(listings.get(path) ?? []))
    await renderInBrowser(ScenePanel)
    await focusChapter()
    await userEvent.keyboard('{Space}')
    await page.getByRole('button', { name: 'edit.fileTree.newFile', exact: true }).click()
    await expect.poll(() => getFolderContents.mock.calls.at(-1)).toEqual([chapter])

    tabs.activeTab = { path: start }
    const currentRow = sceneRow(start)
    await expect.element(currentRow).toHaveAttribute('aria-selected', 'true')
    const currentElement = currentRow.element() as HTMLElement
    currentElement.focus()
    pending.resolve([entry(branch)])

    await expect.element(sceneRow(branch)).toBeVisible()
    await expect.element(page.getByRole('textbox')).not.toBeInTheDocument()
    await expect.element(currentRow).toHaveFocus()
  })

  it('全部折叠后仍在选中场景所在的深层目录新建', async () => {
    const nested = AbsPath.append(chapter, 'nested')
    const scene = AbsPath.append(nested, 'ending.txt')
    getFolderContents.mockImplementation(async (path) => {
      if (path === chapter) {
        return [entry(nested, true)]
      }
      return path === nested ? [entry(scene)] : listings.get(path) ?? []
    })
    await renderInBrowser(ScenePanel)
    tabs.activeTab = { path: scene }
    await expect.element(sceneRow(scene)).toHaveAttribute('aria-selected', 'true')

    await page.getByRole('button', { name: 'edit.flowchart.sceneDock.collapseAll' }).click()
    await expect.element(sceneRow(chapter)).toHaveAttribute('aria-expanded', 'false')
    await page.getByRole('button', { name: 'edit.fileTree.newFile', exact: true }).click()

    const input = page.getByRole('textbox')
    await expect.element(input).toHaveFocus()
    expect(input.element().closest('[role="treeitem"]')).toHaveAttribute('aria-level', '3')
    await expect.element(sceneRow(scene)).toHaveAttribute('aria-selected', 'true')
    expect(getFolderContents.mock.calls).toEqual([[root], [chapter], [nested]])
  })

  it('选中的目录删除后，新建不再读取或使用旧目录', async () => {
    await renderInBrowser(ScenePanel)
    await focusChapter()
    await userEvent.keyboard('{Space}')
    await expect.element(sceneRow(chapter)).toHaveAttribute('aria-selected', 'true')

    getFolderContents.mockResolvedValueOnce([entry(start), entry(otherChapter, true)])
    useFileSystemEvents().emit({ type: 'directory:removed', path: chapter })
    await expect.element(sceneRow(chapter)).not.toHaveAttribute('aria-selected', 'true')
    await page.getByRole('button', { name: 'edit.fileTree.newFile', exact: true }).click()

    const input = page.getByRole('textbox')
    await expect.element(input).toHaveFocus()
    expect(input.element().closest('[role="treeitem"]')).toHaveAttribute('aria-level', '1')
    expect(getFolderContents.mock.calls).not.toContainEqual([chapter])
  })

  it('选中的目录改名后，新建使用改名后的目录', async () => {
    await renderInBrowser(ScenePanel)
    await focusChapter()
    await userEvent.keyboard('{Space}')
    await expect.element(sceneRow(chapter)).toHaveAttribute('aria-selected', 'true')

    const renamed = AbsPath.append(root, 'renamed-chapter')
    getFolderContents.mockResolvedValueOnce([entry(start), entry(renamed, true), entry(otherChapter, true)])
    useFileSystemEvents().emit({ type: 'directory:renamed', oldPath: chapter, newPath: renamed })
    await expect.element(sceneRow(renamed)).toHaveAttribute('aria-selected', 'true')
    await page.getByRole('button', { name: 'edit.fileTree.newFile', exact: true }).click()

    const input = page.getByRole('textbox')
    await expect.element(input).toHaveFocus()
    expect(input.element().closest('[role="treeitem"]')).toHaveAttribute('aria-level', '2')
    expect(getFolderContents.mock.calls).toEqual([[root], [root], [renamed]])
  })

  it('刷新后选中的目录消失时，不沿用旧路径或直接改在根目录新建', async () => {
    await renderInBrowser(ScenePanel)
    await focusChapter()
    await userEvent.keyboard('{Space}')
    await expect.element(sceneRow(chapter)).toHaveAttribute('aria-selected', 'true')

    getFolderContents.mockResolvedValueOnce([entry(start), entry(otherChapter, true)])
    await page.getByTestId('scene-panel-refresh').click()
    await expect.element(sceneRow(chapter)).not.toBeInTheDocument()
    await page.getByRole('button', { name: 'edit.fileTree.newFile', exact: true }).click()

    expect(page.getByRole('textbox').elements()).toEqual([])
    expect(getFolderContents.mock.calls).toEqual([[root], [root]])
  })

  it('定位到折叠分支失败时可就地重试，成功后选中目标文件', async () => {
    getFolderContents.mockResolvedValueOnce(listings.get(root) ?? []).mockRejectedValueOnce(new Error('read denied'))
    await renderInBrowser(ScenePanel)
    await expect.element(sceneRow(chapter)).toHaveAttribute('aria-expanded', 'false')
    tabs.activeTab = { path: branch }

    await expect.element(page.getByText('edit.fileTree.directoryLoadFailed')).toBeVisible()
    await expect.element(sceneRow(otherChapter)).toHaveAttribute('aria-expanded', 'false')
    await page.getByRole('button', { name: 'edit.fileTree.retryDirectoryLoad' }).click()
    await expect.element(sceneRow(branch)).toHaveAttribute('aria-selected', 'true')
    expect(getFolderContents.mock.calls).toEqual([[root], [chapter], [chapter]])
  })

  it('键盘折叠读取失败的目录会取消定位，不会重新展开目录', async () => {
    getFolderContents.mockResolvedValueOnce(listings.get(root) ?? []).mockRejectedValueOnce(new Error('read denied'))
    await renderInBrowser(ScenePanel)
    await expect.element(sceneRow(chapter)).toHaveAttribute('aria-expanded', 'false')
    tabs.activeTab = { path: branch }
    const retry = page.getByRole('button', { name: 'edit.fileTree.retryDirectoryLoad' })
    await expect.element(retry).toBeVisible()

    await focusChapter()
    await userEvent.keyboard('{ArrowLeft}')
    await expect.element(sceneRow(chapter)).toHaveAttribute('aria-expanded', 'false')
    await expect.element(retry).not.toBeInTheDocument()

    await userEvent.keyboard('{ArrowRight}')
    await retry.click()
    await expect.element(sceneRow(branch)).toHaveAttribute('aria-selected', 'false')
  })

  it('入口徽标和诊断仅标在对应文件上，点击文件会打开标签页', async () => {
    await renderInBrowser(ScenePanel)
    const entryRow = sceneRow(start)
    await expect.element(entryRow.getByText('edit.fileTree.entryPointBadge')).toBeVisible()
    expect(entryRow.element().querySelector('[data-diagnostic-severity="error"]')).toHaveTextContent('start.txt')
    await entryRow.click()
    expect(openTab).toHaveBeenCalledWith('start.txt', start)

    await sceneRow(chapter).click()
    await expect.element(sceneRow(branch)).toBeVisible()
    expect(sceneRow(branch).element().querySelector('[data-diagnostic-severity]')).toBeNull()
    expect(sceneRow(chapter).element().querySelector('[data-diagnostic-severity]')).toBeNull()
  })

  it('外部文件拖放目标在真实文件树中高亮', async () => {
    mocks.dropTarget.value = chapter
    await renderInBrowser(ScenePanel)
    await expect.element(sceneRow(chapter)).toHaveClass('bg-accent')
    await expect.element(sceneRow(otherChapter)).not.toHaveClass('bg-accent')
  })

  it('手动刷新显示新的根目录条目，不展开折叠的目录', async () => {
    await renderInBrowser(ScenePanel)
    await expect.element(sceneRow(start)).toBeVisible()
    const newScene = AbsPath.append(root, 'added.txt')
    getFolderContents.mockResolvedValueOnce([...(listings.get(root) ?? []), entry(newScene)])
    await page.getByTestId('scene-panel-refresh').click()

    await expect.element(sceneRow(newScene)).toBeVisible()
    expect(getFolderContents.mock.calls).toEqual([[root], [root]])
  })

  it('切换到深层场景标签页只加载目标路径并滚动到选中项', async () => {
    const rows = Array.from({ length: 24 }, (_, index) => entry(AbsPath.append(chapter, `a-${index}.txt`)))
    getFolderContents.mockImplementation(async path => path === chapter ? [...rows, entry(branch)] : listings.get(path) ?? [])
    const { container } = await renderInBrowser(ScenePanel)
    await expect.element(sceneRow(start)).toBeVisible()
    const viewport = container.querySelector<HTMLElement>('[data-reka-scroll-area-viewport]')!
    viewport.style.height = '160px'
    expect(viewport.scrollTop).toBe(0)

    tabs.activeTab = { path: branch }
    await expect.element(sceneRow(branch)).toHaveAttribute('aria-selected', 'true')
    await expect.poll(() => viewport.scrollTop).toBeGreaterThan(0)
    expect(getFolderContents.mock.calls).toEqual([[root], [chapter]])
  })

  it('标签页切换后不展开旧目标尚未确认的祖先', async () => {
    const nested = AbsPath.append(chapter, 'nested')
    const oldTarget = AbsPath.append(nested, 'old.txt')
    const pending = Promise.withResolvers<ScenePanelTreeNode[]>()
    getFolderContents.mockImplementation(path => path === chapter ? pending.promise : Promise.resolve(listings.get(path) ?? []))
    await renderInBrowser(ScenePanel)
    await expect.element(sceneRow(start)).toBeVisible()

    tabs.activeTab = { path: oldTarget }
    await expect.poll(() => getFolderContents.mock.calls.at(-1)).toEqual([chapter])
    tabs.activeTab = { path: start }
    await expect.element(sceneRow(start)).toHaveAttribute('aria-selected', 'true')
    pending.resolve([entry(nested, true)])

    await expect.element(sceneRow(nested)).toHaveAttribute('aria-expanded', 'false')
    await expect.element(sceneRow(start)).toHaveAttribute('aria-selected', 'true')
    expect(getFolderContents.mock.calls).toEqual([[root], [chapter]])
  })
})
