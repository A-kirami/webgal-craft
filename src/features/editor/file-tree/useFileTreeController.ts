import { useFileSystemEvents } from '~/composables/useFileSystemEvents'
import { usePathOperationFeedback } from '~/composables/usePathOperationFeedback'
import { AbsPath } from '~/domain/path'
import {
  canDropFileTreeTransferPayloadToDirectory,
  findFileTreeItemByPath,
  getFileTreeNameSelectionEnd,
  getFileTreeParentPath,
  getFileTreeTransferPayloadItems,
  hasFileTreeDuplicateName,
  insertCreatingFileTreeItem,
  resolveDroppableFileTreeTransferItems,
  resolveFileTreeCreateBlurAction,
  resolveFileTreeCreateStart,
  resolveFileTreeRenameBlurAction,
  rewriteExpandedKeysForDirectoryRename,
} from '~/features/editor/file-tree/file-tree'
import { gameFs } from '~/services/game-fs'
import { pathOperation } from '~/services/path-operation'
import { createPathOperationRewriteConfirm } from '~/services/path-operation-confirm'
import { useEditorUIStateStore } from '~/stores/editor-ui-state'
import { useTabsStore } from '~/stores/tabs'
import { useWorkspaceStore } from '~/stores/workspace'
import { handleError } from '~/utils/error-handler'
import { createItemComparator } from '~/utils/sort'

import type { FlattenedItem } from 'reka-ui'
import type { FileTreeDefaultFileNameParts } from '~/features/editor/file-tree/file-tree'
import type { DragTransferOperation, FileSystemDragPayload } from '~/types/drag-drop'
import type { FileViewerSortBy, FileViewerSortOrder } from '~/types/file-viewer'
import type { SortableItemAccessor } from '~/utils/sort'

interface ReadonlyRefLike<T = unknown> {
  readonly value: T
}

interface PendingRenameResult {
  nextItemKey: string
  nextName: string
}

interface FileTreeScrollContext {
  gameId: string
  treeName: string
}

interface FileTreeScrollRestoreMarker extends FileTreeScrollContext {
  left: number
  top: number
}

interface UseFileTreeControllerOptions<T extends object> {
  creatingInputRef: ReadonlyRefLike<unknown>
  defaultExpanded: () => string[]
  defaultFileNameParts?: FileTreeDefaultFileNameParts | (() => FileTreeDefaultFileNameParts)
  defaultFileNamePartsFallback: () => FileTreeDefaultFileNameParts
  fileTreeContainerRef: ReadonlyRefLike<HTMLElement | null | undefined>
  ensureDirectory?: (path: string) => Promise<boolean> | undefined
  getChildren?: () => ((item: T) => T[] | undefined) | undefined
  getKey: (item: T) => string
  inputRef: ReadonlyRefLike<unknown>
  items: () => T[]
  nameField?: keyof T | ((item: T) => string)
  openCreatedFileInTab: () => boolean
  scrollAreaRef: ReadonlyRefLike<unknown>
  sortBy: () => FileViewerSortBy
  sortOrder: () => FileViewerSortOrder
  treeName: () => string | undefined
  isPathOperationDisabled?: (path: string) => boolean
}

function scheduleFrame(callback: FrameRequestCallback): void {
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(callback)
    return
  }

  setTimeout(() => callback(0), 0)
}

function resolveInputElement(source: unknown): HTMLInputElement | undefined {
  if (typeof HTMLInputElement !== 'undefined' && source instanceof HTMLInputElement) {
    return source
  }

  if (Array.isArray(source)) {
    return source
      .map(item => resolveInputElement(item))
      .find((item): item is HTMLInputElement => item instanceof HTMLInputElement)
  }

  if (typeof source === 'object' && source !== null && '$el' in source) {
    const element = (source as { $el?: unknown }).$el
    return typeof HTMLInputElement !== 'undefined' && element instanceof HTMLInputElement
      ? element
      : undefined
  }

  return undefined
}

function resolveViewportElement(source: unknown): HTMLElement | undefined {
  if (typeof source !== 'object' || source === null || !('viewport' in source)) {
    return undefined
  }

  const { viewport } = source as { viewport?: unknown }
  if (typeof viewport !== 'object' || viewport === null || !('viewportElement' in viewport)) {
    return undefined
  }

  const { viewportElement } = viewport as { viewportElement?: unknown }
  return typeof HTMLElement !== 'undefined' && viewportElement instanceof HTMLElement
    ? viewportElement
    : undefined
}

