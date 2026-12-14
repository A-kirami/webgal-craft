<script setup lang="ts">
import { CopyMinus, FilePlus, FolderPlus, Layers, RotateCw } from '@lucide/vue'

import { useFileSystemEvents } from '~/composables/useFileSystemEvents'
import { AbsPath } from '~/domain/path'
import { isSceneEntryPath } from '~/domain/scene/entry-point'
import { useExternalFileDropImport } from '~/features/editor/external-file-import/useExternalFileDropImport'
import { findFileTreeItemByPath } from '~/features/editor/file-tree/file-tree'
import { getSceneTreeChildren } from '~/features/editor/scene-panel/scene-panel'
import { useSceneTree } from '~/features/editor/scene-panel/useSceneTree'
import { useEditorDiagnosticsStore } from '~/stores/editor-diagnostics'
import { useTabsStore } from '~/stores/tabs'

import type { FlattenedItem } from 'reka-ui'
import type { DiagnosticSeverity } from '~/features/editor/diagnostics/types'
import type { ScenePanelTreeNode } from '~/features/editor/scene-panel/scene-panel'

const diagnosticsStore = useEditorDiagnosticsStore()
const tabsStore = useTabsStore()
const externalDropZoneRef = useTemplateRef<HTMLElement>('externalDropZoneRef')
const fileTreeRef = $(useTemplateRef('fileTreeRef'))
const {
  directoryStatus,
  ensureDirectory,
  hasRootContents,
  items,
  locateSceneFile,
  refresh,
  rootFailed,
  rootLoading,
  scenePath,
  setExpanded,
} = useSceneTree()

const externalFileImport = useExternalFileDropImport({
  dropZone: externalDropZoneRef,
  rootDirectory: () => scenePath.value,
})

let selectedItem = $ref<ScenePanelTreeNode>()
let pendingRevealPath = $ref<AbsPath>()
const activeTabPath = computed(() => tabsStore.activeTab?.path)

watch([scenePath, activeTabPath], ([root, path]) => {
  selectedItem = undefined
  pendingRevealPath = root && path ? AbsPath.from(path) : undefined
}, { immediate: true, flush: 'sync' })

const fileSystemEvents = useFileSystemEvents()
const stopDirectoryRemoved = fileSystemEvents.on('directory:removed', ({ path }) => {
  if (selectedItem && (selectedItem.path === path || selectedItem.path.startsWith(`${path}/`))) {
    selectedItem = undefined
  }
})
const stopDirectoryRenamed = fileSystemEvents.on('directory:renamed', ({ oldPath, newPath }) => {
  if (!selectedItem || (selectedItem.path !== oldPath && !selectedItem.path.startsWith(`${oldPath}/`))) {
    return
  }
  const path = AbsPath.join(newPath, AbsPath.relativize(selectedItem.path, oldPath))
  selectedItem = scenePath.value && path.startsWith(`${scenePath.value}/`)
    ? { ...selectedItem, path, name: AbsPath.basename(path) }
    : undefined
})
onScopeDispose(() => {
  stopDirectoryRemoved()
  stopDirectoryRenamed()
})

function scrollToSelectedItem() {
  const viewport = fileTreeRef?.getViewportElement()
  const selectedElement = viewport?.querySelector<HTMLElement>('[data-selected]')
  if (!viewport || !selectedElement) {
    return
  }
  const viewportRect = viewport.getBoundingClientRect()
  const selectedRect = selectedElement.getBoundingClientRect()
  if (selectedRect.top < viewportRect.top || selectedRect.bottom > viewportRect.bottom) {
    selectedElement.scrollIntoView({ block: 'center', behavior: 'auto' })
  }
}

watchEffect(() => {
  const target = pendingRevealPath
  const root = scenePath.value
  if (!target || !fileTreeRef) {
    return
  }
  const location = locateSceneFile(target)
  if (!location) {
    return
  }
  fileTreeRef.expandDirectories(location.ancestors)
  if ('directory' in location) {
    void ensureDirectory(location.directory)
    return
  }

  pendingRevealPath = undefined
  selectedItem = location.node
  nextTick(() => {
    if (scenePath.value === root && selectedItem?.path === target) {
      scrollToSelectedItem()
    }
  })
})

