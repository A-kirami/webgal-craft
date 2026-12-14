import { useFileSystemEvents } from '~/composables/useFileSystemEvents'
import { AbsPath } from '~/domain/path'
import { gameSceneDir } from '~/services/platform/app-paths'
import { useFileStore } from '~/stores/file'
import { useWorkspaceStore } from '~/stores/workspace'

import type { ScenePanelTreeNode } from './scene-panel'
import type { FileSystemEvent } from '~/composables/useFileSystemEvents'

type DirectoryState =
  | { status: 'ready', entries: ScenePanelTreeNode[] }
  | { status: 'stale' | 'invalidating' | 'error', entries?: ScenePanelTreeNode[] }
  | { status: 'loading', entries?: ScenePanelTreeNode[], request: Promise<boolean> }

type LoadingDirectory = Extract<DirectoryState, { status: 'loading' }>

type SceneLocation =
  | { directory: AbsPath, ancestors: AbsPath[] }
  | { node: ScenePanelTreeNode, ancestors: AbsPath[] }

const DIRECTORY_TIMEOUT_MS = 1_5000
const fsEvents = [
  'file:created', 'file:removed', 'file:renamed',
  'directory:created', 'directory:removed', 'directory:renamed', 'directory:modified',
] as const

function isWithin(path: AbsPath, root: AbsPath): boolean {
  return AbsPath.equals(path, root) || path.startsWith(`${root}/`)
}