export function useFileTreeController<T extends object>(options: UseFileTreeControllerOptions<T>) {
  const { t } = useI18n()
  const confirmPathOperationRewrite = createPathOperationRewriteConfirm(t)
  const pathOperationFeedback = usePathOperationFeedback()
  const isPathOperationDisabled = (path: string): boolean => options.isPathOperationDisabled?.(path) ?? false

  function asRecord(item: T): Record<string, unknown> {
    return item as Record<string, unknown>
  }

  function getItemName(item: T): string {
    if (typeof options.nameField === 'function') {
      return options.nameField(item)
    }
    if (options.nameField) {
      return String(asRecord(item)[String(options.nameField)] ?? '')
    }
    return String(asRecord(item).name ?? '')
  }

  function getItemPath(item: T): string {
    return asRecord(item).path as string
  }

  function getItemChildren(item: T): T[] | undefined {
    const getChildren = options.getChildren?.()
    if (getChildren) {
      return getChildren(item)
    }
    const { children } = asRecord(item)
    return Array.isArray(children) ? children as T[] : undefined
  }

  const treeAccessor: SortableItemAccessor<T> = {
    isDirectory: item => getItemChildren(item) !== undefined,
    name: item => getItemName(item),
    size: item => asRecord(item).size as number | undefined,
    modifiedAt: item => asRecord(item).modifiedAt as number | undefined,
    createdAt: item => asRecord(item).createdAt as number | undefined,
  }

  function sortItemsRecursively(sourceItems: T[], comparator: (a: T, b: T) => number): T[] {
    return sourceItems.toSorted(comparator).map((item) => {
      const children = getItemChildren(item)
      if (!children || children.length === 0) {
        return item
      }

      return {
        ...item,
        children: sortItemsRecursively(children, comparator),
      }
    })
  }

  const sortedItems = computed(() =>
    sortItemsRecursively(
      options.items(),
      createItemComparator(options.sortBy(), options.sortOrder(), treeAccessor),
    ),
  )

  function getRootPath(): string {
    if (sortedItems.value.length === 0) {
      return ''
    }
    return getFileTreeParentPath(getItemPath(sortedItems.value[0]))
  }

  const fileTreeItemAccessor = {
    getChildren: getItemChildren,
    getName: getItemName,
    getPath: getItemPath,
  } as const

  function checkDuplicateName(parentPath: string, name: string, excludePath?: string): boolean {
    return hasFileTreeDuplicateName(options.items(), fileTreeItemAccessor, parentPath, name, excludePath)
  }

  function focusInput(
    inputSource: unknown,
    dataAttr: string,
    selectStart: number,
    selectEnd: number,
  ): void {
    scheduleFrame(() => {
      nextTick(() => {
        const inputEl = resolveInputElement(inputSource)
        if (inputEl) {
          inputEl.focus()
          inputEl.setSelectionRange(selectStart, selectEnd)
          return
        }

        const containerElement = options.fileTreeContainerRef.value
        if (!containerElement) {
          return
        }

        const containerInput = containerElement.querySelector(`[${CSS.escape(dataAttr)}]`) as HTMLInputElement | null
        if (!containerInput) {
          return
        }

        containerInput.focus()
        containerInput.setSelectionRange(selectStart, selectEnd)
      })
    })
  }

  const renameState = ref({
    itemKey: undefined as string | undefined,
    value: '',
    isStarting: false,
    isInProgress: false,
  })
  const pendingRenameResult = ref<PendingRenameResult>()
  const restoredScrollContext = ref<FileTreeScrollRestoreMarker>()

  const BLUR_CANCEL_DELAY = 50

  function isRenameDuplicate(item: FlattenedItem<T>): boolean {
    const itemPath = getItemPath(item.value)
    const parentPath = getFileTreeParentPath(itemPath)
    return checkDuplicateName(parentPath, renameState.value.value, itemPath)
  }

  function startRenaming(item: FlattenedItem<T>): void {
    if (
      isPathOperationDisabled(getItemPath(item.value))
      || renameState.value.isStarting
      || renameState.value.isInProgress
      || createState.value.isInProgress
    ) {
      return
    }

    const key = options.getKey(item.value)
    renameState.value.itemKey = key
    renameState.value.value = getItemName(item.value)
    renameState.value.isStarting = true

    const selectionEnd = getFileTreeNameSelectionEnd(renameState.value.value, item.hasChildren)

    focusInput(
      options.inputRef.value,
      'data-renaming-input',
      0,
      selectionEnd,
    )

    nextTick(() => {
      renameState.value.isStarting = false
    })
  }

  async function handleRename(item: FlattenedItem<T>): Promise<void> {
    const key = options.getKey(item.value)
    if (
      renameState.value.itemKey !== key
      || renameState.value.isStarting
      || renameState.value.isInProgress
    ) {
      return
    }

    if (isPathOperationDisabled(getItemPath(item.value))) {
      return
    }

    const newName = renameState.value.value.trim()
    const oldName = getItemName(item.value)

    if (!newName || newName === oldName) {
      renameState.value.itemKey = undefined
      return
    }

    if (isRenameDuplicate(item)) {
      return
    }

    renameState.value.isInProgress = true
    try {
      const result = await pathOperation.perform({
        kind: 'rename',
        sourcePath: AbsPath.from(getItemPath(item.value)),
        target: { type: 'name', name: newName },
      }, confirmPathOperationRewrite)
      pathOperationFeedback.reportWarnings(result.warnings)
      if (result.cancelled) {
        renameState.value.itemKey = undefined
        return
      }

      pendingRenameResult.value = {
        nextItemKey: result.finalPath,
        nextName: newName,
      }
      renameState.value.value = newName
      return
    } catch (error) {
      pathOperationFeedback.reportError(error)
      pendingRenameResult.value = undefined
      renameState.value.value = oldName
    } finally {
      if (!pendingRenameResult.value) {
        renameState.value.isInProgress = false
      }
    }
  }

  function handleRenameBlur(item: FlattenedItem<T>): void {
    const action = resolveFileTreeRenameBlurAction({
      currentItemKey: options.getKey(item.value),
      currentValue: renameState.value.value,
      isStarting: renameState.value.isStarting,
      originalName: getItemName(item.value),
      renamingItemKey: renameState.value.itemKey,
    })

    if (action === 'noop') {
      return
    }

    if (action === 'cancel') {
      setTimeout(() => {
        if (!renameState.value.isStarting) {
          renameState.value.itemKey = undefined
        }
      }, BLUR_CANCEL_DELAY)
      return
    }

    void handleRename(item)
  }

  function handleCancelRename(): void {
    if (renameState.value.isInProgress) {
      return
    }

    pendingRenameResult.value = undefined
    renameState.value.itemKey = undefined
  }

  function isRenaming(item: FlattenedItem<T>): boolean {
    return renameState.value.itemKey === options.getKey(item.value)
  }

  const CREATE_DELAY = 150
  const CREATING_ITEM_ID_PREFIX = '__creating__'

  const createState = ref({
    parentPath: undefined as string | undefined,
    type: undefined as 'file' | 'folder' | undefined,
    value: '',
    isStarting: false,
    isInProgress: false,
  })

  function isCreateDuplicate(): boolean {
    if (!createState.value.parentPath) {
      return false
    }
    return checkDuplicateName(createState.value.parentPath, createState.value.value)
  }

  function getDefaultFileNameParts(): FileTreeDefaultFileNameParts {
    if (!options.defaultFileNameParts) {
      return options.defaultFileNamePartsFallback()
    }
    return typeof options.defaultFileNameParts === 'function'
      ? options.defaultFileNameParts()
      : options.defaultFileNameParts
  }

  const workspaceStore = useWorkspaceStore()
  const editorUIStateStore = useEditorUIStateStore()
  const fileSystemEvents = useFileSystemEvents()
  const tabsStore = useTabsStore()

  const currentGameId = computed(() => workspaceStore.currentGame?.id)

  function hasRestoredScrollPosition(gameId: string, treeName: string, left: number, top: number): boolean {
    return restoredScrollContext.value?.gameId === gameId
      && restoredScrollContext.value.treeName === treeName
      && restoredScrollContext.value.left === left
      && restoredScrollContext.value.top === top
  }

  function getScrollRestoreContext(): FileTreeScrollContext | undefined {
    const gameId = currentGameId.value
    const treeName = options.treeName()
    if (!gameId || !treeName) {
      return
    }

    return { gameId, treeName }
  }

  function hasCompletedScrollRestore(context: FileTreeScrollContext): boolean {
    return restoredScrollContext.value?.gameId === context.gameId
      && restoredScrollContext.value.treeName === context.treeName
  }

  function restoreScrollPosition(): void {
    const context = getScrollRestoreContext()
    if (!context) {
      return
    }

    const viewport = getViewportElement()
    if (!viewport) {
      return
    }

    const savedPosition = editorUIStateStore.getFileTreeScrollPosition(context.gameId, context.treeName)
    if (!savedPosition) {
      restoredScrollContext.value = {
        ...context,
        left: 0,
        top: 0,
      }
      return
    }

    if (hasRestoredScrollPosition(context.gameId, context.treeName, savedPosition.left, savedPosition.top)) {
      return
    }

    viewport.scrollTo({
      left: savedPosition.left,
      top: savedPosition.top,
      behavior: 'auto',
    })
    if (viewport.scrollTop === savedPosition.top && viewport.scrollLeft === savedPosition.left) {
      restoredScrollContext.value = {
        ...context,
        left: savedPosition.left,
        top: savedPosition.top,
      }
    }
  }

  function resolveExpandedState(): string[] {
    const treeName = options.treeName()
    if (currentGameId.value && treeName) {
      const saved = editorUIStateStore.getFileTreeExpanded(currentGameId.value, treeName)
      return saved.length > 0 ? saved : options.defaultExpanded()
    }
    return options.defaultExpanded()
  }

  const expanded = ref<string[]>(resolveExpandedState())

  let createRequest = 0

  function cancelPendingCreate(): void {
    createRequest++
  }

  async function startCreating(parentPath: string, type: 'file' | 'folder'): Promise<void> {
    const request = ++createRequest
    const createStart = resolveFileTreeCreateStart({
      accessor: fileTreeItemAccessor,
      defaultFileNameParts: getDefaultFileNameParts(),
      getKey: options.getKey,
      items: options.items(),
      parentPath,
      type,
    })
    if (createStart.expandParentKey) {
      expandDirectory(createStart.expandParentKey)
    }
    const ready = options.ensureDirectory?.(parentPath)
    if (ready) {
      if (!await ready || request !== createRequest) {
        return
      }
      const parentKey = createStart.expandParentKey
      if (parentKey && (!expanded.value.includes(parentKey) || !findFileTreeItemByPath(options.items(), parentPath, fileTreeItemAccessor))) {
        return
      }
    }
    createState.value.isStarting = true
    createState.value.parentPath = parentPath
    createState.value.type = type
    createState.value.value = createStart.value

    nextTick(() => {
      createState.value.isStarting = false
      focusInput(
        options.creatingInputRef.value,
        'data-creating-input',
        0,
        createStart.selectionEnd,
      )
    })
  }

  async function handleCreate(): Promise<void> {
    if (createState.value.isStarting || createState.value.isInProgress) {
      return
    }

    const fileName = createState.value.value.trim()
    if (!createState.value.parentPath || !createState.value.type || !fileName) {
      cancelCreating()
      return
    }

    if (isCreateDuplicate()) {
      return
    }

    createState.value.isInProgress = true
    try {
      const isFile = createState.value.type === 'file'
      const createdPath = await (isFile
        ? gameFs.createFile(AbsPath.from(createState.value.parentPath), fileName)
        : gameFs.createFolder(AbsPath.from(createState.value.parentPath), fileName))

      if (options.openCreatedFileInTab() && isFile && createdPath) {
        const normalizedCreatedPath = AbsPath.from(createdPath)
        const createdName = AbsPath.basename(normalizedCreatedPath)
        tabsStore.openTab(createdName, normalizedCreatedPath, { forceNormal: true, focus: true })
      }

      cancelCreating()
    } catch (error) {
      handleError(error)
    } finally {
      createState.value.isInProgress = false
    }
  }

  function handleCreateBlur(): void {
    const action = resolveFileTreeCreateBlurAction({
      defaultFileNameParts: getDefaultFileNameParts(),
      isStarting: createState.value.isStarting,
      parentPath: createState.value.parentPath,
      type: createState.value.type,
      value: createState.value.value,
    })

    if (action === 'noop') {
      return
    }

    if (action === 'cancel') {
      setTimeout(() => {
        if (!createState.value.isStarting) {
          cancelCreating()
        }
      }, BLUR_CANCEL_DELAY)
      return
    }

    setTimeout(() => {
      if (!createState.value.isStarting) {
        void handleCreate()
      }
    }, CREATE_DELAY)
  }

  function cancelCreating(): void {
    createState.value.parentPath = undefined
    createState.value.type = undefined
    createState.value.value = ''
  }

  function isCreatingItem(item: FlattenedItem<T>): boolean {
    return item._id.startsWith(CREATING_ITEM_ID_PREFIX)
  }

  function createCreatingItem(
    parentPath: string,
    type: 'file' | 'folder',
    parentLevel: number,
  ): FlattenedItem<T> {
    const creatingId = `${CREATING_ITEM_ID_PREFIX}${parentPath}${type}`
    const isFolder = type === 'folder'
    const creatingValue = {
      path: parentPath,
      name: '',
      __creatingType: type,
      __isCreating: true,
      ...(isFolder ? { children: [] } : {}),
    } as unknown as T

    return {
      _id: creatingId,
      value: creatingValue,
      index: -1,
      level: parentLevel + 1,
      hasChildren: isFolder,
      bind: {
        value: creatingValue,
        level: parentLevel + 1,
        ariaSetsize: 1,
        ariaPosinset: 1,
      },
    } as FlattenedItem<T>
  }

  function processFlattenItems(flattenItems: FlattenedItem<T>[]): FlattenedItem<T>[] {
    return insertCreatingFileTreeItem(flattenItems, {
      creation: createState.value,
      createItem: (parentPath, type, parentLevel) => createCreatingItem(parentPath, type, parentLevel),
      getItemPath,
    })
  }

  function toFileItem(item: FlattenedItem<T>) {
    const value = item.value as Record<string, unknown>
    const source = typeof value.source === 'string' ? value.source : undefined
    return {
      path: getItemPath(item.value),
      name: getItemName(item.value),
      isDir: item.hasChildren,
      source,
    }
  }

  const itemMap = new Map<string, FlattenedItem<T>>()

  function handleContextMenuRename(fileItem: { path: string }): void {
    if (isPathOperationDisabled(fileItem.path)) {
      return
    }

    const flattenedItem = itemMap.get(fileItem.path)
    if (flattenedItem) {
      startRenaming(flattenedItem)
    }
  }

  function handleContextMenuCreateFile(fileItem: { path: string }): void {
    void startCreating(fileItem.path, 'file')
  }

  function handleContextMenuCreateFolder(fileItem: { path: string }): void {
    void startCreating(fileItem.path, 'folder')
  }

  function canDropFileSystemItems(
    payload: FileSystemDragPayload,
    targetDirectoryPath: string,
    operation: DragTransferOperation = 'move',
  ): boolean {
    if (
      operation === 'move'
      && getFileTreeTransferPayloadItems(payload).some(item => isPathOperationDisabled(item.path))
    ) {
      return false
    }

    return canDropFileTreeTransferPayloadToDirectory(
      payload,
      targetDirectoryPath,
      operation,
    )
  }

  function expandDirectories(paths: readonly string[]): void {
    const newPaths = paths.filter(path => path && !expanded.value.includes(path))
    if (newPaths.length > 0) {
      expanded.value = [...expanded.value, ...newPaths]
    }
  }

  function expandDirectory(path: string): void {
    expandDirectories([path])
  }

  async function moveFileSystemItems(payload: FileSystemDragPayload, targetDirectoryPath: string): Promise<void> {
    const items = resolveDroppableFileTreeTransferItems(payload, targetDirectoryPath)
    if (!items || items.some(item => isPathOperationDisabled(item.path))) {
      return
    }

    for (const item of items) {
      // eslint-disable-next-line no-await-in-loop -- 多文件移动按用户拖拽顺序串行执行，避免确认框和 path-operation registry 交错。
      const result = await pathOperation.perform({
        kind: 'move',
        sourcePath: AbsPath.from(item.path),
        target: { type: 'directory', directory: AbsPath.from(targetDirectoryPath) },
      }, confirmPathOperationRewrite)
      pathOperationFeedback.reportWarnings(result.warnings)
    }

    expandDirectory(targetDirectoryPath)
  }

  async function copyFileSystemItems(payload: FileSystemDragPayload, targetDirectoryPath: string): Promise<void> {
    const items = resolveDroppableFileTreeTransferItems(payload, targetDirectoryPath, 'copy')
    if (!items) {
      return
    }

    for (const item of items) {
      // eslint-disable-next-line no-await-in-loop -- 多文件复制按用户拖拽顺序串行执行，保持与文件树菜单粘贴入口一致。
      await gameFs.copyFile(AbsPath.from(item.path), AbsPath.from(targetDirectoryPath))
    }

    expandDirectory(targetDirectoryPath)
  }

  function handleEnterKey(item: FlattenedItem<T>): void {
    if (isRenaming(item) && !isRenameDuplicate(item)) {
      void handleRename(item)
    }
  }

  function handleEscapeKey(item: FlattenedItem<T>): void {
    if (isRenaming(item)) {
      handleCancelRename()
    }
  }

  watch(expanded, (newExpanded) => {
    const treeName = options.treeName()
    if (currentGameId.value && treeName) {
      editorUIStateStore.setFileTreeExpanded(currentGameId.value, treeName, newExpanded)
    }
  })

  watch([currentGameId, () => options.treeName()], () => {
    restoredScrollContext.value = undefined
    expanded.value = resolveExpandedState()
    nextTick(restoreScrollPosition)
  }, { immediate: true })

  const stopDirectoryRenamedListener = fileSystemEvents.on('directory:renamed', (event) => {
    if (expanded.value.some(path => path === event.oldPath || path.startsWith(`${event.oldPath}/`))) {
      expanded.value = rewriteExpandedKeysForDirectoryRename(expanded.value, event.oldPath, event.newPath)
    }
  })
  onScopeDispose(() => {
    cancelPendingCreate()
    stopDirectoryRenamedListener()
  })

  watch(() => options.items(), (items) => {
    nextTick(restoreScrollPosition)

    const pending = pendingRenameResult.value
    if (!pending) {
      return
    }

    const renamedItem = findFileTreeItemByPath(items, pending.nextItemKey, fileTreeItemAccessor)
    if (!renamedItem || getItemName(renamedItem) !== pending.nextName) {
      return
    }

    pendingRenameResult.value = undefined
    renameState.value.isInProgress = false
    renameState.value.itemKey = undefined
    renameState.value.value = ''
  }, { deep: true })

  function collapseAll(): void {
    cancelPendingCreate()
    expanded.value = []
  }

  function getViewportElement(): HTMLElement | undefined {
    return resolveViewportElement(options.scrollAreaRef.value)
  }

  function handleScroll(event: Event): void {
    const viewport = typeof HTMLElement !== 'undefined' && event.target instanceof HTMLElement
      ? event.target
      : getViewportElement()
    if (!viewport) {
      return
    }

    const context = getScrollRestoreContext()
    if (context && hasCompletedScrollRestore(context)) {
      editorUIStateStore.setFileTreeScrollPosition(context.gameId, context.treeName, {
        left: viewport.scrollLeft,
        top: viewport.scrollTop,
      })
    }
  }

  return {
    createState,
    expanded,
    itemMap,
    renameState,
    sortedItems,
    cancelCreating,
    cancelPendingCreate,
    collapseAll,
    expandDirectories,
    getItemChildren,
    getItemName,
    getRootPath,
    getViewportElement,
    handleCancelRename,
    handleContextMenuCreateFile,
    handleContextMenuCreateFolder,
    handleContextMenuRename,
    handleCreate,
    handleCreateBlur,
    handleEnterKey,
    handleEscapeKey,
    handleRename,
    handleRenameBlur,
    handleScroll,
    isCreateDuplicate,
    isCreatingItem,
    isRenameDuplicate,
    isRenaming,
    canDropFileSystemItems,
    copyFileSystemItems,
    expandDirectory,
    moveFileSystemItems,
    processFlattenItems,
    startCreating,
    toFileItem,
  }
}