function handleClick(item: FlattenedItem<ScenePanelTreeNode>) {
  pendingRevealPath = undefined
  if (!item.value.isDir) {
    const { name, path } = item.value
    tabsStore.openTab(name, path)
  }
}

function getSceneItemDiagnosticSeverity(item: ScenePanelTreeNode): DiagnosticSeverity | undefined {
  if (!item.isDir) {
    return diagnosticsStore.getHighestSeverity(item.path)
  }
}

function isProtectedSceneEntry(path: string): boolean {
  return !!scenePath.value && isSceneEntryPath(AbsPath.from(path), scenePath.value)
}

function handleDoubleClick(item: FlattenedItem<ScenePanelTreeNode>) {
  if (item.value.isDir) {
    return
  }
  const index = tabsStore.findTabIndex(item.value.path)
  if (tabsStore.tabs[index].isPreview) {
    tabsStore.fixPreviewTab(index)
  }
}

function handleAuxClick(item: FlattenedItem<ScenePanelTreeNode>) {
  if (!item.value.isDir) {
    const { name, path } = item.value
    tabsStore.openTab(name, path, { forceNormal: true })
  }
}

function handleCreate(type: 'file' | 'folder') {
  let targetPath = scenePath.value
  if (selectedItem) {
    const currentItem = findFileTreeItemByPath(items.value, selectedItem.path, {
      getChildren: getSceneTreeChildren,
      getPath: item => item.path,
    })
    if (!currentItem) {
      selectedItem = undefined
      return
    }
    targetPath = currentItem.isDir ? currentItem.path : AbsPath.parent(currentItem.path)
  }
  if (targetPath) {
    void fileTreeRef?.startCreating(targetPath, type)
  }
}

function handleCollapseAll() {
  pendingRevealPath = undefined
  fileTreeRef?.collapseAll()
}
</script>

<template>
  <div ref="externalDropZoneRef" class="group/scene rounded flex flex-col h-full divide-y">
    <div class="px-2 py-1 flex items-center justify-between">
      <h3 class="text-sm font-medium flex text-nowrap items-center">
        <Layers class="mr-2 shrink-0 h-4 w-4" />
        {{ $t('edit.scenePanel.scene') }}
      </h3>
      <div class="opacity-0 flex gap-1 transition-opacity group-hover/scene:opacity-100">
        <Button variant="ghost" size="icon-xs" class="text-muted-foreground rounded" :disabled="!hasRootContents" :aria-label="$t('edit.fileTree.newFile')" @click="handleCreate('file')">
          <FilePlus />
        </Button>
        <Button variant="ghost" size="icon-xs" class="text-muted-foreground rounded" :disabled="!hasRootContents" :aria-label="$t('edit.fileTree.newFolder')" @click="handleCreate('folder')">
          <FolderPlus />
        </Button>
        <Button variant="ghost" size="icon-xs" class="text-muted-foreground rounded" :disabled="!scenePath || rootLoading" data-testid="scene-panel-refresh" @click="refresh">
          <RotateCw />
        </Button>
        <Button variant="ghost" size="icon-xs" class="text-muted-foreground rounded" @click="handleCollapseAll">
          <CopyMinus />
        </Button>
      </div>
    </div>
    <FileTree
      v-if="scenePath"
      :key="scenePath"
      ref="fileTreeRef"
      ::selected-item="selectedItem"
      :items="items"
      :item-severity="getSceneItemDiagnosticSeverity"
      :item-badge-text="(item) => isProtectedSceneEntry(item.path) ? $t('edit.fileTree.entryPointBadge') : undefined"
      :get-key="(item) => item.path"
      :get-children="getSceneTreeChildren"
      :directory-status="directoryStatus"
      :ensure-directory="ensureDirectory"
      :root-load-failed="rootFailed"
      open-created-file-in-tab
      :enable-tooltip="false"
      :tooltip-content="(item) => item.value.path"
      :is-loading="rootLoading && !hasRootContents"
      tree-name="scene"
      enable-drag-transfer
      :external-drop-target-path="externalFileImport.targetDirectory.value"
      :root-path="scenePath"
      :is-path-operation-disabled="isProtectedSceneEntry"
      :default-file-name-parts="{ stem: '', extension: '.txt' }"
      @expanded-change="setExpanded"
      @click="handleClick"
      @dblclick="handleDoubleClick"
      @auxclick="handleAuxClick"
    />
  </div>
</template>