export function useSceneTree() {
  const fileStore = useFileStore()
  const workspaceStore = useWorkspaceStore()
  const fileSystemEvents = useFileSystemEvents()
  const scenePath = computed(() => {
    const gamePath = workspaceStore.currentGame?.path
    return gamePath ? gameSceneDir(AbsPath.from(gamePath)) : undefined
  })

  const directories = shallowReactive(new Map<AbsPath, DirectoryState>())
  let readTail = Promise.resolve<boolean>(true)
  const expanded = shallowRef(new Set<AbsPath>())
  const root = computed(() => scenePath.value ? directories.get(scenePath.value) : undefined)
  const rootLoading = computed(() => !!scenePath.value && (!root.value || root.value.status === 'loading'))
  const rootFailed = computed(() => root.value?.status === 'error')

  function reset() {
    directories.clear()
    readTail = Promise.resolve(true)
    expanded.value = new Set()
  }

  watch(scenePath, reset, { flush: 'sync' })
  onScopeDispose(reset)

  function forgetSubtree(path: AbsPath) {
    const state = directories.get(path)
    if (!state) {
      return
    }
    directories.delete(path)
    fileStore.invalidateFolderContents(path)
    for (const entry of state.entries ?? []) {
      if (entry.isDir) {
        forgetSubtree(entry.path)
      }
    }
  }

  function ensureDirectory(rawPath: string): Promise<boolean> {
    const path = AbsPath.from(rawPath)
    const sceneRoot = scenePath.value
    if (!sceneRoot || !isWithin(path, sceneRoot)) {
      return Promise.resolve(false)
    }
    const previous = directories.get(path)
    if (previous?.status === 'loading') {
      return previous.request
    }
    if (previous?.status === 'ready') {
      return Promise.resolve(true)
    }
    if (previous?.status === 'error') {
      fileStore.invalidateFolderContents(path)
    }

    // The state object is the directory's revision. Reset, invalidation and removal all replace it.
    const loading: LoadingDirectory = { status: 'loading', entries: previous?.entries, request: readTail.then(readDirectory) }
    readTail = loading.request
    directories.set(path, loading)
    return loading.request

    async function readDirectory(): Promise<boolean> {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        if (directories.get(path) !== loading) {
          return false
        }
        const timeout = Promise.withResolvers<never>()
        timer = setTimeout(() => timeout.reject(new Error('Scene directory read timed out')), DIRECTORY_TIMEOUT_MS)
        const read = fileStore.initialized.then(() => {
          if (directories.get(path) === loading) {
            return fileStore.getFolderContents(path)
          }
        })
        const contents = await Promise.race([read, timeout.promise])
        if (!contents || directories.get(path) !== loading) {
          return false
        }
        const entries = contents.map(({ id, isDir, name, path }) => ({ id, isDir, name, path }))
        if (loading.entries) {
          const retainedDirectories = new Set(entries.filter(entry => entry.isDir).map(entry => entry.path))
          for (const entry of loading.entries) {
            if (entry.isDir && !retainedDirectories.has(entry.path)) {
              forgetSubtree(entry.path)
            }
          }
        }
        directories.set(path, { status: 'ready', entries })
        return true
      } catch (error) {
        if (directories.get(path) === loading) {
          directories.set(path, { status: 'error', entries: loading.entries })
          void logger.warn(`[SceneTree] 读取目录 ${path} 失败: ${error}`)
        }
        return false
      } finally {
        clearTimeout(timer)
      }
    }
  }

  function setExpanded(paths: readonly string[]) {
    expanded.value = new Set(paths.map(path => AbsPath.from(path)))
  }

  function nextVisibleRead(path: AbsPath, open: ReadonlySet<AbsPath>): AbsPath | undefined {
    const state = directories.get(path)
    if (state?.status === 'invalidating') {
      return
    }
    if (!state || state.status === 'stale' || state.status === 'loading') {
      return path
    }
    if (state.status === 'ready') {
      for (const entry of state.entries) {
        if (entry.isDir && open.has(entry.path)) {
          const next = nextVisibleRead(entry.path, open)
          if (next) {
            return next
          }
        }
      }
    }
  }

  // Restore one visible branch at a time, only after its parent confirms the directory exists.
  watch(() => scenePath.value && nextVisibleRead(scenePath.value, expanded.value), (path) => {
    if (path) {
      void ensureDirectory(path)
    }
  }, { immediate: true })

  function project(entries: ScenePanelTreeNode[], open: ReadonlySet<AbsPath>): ScenePanelTreeNode[] {
    return entries.map((entry) => {
      if (entry.isDir && open.has(entry.path)) {
        const children = directories.get(entry.path)?.entries
        if (children?.length) {
          return { ...entry, children: project(children, open) }
        }
      }
      return entry
    })
  }

  const items = computed(() => {
    const entries = root.value?.entries
    return entries && expanded.value.size > 0 ? project(entries, expanded.value) : entries ?? []
  })
  const hasRootContents = computed(() => root.value?.entries !== undefined)

  function directoryStatus(item: ScenePanelTreeNode): 'loading' | 'error' | undefined {
    const status = directories.get(item.path)?.status
    return status === 'loading' || status === 'error' ? status : undefined
  }

  function locateSceneFile(path: AbsPath): SceneLocation | undefined {
    const sceneRoot = scenePath.value
    if (!sceneRoot || AbsPath.equals(path, sceneRoot) || !isWithin(path, sceneRoot)) {
      return
    }
    const ancestors: AbsPath[] = []
    for (let parent = AbsPath.parent(path); !AbsPath.equals(parent, sceneRoot); parent = AbsPath.parent(parent)) {
      ancestors.push(parent)
    }
    ancestors.reverse()

    let directory = sceneRoot
    for (let index = 0; index <= ancestors.length; index++) {
      const state = directories.get(directory)
      if (state?.status === 'invalidating' || state?.status === 'error') {
        return
      }
      if (state?.status !== 'ready') {
        return { directory, ancestors: ancestors.slice(0, index) }
      }
      const target = ancestors[index] ?? path
      const node = state.entries.find(entry => AbsPath.equals(entry.path, target))
      if (target === path) {
        return node && !node.isDir ? { node, ancestors } : undefined
      }
      if (!node?.isDir) {
        return
      }
      directory = node.path
    }
  }

  function refresh() {
    for (const [path, state] of directories) {
      fileStore.invalidateFolderContents(path)
      directories.set(path, { status: 'stale', entries: state.entries })
    }
  }

  const flushEvents = useDebounceFn(() => {
    for (const [path, state] of directories) {
      if (state.status === 'invalidating') {
        directories.set(path, { status: 'stale', entries: state.entries })
      }
    }
  }, 100, { maxWait: 300 })

  function scheduleRefresh(path: AbsPath) {
    fileStore.invalidateFolderContents(path)
    const state = directories.get(path)
    if (state || path === scenePath.value) {
      directories.set(path, { status: 'invalidating', entries: state?.entries })
      void flushEvents()
    }
  }

  function handleFileSystemEvent(event: FileSystemEvent) {
    const sceneRoot = scenePath.value
    if (!sceneRoot) {
      return
    }
    if (event.type === 'directory:modified') {
      if (isWithin(event.path, sceneRoot)) {
        scheduleRefresh(event.path)
      } else if (isWithin(sceneRoot, event.path)) {
        for (const path of directories.keys()) {
          scheduleRefresh(path)
        }
      }
      return
    }

    const paths = 'oldPath' in event ? [event.oldPath, event.newPath] : [event.path]
    const isDirectoryEvent = event.type.startsWith('directory:')
    for (const path of paths) {
      if (isDirectoryEvent && isWithin(sceneRoot, path)) {
        forgetSubtree(sceneRoot)
        scheduleRefresh(sceneRoot)
      } else if (isWithin(path, sceneRoot)) {
        if (isDirectoryEvent) {
          forgetSubtree(path)
        }
        scheduleRefresh(AbsPath.parent(path))
      }
    }
  }

  const stopListeners = fsEvents.map(event => fileSystemEvents.on(event, handleFileSystemEvent))
  onScopeDispose(() => {
    for (const stop of stopListeners) {
      stop()
    }
  })

  return {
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
  }
}
