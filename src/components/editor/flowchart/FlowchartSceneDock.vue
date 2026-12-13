<script setup lang="ts">
import { ChevronDown, ChevronUp, CopyMinus, Layers, RotateCw } from '@lucide/vue'

import { getSceneTreeChildren } from '~/features/editor/scene-panel/scene-panel'
import { useSceneTree } from '~/features/editor/scene-panel/useSceneTree'

const {
  directoryStatus,
  ensureDirectory,
  hasRootContents,
  items,
  refresh,
  rootFailed,
  rootLoading,
  scenePath,
  setExpanded,
} = useSceneTree()
const fileTreeRef = useTemplateRef('fileTreeRef')
let isCollapsed = $ref(false)

function expand() {
  isCollapsed = false
}

defineExpose({ expand })
</script>

<template>
  <section
    class="border rounded-lg bg-background/95 flex flex-col w-[300px] shadow-md transition-[height] duration-200 ease-out overflow-hidden backdrop-blur motion-reduce:transition-none"
    :class="isCollapsed ? 'h-9' : 'h-[clamp(240px,50%,480px)]'"
    data-flowchart-scene-dock
    data-testid="flowchart-scene-dock"
    data-tour="flowchart-scenes"
  >
    <header class="px-2 flex shrink-0 gap-1 h-9 items-center">
      <Layers class="text-muted-foreground shrink-0 size-4" aria-hidden="true" />
      <h2 class="text-xs font-medium truncate">
        {{ $t('edit.flowchart.sceneDock.title') }}
      </h2>
      <div v-if="!isCollapsed" class="ml-auto flex gap-0.5 items-center">
        <Button
          variant="ghost"
          size="icon-xs"
          class="text-muted-foreground rounded"
          :disabled="!scenePath || rootLoading"
          :aria-label="$t('edit.flowchart.sceneDock.refresh')"
          @click="refresh"
        >
          <RotateCw />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          class="text-muted-foreground rounded"
          :aria-label="$t('edit.flowchart.sceneDock.collapseAll')"
          @click="fileTreeRef?.collapseAll()"
        >
          <CopyMinus />
        </Button>
      </div>
      <Button
        variant="ghost"
        size="icon-xs"
        class="text-muted-foreground rounded"
        :class="isCollapsed ? 'ml-auto' : 'ml-1'"
        :aria-expanded="!isCollapsed"
        :aria-label="isCollapsed ? $t('edit.flowchart.sceneDock.expand') : $t('edit.flowchart.sceneDock.collapse')"
        data-testid="flowchart-scene-dock-toggle"
        @click="isCollapsed = !isCollapsed"
      >
        <ChevronDown v-if="isCollapsed" />
        <ChevronUp v-else />
      </Button>
    </header>

    <div class="flex-1 min-h-0" :inert="isCollapsed">
      <p
        v-if="(!scenePath || hasRootContents) && !rootFailed && items.length === 0"
        class="text-xs text-muted-foreground px-2 py-3"
      >
        {{ $t('edit.flowchart.sceneDock.empty') }}
      </p>
      <FileTree
        v-else
        :key="scenePath"
        ref="fileTreeRef"
        :items="items"
        :is-loading="rootLoading && !hasRootContents"
        :root-load-failed="rootFailed"
        :get-key="(item) => item.path"
        :get-children="getSceneTreeChildren"
        :directory-status="directoryStatus"
        :ensure-directory="ensureDirectory"
        :enable-context-menu="false"
        :enable-tooltip="false"
        :root-path="scenePath"
        enable-drag-source
        @expanded-change="setExpanded"
      />
    </div>
  </section>
</template>
