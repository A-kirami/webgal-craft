import { createPinia, defineStore, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive, toRefs } from 'vue'

import { createTestEngine, createTestGame } from '~/__tests__/factories'
import { AbsPath } from '~/domain/path'
import { generalSettingsDefinition } from '~/features/settings/general-settings'
import { engineManager, evaluateEngineEditorCompatibility } from '~/services/engine-manager'
import { useManagedImportStore } from '~/stores/managed-import'
import { AppError } from '~/types/errors'

import type { Platform } from '@tauri-apps/plugin-os'
import type { OfficialEngineRelease } from '~/domain/engine/official-release'

const {
  addMock,
  appCacheDirMock,
  copyDirectoryWithProgressMock,
  deleteFileMock,
  downloadOfficialEngineMock,
  engineGetMock,
  enginesDeleteMock,
  engineWhereFilterFirstMock,
  engineWhereFilterMock,
  engineWhereToArrayMock,
  enginesToArrayMock,
  enginesUpdateMock,
  engineWhereEqualsMock,
  engineWhereFirstMock,
  engineWhereMock,
  existsMock,
  findGamesToArrayMock,
  gamesToArrayMock,
  getOfficialEngineReleasesMock,
  gameWhereEqualsMock,
  gameWhereMock,
  iconPathMock,
  loggerWarnMock,
  readEngineManifestMock,
  readProjectConfigMock,
  resourceStoreMock,
  useResourceStoreMock,
  useStorageSettingsStoreMock,
  validateDirectoryStructureMock,
  platformMock,
} = vi.hoisted(() => ({
  addMock: vi.fn(),
  appCacheDirMock: vi.fn(),
  copyDirectoryWithProgressMock: vi.fn(),
  deleteFileMock: vi.fn(),
  downloadOfficialEngineMock: vi.fn(),
  engineGetMock: vi.fn(),
  enginesDeleteMock: vi.fn(),
  engineWhereFilterFirstMock: vi.fn(),
  engineWhereFilterMock: vi.fn(),
  engineWhereToArrayMock: vi.fn(),
  enginesToArrayMock: vi.fn(),
  enginesUpdateMock: vi.fn(),
  engineWhereEqualsMock: vi.fn(),
  engineWhereFirstMock: vi.fn(),
  engineWhereMock: vi.fn(),
  existsMock: vi.fn(),
  findGamesToArrayMock: vi.fn(),
  gamesToArrayMock: vi.fn(),
  getOfficialEngineReleasesMock: vi.fn(),
  gameWhereEqualsMock: vi.fn(),
  gameWhereMock: vi.fn(),
  iconPathMock: vi.fn(),
  loggerWarnMock: vi.fn(),
  readEngineManifestMock: vi.fn(),
  readProjectConfigMock: vi.fn(),
  resourceStoreMock: {
    finishProgress: vi.fn(),
    updateProgress: vi.fn(),
  },
  useResourceStoreMock: vi.fn(),
  useStorageSettingsStoreMock: vi.fn(),
  validateDirectoryStructureMock: vi.fn(),
  platformMock: vi.fn((): Platform => 'windows'),
}))

vi.mock(import('@tauri-apps/api/path'), async importOriginal => ({
  ...await importOriginal(),
  appCacheDir: appCacheDirMock,
}))

vi.mock('@tauri-apps/plugin-os', () => ({
  platform: platformMock,
}))

vi.mock('@tauri-apps/plugin-fs', () => ({
  exists: existsMock,
}))

vi.mock('@tauri-apps/plugin-log', () => ({
  debug: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warn: loggerWarnMock,
  attachConsole: vi.fn(),
}))

vi.mock(import('~/stores/general-settings'), () => ({
  useGeneralSettingsStore: defineStore('general-settings', () => {
    const theme = $ref<'light' | 'dark' | 'system'>('system')
    const state = reactive({ ...generalSettingsDefinition.defaults })
    return { ...toRefs(state), ...$$({ theme }) }
  }),
}))

vi.mock(import('~/commands/engine'), async (importOriginal) => {
  const { engineCmds } = await importOriginal()
  return {
    engineCmds: {
      ...engineCmds,
      getOfficialEngineReleases: getOfficialEngineReleasesMock,
      downloadOfficialEngine: downloadOfficialEngineMock,
      readEngineManifest: readEngineManifestMock,
    },
  }
})

vi.mock('~/commands/fs', () => ({
  fsCmds: {
    copyDirectoryWithProgress: copyDirectoryWithProgressMock,
    deleteFile: deleteFileMock,
    validateDirectoryStructure: validateDirectoryStructureMock,
  },
}))

vi.mock('~/commands/project-config', () => ({
  projectConfigCmds: {
    readProjectConfig: readProjectConfigMock,
  },
}))

vi.mock('~/database/db', () => ({
  db: {
    engines: {
      add: addMock,
      delete: enginesDeleteMock,
      get: engineGetMock,
      toArray: enginesToArrayMock,
      update: enginesUpdateMock,
      where: engineWhereMock,
    },
    games: {
      toArray: gamesToArrayMock,
      where: gameWhereMock,
    },
  },
}))

vi.mock('~/services/platform/app-paths', () => ({
  engineIconPath: iconPathMock,
}))

vi.mock('~/stores/resource', () => ({
  useResourceStore: useResourceStoreMock,
}))

vi.mock('~/stores/storage-settings', () => ({
  useStorageSettingsStore: useStorageSettingsStoreMock,
}))

describe('engineManager', () => {
  beforeEach(() => {
    addMock.mockReset()
    appCacheDirMock.mockReset()
    copyDirectoryWithProgressMock.mockReset()
    deleteFileMock.mockReset()
    downloadOfficialEngineMock.mockReset()
    engineGetMock.mockReset()
    enginesDeleteMock.mockReset()
    engineWhereFilterFirstMock.mockReset()
    engineWhereFilterMock.mockReset()
    engineWhereToArrayMock.mockReset()
    enginesToArrayMock.mockReset()
    enginesUpdateMock.mockReset()
    engineWhereEqualsMock.mockReset()
    engineWhereFirstMock.mockReset()
    engineWhereMock.mockReset()
    existsMock.mockReset()
    findGamesToArrayMock.mockReset()
    gamesToArrayMock.mockReset()
    getOfficialEngineReleasesMock.mockReset()
    gameWhereEqualsMock.mockReset()
    gameWhereMock.mockReset()
    iconPathMock.mockReset()
    loggerWarnMock.mockReset()
    readEngineManifestMock.mockReset()
    readProjectConfigMock.mockReset()
    resourceStoreMock.finishProgress.mockReset()
    resourceStoreMock.updateProgress.mockReset()
    useResourceStoreMock.mockReset()
    useStorageSettingsStoreMock.mockReset()
    validateDirectoryStructureMock.mockReset()
    platformMock.mockReset()

    iconPathMock.mockImplementation((enginePath: string) => `${enginePath}/icons/favicon.ico`)
    useResourceStoreMock.mockReturnValue(resourceStoreMock)
    useStorageSettingsStoreMock.mockReturnValue({ engineSavePath: '/engines' })
    platformMock.mockReturnValue('windows')
    engineWhereMock.mockReturnValue({
      equals: engineWhereEqualsMock,
    })
    engineWhereEqualsMock.mockReturnValue({
      first: engineWhereFirstMock,
      filter: engineWhereFilterMock,
      toArray: engineWhereToArrayMock,
    })
    engineWhereFilterMock.mockReturnValue({
      first: engineWhereFilterFirstMock,
    })
    gameWhereMock.mockReturnValue({
      equals: gameWhereEqualsMock,
    })
    gameWhereEqualsMock.mockReturnValue({
      toArray: findGamesToArrayMock,
    })
    engineWhereFirstMock.mockResolvedValue(undefined)
    engineWhereFilterFirstMock.mockResolvedValue(undefined)
    engineWhereToArrayMock.mockResolvedValue([])
    enginesToArrayMock.mockResolvedValue([])
    engineGetMock.mockResolvedValue(undefined)
    findGamesToArrayMock.mockResolvedValue([])
    gamesToArrayMock.mockResolvedValue([])
    readProjectConfigMock.mockResolvedValue({ version: 1 })
    existsMock.mockResolvedValue(false)
  })

  afterEach(() => setActivePinia(undefined))

  it('从应用缓存下载，清理失败也保留下载错误并允许重试', async () => {
    setActivePinia(createPinia())
    const release: OfficialEngineRelease = {
      assetName: 'WebGAL-4.6.7-web.zip',
      assetUrl: 'https://github.com/OpenWebGAL/WebGAL/releases/download/4.6.7/WebGAL-4.6.7-web.zip',
      engineId: 'open-webgal.webgal',
      name: 'WebGAL',
      releaseUrl: 'https://github.com/OpenWebGAL/WebGAL/releases/tag/4.6.7',
      sha256: 'a'.repeat(64),
      version: '4.6.7',
    }
    const staging = '/app/cache/official-engine-downloads/4.6.7'
    const downloadError = new Error('download connection lost')
    const cleanupError = new Error(`forbidden path: ${staging}`)
    appCacheDirMock.mockResolvedValue('/app/cache')
    getOfficialEngineReleasesMock.mockResolvedValue([release])
    existsMock.mockResolvedValueOnce(false).mockRejectedValueOnce(cleanupError)
    downloadOfficialEngineMock.mockRejectedValue(downloadError)
    const store = useManagedImportStore()

    await expect(engineManager.installOfficialEngine(release.version)).rejects.toBe(downloadError)

    expect(downloadOfficialEngineMock).toHaveBeenCalledWith(release.version, staging, expect.any(Function), '')
    expect(store.isBusy).toBe(false)
    expect(store.progress).toBeUndefined()
    await expect(engineManager.installOfficialEngine(release.version)).rejects.toBe(downloadError)
    expect(downloadOfficialEngineMock).toHaveBeenCalledTimes(2)
  })

  it('validateEngine 在目录结构有效时返回 true', async () => {
    validateDirectoryStructureMock.mockResolvedValue(true)

    await expect(engineManager.validateEngine(AbsPath.from('/engines/WebGAL'))).resolves.toBe(true)

    expect(validateDirectoryStructureMock).toHaveBeenCalledWith(
      '/engines/WebGAL',
      ['game/template'],
      ['index.html', 'game/config.txt'],
    )
    expect(readEngineManifestMock).not.toHaveBeenCalled()
  })

  it('validateEngine 在目录结构无效时返回 false', async () => {
    validateDirectoryStructureMock.mockResolvedValue(false)

    await expect(engineManager.validateEngine(AbsPath.from('/engines/WebGAL'))).resolves.toBe(false)

    expect(readEngineManifestMock).not.toHaveBeenCalled()
  })

  it('findEngineByRef 对新版引擎使用复合索引查询', async () => {
    const matchedEngine = createTestEngine({
      id: 'engine-4',
      name: 'WebGAL',
      version: '4.5.0',
    })
    engineWhereFirstMock.mockResolvedValue(matchedEngine)

    await expect(engineManager.findEngineByRef({
      id: 'open-webgal.webgal',
      version: '4.5.0',
    })).resolves.toEqual(matchedEngine)

    expect(engineWhereMock).toHaveBeenCalledWith('[engineId+version]')
    expect(engineWhereEqualsMock).toHaveBeenCalledWith(['open-webgal.webgal', '4.5.0'])
    expect(engineWhereFilterMock).not.toHaveBeenCalled()
  })

  it('findEngineByRef 在缺少版本时直接返回 undefined', async () => {
    await expect(engineManager.findEngineByRef({
      id: 'open-webgal.webgal-legacy',
    })).resolves.toBeUndefined()

    expect(engineWhereMock).not.toHaveBeenCalled()
    expect(engineWhereEqualsMock).not.toHaveBeenCalled()
    expect(engineWhereFilterMock).not.toHaveBeenCalled()
  })

  it('evaluateEngineEditorCompatibility 会按严格三段版本判断编辑器运行时兼容性', () => {
    expect(evaluateEngineEditorCompatibility(createTestEngine({
      metadata: { webgalVersion: '4.6.2' },
    }))).toEqual({ compatible: true })
    expect(evaluateEngineEditorCompatibility(createTestEngine({
      metadata: { webgalVersion: '4.10.0' },
    }))).toEqual({ compatible: true })
    expect(evaluateEngineEditorCompatibility(createTestEngine({
      metadata: { webgalVersion: '4.6.1' },
    }))).toEqual({ compatible: false, issue: 'versionTooOld' })
    expect(evaluateEngineEditorCompatibility(createTestEngine({
      metadata: { webgalVersion: '4.6.2-beta' },
    }))).toEqual({ compatible: false, issue: 'versionTooOld' })
    expect(evaluateEngineEditorCompatibility(createTestEngine({
      metadata: { webgalVersion: undefined },
    }))).toEqual({ compatible: false, issue: 'versionInvalid' })
    expect(evaluateEngineEditorCompatibility(createTestEngine({
      metadata: { webgalVersion: '4.6' },
    }))).toEqual({ compatible: false, issue: 'versionInvalid' })
    expect(evaluateEngineEditorCompatibility(createTestEngine({
      metadata: { webgalVersion: 'invalid-build' },
    }))).toEqual({ compatible: false, issue: 'versionInvalid' })
    expect(evaluateEngineEditorCompatibility(createTestEngine({
      availability: 'broken',
      metadata: { webgalVersion: '4.10.0' },
    }))).toEqual({ compatible: false, issue: 'unavailable' })
  })

  it('importEngine 会把新版引擎复制到 name/version 托管目录并回写状态', async () => {
    readEngineManifestMock.mockResolvedValue({
      status: 'ok',
      manifest: {
        schemaVersion: '1.0.0',
        id: 'open-webgal.webgal',
        name: 'WebGAL',
        version: '4.6.2',
        engineType: 'official',
        webgalVersion: '4.6.2',
        icon: 'branding/icon.png',
      },
    })
    validateDirectoryStructureMock.mockResolvedValue(true)
    addMock.mockResolvedValue('engine-1')
    copyDirectoryWithProgressMock.mockImplementation(async (_from, _to, onProgress: (value: number) => void) => {
      onProgress(25)
      onProgress(100)
    })

    await expect(engineManager.importEngine(AbsPath.from('/downloads/webgal'))).resolves.toEqual({ id: 'engine-1', alreadyRegistered: false })

    expect(addMock).toHaveBeenCalledWith(expect.objectContaining({
      path: '/engines/WebGAL/4.6.2',
      pathLookupKey: '/engines/webgal/4.6.2',
      name: 'WebGAL',
      version: '4.6.2',
      status: 'creating',
      metadata: expect.objectContaining({
        type: 'official',
      }),
    }))
    expect(copyDirectoryWithProgressMock).toHaveBeenCalledWith(
      '/downloads/webgal',
      '/engines/WebGAL/4.6.2',
      expect.any(Function),
    )
    expect(resourceStoreMock.updateProgress).toHaveBeenNthCalledWith(1, 'engine-1', 0)
    expect(resourceStoreMock.updateProgress).toHaveBeenNthCalledWith(2, 'engine-1', 25)
    expect(resourceStoreMock.updateProgress).toHaveBeenNthCalledWith(3, 'engine-1', 100)
    expect(resourceStoreMock.finishProgress).toHaveBeenCalledWith('engine-1')
    expect(enginesUpdateMock).toHaveBeenCalledWith('engine-1', expect.objectContaining({
      status: 'created',
      name: 'WebGAL',
      version: '4.6.2',
      previewAssets: {
        icon: expect.objectContaining({
          path: '/engines/WebGAL/4.6.2/branding/icon.png',
        }),
      },
    }))
  })

  it('importEngine 复制失败时会永久清理目标目录', async () => {
    readEngineManifestMock.mockResolvedValue({
      status: 'ok',
      manifest: {
        schemaVersion: '1.0.0',
        id: 'open-webgal.webgal',
        name: 'WebGAL',
        version: '4.6.2',
        engineType: 'official',
        webgalVersion: '4.6.2',
      },
    })
    validateDirectoryStructureMock.mockResolvedValue(true)
    addMock.mockResolvedValue('engine-1')
    enginesUpdateMock.mockResolvedValue(undefined)
    deleteFileMock.mockResolvedValue(undefined)
    copyDirectoryWithProgressMock.mockRejectedValue(new Error('disk full'))
    existsMock
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)

    await expect(engineManager.importEngine(AbsPath.from('/downloads/webgal'))).rejects.toThrow('disk full')

    expect(enginesUpdateMock).toHaveBeenCalledWith('engine-1', { status: 'error' })
    expect(deleteFileMock).toHaveBeenCalledWith('/engines/WebGAL/4.6.2', true)
  })

  it('managed import 预检只读并在发布后直接注册最终目录', async () => {
    readEngineManifestMock.mockResolvedValue({
      status: 'ok',
      manifest: {
        schemaVersion: '1.0.0',
        id: 'open-webgal.webgal',
        name: 'WebGAL',
        version: '4.6.2',
        engineType: 'official',
        webgalVersion: '4.6.2',
      },
    })
    validateDirectoryStructureMock.mockResolvedValue(true)
    addMock.mockResolvedValue('engine-managed')

    const result = await engineManager.prepareManagedImport(AbsPath.from('/engines/.import-staging/session'))

    expect(result).toMatchObject({
      kind: 'ready',
      prepared: { finalRelativePath: 'WebGAL/4.6.2' },
    })
    expect(addMock).not.toHaveBeenCalled()
    expect(copyDirectoryWithProgressMock).not.toHaveBeenCalled()

    if (result.kind !== 'ready') {
      throw new Error('expected a ready managed import')
    }
    await expect(engineManager.registerManagedImport(
      AbsPath.from('/engines/WebGAL/4.6.2'),
      result.prepared,
    )).resolves.toEqual({ id: 'engine-managed' })

    expect(addMock).toHaveBeenCalledWith(expect.objectContaining({
      path: '/engines/WebGAL/4.6.2',
      previewAssets: {
        icon: expect.objectContaining({
          path: '/engines/WebGAL/4.6.2/icons/favicon.ico',
        }),
      },
      status: 'created',
    }))
    expect(copyDirectoryWithProgressMock).not.toHaveBeenCalled()
  })

  it('managed import 在相同 engineId 和 version 已注册时于发布前返回 duplicate', async () => {
    readEngineManifestMock.mockResolvedValue({
      status: 'ok',
      manifest: {
        schemaVersion: '1.0.0',
        id: 'open-webgal.webgal',
        name: 'WebGAL',
        version: '4.6.2',
        engineType: 'official',
        webgalVersion: '4.6.2',
      },
    })
    validateDirectoryStructureMock.mockResolvedValue(true)
    engineWhereFirstMock.mockResolvedValue(createTestEngine({ id: 'engine-existing' }))

    await expect(engineManager.prepareManagedImport(
      AbsPath.from('/engines/.import-staging/session'),
    )).resolves.toEqual({ kind: 'duplicate', existingId: 'engine-existing' })

    expect(addMock).not.toHaveBeenCalled()
    expect(copyDirectoryWithProgressMock).not.toHaveBeenCalled()
  })

  it('importEngine 会把 Windows 风格托管目录归一化为 POSIX 路径', async () => {
    useStorageSettingsStoreMock.mockReturnValue({ engineSavePath: 'C:\\Engines\\' })
    readEngineManifestMock.mockResolvedValue({
      status: 'ok',
      manifest: {
        schemaVersion: '1.0.0',
        id: 'open-webgal.webgal',
        name: 'WebGAL',
        version: '4.6.2',
        engineType: 'official',
        webgalVersion: '4.6.2',
        icon: 'branding/icon.png',
      },
    })
    validateDirectoryStructureMock.mockResolvedValue(true)
    addMock.mockResolvedValue('engine-1')

    await expect(engineManager.importEngine(AbsPath.from(String.raw`C:\downloads\webgal`))).resolves.toEqual({
      id: 'engine-1',
      alreadyRegistered: false,
    })

    expect(addMock).toHaveBeenCalledWith(expect.objectContaining({
      path: 'C:/Engines/WebGAL/4.6.2',
      pathLookupKey: 'c:/engines/webgal/4.6.2',
    }))
    expect(copyDirectoryWithProgressMock).toHaveBeenCalledWith(
      'C:/downloads/webgal',
      'C:/Engines/WebGAL/4.6.2',
      expect.any(Function),
    )
  })

  it('importEngine 在缺少版本时会回退到基于 engineId 的稳定托管目录', async () => {
    readEngineManifestMock.mockResolvedValue({
      status: 'ok',
      manifest: {
        schemaVersion: '1.0.0',
        id: 'open-webgal.webgal',
        name: 'WebGAL',
        engineType: 'official',
        webgalVersion: '4.6.2',
        icon: 'branding/icon.png',
      },
    })
    validateDirectoryStructureMock.mockResolvedValue(true)
    addMock.mockResolvedValue('engine-legacy')

    await expect(engineManager.importEngine(AbsPath.from('/downloads/webgal-legacy'))).resolves.toEqual({
      id: 'engine-legacy',
      alreadyRegistered: false,
    })

    expect(addMock).toHaveBeenCalledWith(expect.objectContaining({
      path: '/engines/WebGAL/open-webgal.webgal',
      pathLookupKey: '/engines/webgal/open-webgal.webgal',
      name: 'WebGAL',
      version: undefined,
      status: 'creating',
    }))
    expect(copyDirectoryWithProgressMock).toHaveBeenCalledWith(
      '/downloads/webgal-legacy',
      '/engines/WebGAL/open-webgal.webgal',
      expect.any(Function),
    )
  })

  it('importEngine 会拒绝导入旧版引擎目录', async () => {
    readEngineManifestMock.mockResolvedValue({ status: 'missing' })
    validateDirectoryStructureMock.mockResolvedValue(true)

    await expect(engineManager.importEngine(AbsPath.from('/downloads/unsupportedEngine'))).rejects.toEqual(
      new AppError('INVALID_MANIFEST', '不支持导入旧版引擎，请导入包含该引擎的项目或使用受支持的引擎版本', {
        details: { reason: 'LEGACY_ENGINE' },
      }),
    )

    expect(addMock).not.toHaveBeenCalled()
    expect(copyDirectoryWithProgressMock).not.toHaveBeenCalled()
    expect(loggerWarnMock).toHaveBeenCalledWith('[引擎导入] 引擎清单无效: 路径=/downloads/unsupportedEngine, 原因=缺少 webgal-engine.json')
  })

  it('importEngine 会拒绝不满足编辑器运行时版本门禁的引擎', async () => {
    readEngineManifestMock.mockResolvedValue({
      status: 'ok',
      manifest: {
        schemaVersion: '1.0.0',
        id: 'open-webgal.webgal',
        name: 'WebGAL',
        version: '4.6.0',
        engineType: 'official',
        webgalVersion: '4.6.0',
      },
    })
    validateDirectoryStructureMock.mockResolvedValue(true)

    await expect(engineManager.importEngine(AbsPath.from('/downloads/webgal'))).rejects.toMatchObject({
      code: 'ENGINE_EDITOR_INCOMPATIBLE',
      details: {
        issue: 'versionTooOld',
        reason: 'ENGINE_EDITOR_INCOMPATIBLE',
      },
    })

    expect(addMock).not.toHaveBeenCalled()
    expect(copyDirectoryWithProgressMock).not.toHaveBeenCalled()
  })

  it('importEngine 会拒绝 webgalVersion 缺失或格式异常的引擎', async () => {
    readEngineManifestMock.mockResolvedValue({
      status: 'ok',
      manifest: {
        schemaVersion: '1.0.0',
        id: 'open-webgal.webgal',
        name: 'WebGAL',
        version: '4.6.2',
        engineType: 'official',
        webgalVersion: '4.6',
      },
    })
    validateDirectoryStructureMock.mockResolvedValue(true)

    await expect(engineManager.importEngine(AbsPath.from('/downloads/webgal'))).rejects.toMatchObject({
      code: 'ENGINE_EDITOR_INCOMPATIBLE',
      details: {
        issue: 'versionInvalid',
        reason: 'ENGINE_EDITOR_INCOMPATIBLE',
      },
    })

    expect(addMock).not.toHaveBeenCalled()
    expect(copyDirectoryWithProgressMock).not.toHaveBeenCalled()
  })

  it('importEngine 会拒绝 schemaVersion 不受支持的引擎', async () => {
    readEngineManifestMock.mockResolvedValue({
      status: 'unsupportedSchema',
      schemaVersion: '2.0.0',
      supportedMajor: 1,
    })
    validateDirectoryStructureMock.mockResolvedValue(true)

    await expect(engineManager.importEngine(AbsPath.from('/downloads/futureEngine'))).rejects.toMatchObject({
      code: 'INVALID_MANIFEST',
      details: {
        reason: 'UNSUPPORTED_SCHEMA',
        schemaVersion: '2.0.0',
        supportedMajor: 1,
      },
    })

    expect(addMock).not.toHaveBeenCalled()
    expect(copyDirectoryWithProgressMock).not.toHaveBeenCalled()
    expect(loggerWarnMock).toHaveBeenCalledWith(
      '[引擎导入] 引擎清单无效: 路径=/downloads/futureEngine, 原因=schemaVersion 2.0.0 不受支持，最高支持主版本 1',
    )
  })

  it('importEngine 会拒绝 manifest 解析失败的引擎', async () => {
    readEngineManifestMock.mockResolvedValue({
      status: 'invalid',
      reason: '缺少必填字段',
    })
    validateDirectoryStructureMock.mockResolvedValue(true)

    await expect(engineManager.importEngine(AbsPath.from('/downloads/brokenEngine'))).rejects.toEqual(
      new AppError('INVALID_MANIFEST', '缺少必填字段', {
        details: {
          reason: 'PARSE_FAILED',
          manifestReason: '缺少必填字段',
        },
      }),
    )

    expect(loggerWarnMock).toHaveBeenCalledWith('[引擎导入] 引擎清单无效: 路径=/downloads/brokenEngine, 原因=缺少必填字段')
  })

  it('importEngine 在同 engineId+version 已注册时幂等返回既有 ID', async () => {
    const existingEngine = createTestEngine({
      id: 'engine-existing-by-ref',
      name: 'WebGAL',
      version: '4.6.2',
    })
    readEngineManifestMock.mockResolvedValue({
      status: 'ok',
      manifest: {
        schemaVersion: '1.0.0',
        id: 'open-webgal.webgal',
        name: 'WebGAL',
        version: '4.6.2',
        engineType: 'official',
        webgalVersion: '4.6.2',
      },
    })
    validateDirectoryStructureMock.mockResolvedValue(true)
    engineWhereMock.mockImplementation((index: string) => ({
      equals: (value: unknown) => ({
        first: async () => {
          if (index !== '[engineId+version]' || !Array.isArray(value)) {
            return
          }

          const [engineId, version] = value
          return engineId === 'open-webgal.webgal' && version === '4.6.2'
            ? existingEngine
            : undefined
        },
      }),
    }))

    await expect(engineManager.importEngine(AbsPath.from('/downloads/webgal'))).resolves.toEqual({
      id: 'engine-existing-by-ref',
      alreadyRegistered: true,
    })

    expect(engineWhereMock).toHaveBeenNthCalledWith(1, 'pathLookupKey')
    expect(engineWhereMock).toHaveBeenNthCalledWith(2, '[engineId+version]')
    expect(addMock).not.toHaveBeenCalled()
    expect(copyDirectoryWithProgressMock).not.toHaveBeenCalled()
  })

  it('importEngine 在源路径已注册时幂等返回既有 ID', async () => {
    engineWhereFirstMock.mockResolvedValue(createTestEngine({
      id: 'engine-existing',
      path: AbsPath.from('/downloads/webgal'),
    }))

    await expect(engineManager.importEngine(AbsPath.from('/downloads/webgal'))).resolves.toEqual({ id: 'engine-existing', alreadyRegistered: true })

    expect(addMock).not.toHaveBeenCalled()
    expect(copyDirectoryWithProgressMock).not.toHaveBeenCalled()
  })

  it('engine 身份键优先使用 engineId + version', () => {
    expect(engineManager.identityKeyOf({
      path: AbsPath.from('/downloads/webgal'),
      engineId: 'open-webgal.webgal',
      version: '4.5.0',
    })).toBe('open-webgal.webgal:4.5.0')
  })

  it('engine 身份键在缺少版本时回退到路径规范化结果', () => {
    expect(engineManager.identityKeyOf({
      path: AbsPath.from('/Downloads/WebGAL/'),
      engineId: 'open-webgal.webgal',
    })).toBe('/downloads/webgal')
  })

  it('importEngine 在目标目录已存在但无 DB 记录时抛出 TARGET_CONFLICT', async () => {
    readEngineManifestMock.mockResolvedValue({
      status: 'ok',
      manifest: {
        schemaVersion: '1.0.0',
        id: 'open-webgal.webgal',
        name: 'WebGAL',
        version: '4.6.2',
        engineType: 'official',
        webgalVersion: '4.6.2',
      },
    })
    validateDirectoryStructureMock.mockResolvedValue(true)
    existsMock.mockImplementation(async (path: string) => path === '/engines/WebGAL/4.6.2')

    await expect(engineManager.importEngine(AbsPath.from('/downloads/webgal'))).rejects.toEqual(
      new AppError('TARGET_CONFLICT', '目标引擎目录已存在，请先清理后重试'),
    )
  })

  it('inspectEngine 在 favicon 缺失时只产 warning', async () => {
    readEngineManifestMock.mockResolvedValue({
      status: 'ok',
      manifest: {
        schemaVersion: '1.0.0',
        id: 'open-webgal.webgal',
        name: 'WebGAL',
        version: '4.5.0',
        engineType: 'official',
        webgalVersion: '4.5.0',
      },
    })
    validateDirectoryStructureMock.mockResolvedValue(true)
    existsMock.mockImplementation(async (path: string) => path !== '/source/icons/favicon.ico')

    await expect(engineManager.inspectEngine(AbsPath.from('/source'))).resolves.toMatchObject({
      availability: 'available',
      warnings: [{ code: 'missing-favicon' }],
    })
  })

  it('引擎 manifest 显式声明支持 Live2D 时跳过运行时文件检查', async () => {
    readEngineManifestMock.mockResolvedValue({
      status: 'ok',
      manifest: {
        schemaVersion: '1.0.0',
        id: 'open-webgal.webgal',
        name: 'WebGAL',
        version: '4.5.0',
        engineType: 'official',
        webgalVersion: '4.5.0',
        live2dSupport: true,
      },
    })
    validateDirectoryStructureMock.mockResolvedValue(true)
    existsMock.mockImplementation(async (path: string) => {
      if (path === '/source' || path === '/source/icons/favicon.ico') {
        return true
      }
      throw new Error(`unexpected Live2D file check: ${path}`)
    })

    await expect(engineManager.inspectEngine(AbsPath.from('/source'))).resolves.toMatchObject({
      availability: 'available',
      payload: { metadata: { live2dSupport: true } },
    })
  })

  it.each([false, undefined] as const)('manifest live2dSupport 为 %s 时根据两个运行时文件判断可用性', async (declaredSupport) => {
    const manifest = {
      schemaVersion: '1.0.0',
      id: 'open-webgal.webgal',
      name: 'WebGAL',
      version: '4.5.0',
      engineType: 'official',
      webgalVersion: '4.5.0',
      ...(declaredSupport === undefined ? {} : { live2dSupport: declaredSupport }),
    }
    readEngineManifestMock.mockResolvedValue({
      status: 'ok',
      manifest,
    })
    validateDirectoryStructureMock.mockResolvedValue(true)
    existsMock.mockImplementation(async (path: string) => path !== '/source/lib/live2dcubismcore.min.js')

    await expect(engineManager.inspectEngine(AbsPath.from('/source'))).resolves.toMatchObject({
      availability: 'available',
      payload: { metadata: { live2dSupport: false } },
    })
    expect(existsMock).toHaveBeenCalledWith('/source/lib/live2d.min.js')
    expect(existsMock).toHaveBeenCalledWith('/source/lib/live2dcubismcore.min.js')
  })

  it('批量重检会同步用户直接修改后的 Live2D 文件状态', async () => {
    const engine = createTestEngine({
      id: 'engine-1',
      path: AbsPath.from('/engines/WebGAL/4.5.0'),
      metadata: { live2dSupport: true },
      status: 'created',
    })
    enginesToArrayMock.mockResolvedValue([engine])
    existsMock.mockImplementation(async (path: string) => path === '/engines/WebGAL/4.5.0')
    validateDirectoryStructureMock.mockResolvedValue(true)
    readEngineManifestMock.mockResolvedValue({
      status: 'ok',
      manifest: {
        schemaVersion: '1.0.0',
        id: 'open-webgal.webgal',
        name: 'WebGAL',
        version: '4.5.0',
        engineType: 'official',
        webgalVersion: '4.5.0',
        live2dSupport: false,
      },
    })

    await engineManager.validateAllEngines()

    expect(enginesUpdateMock).toHaveBeenCalledWith('engine-1', expect.objectContaining({
      metadata: { ...engine.metadata, live2dSupport: false },
    }))
  })

  it('inspectEngine 检查 manifest 中自定义 icon 路径', async () => {
    readEngineManifestMock.mockResolvedValue({
      status: 'ok',
      manifest: {
        schemaVersion: '1.0.0',
        id: 'open-webgal.webgal',
        name: 'WebGAL',
        version: '4.5.0',
        engineType: 'official',
        webgalVersion: '4.5.0',
        icon: 'assets/custom.png',
      },
    })
    validateDirectoryStructureMock.mockResolvedValue(true)
    // 默认 favicon 路径存在但自定义 icon 不存在，应仍然产生 warning
    existsMock.mockImplementation(async (path: string) => path !== '/source/assets/custom.png')

    await expect(engineManager.inspectEngine(AbsPath.from('/source'))).resolves.toMatchObject({
      availability: 'available',
      warnings: [{ code: 'missing-favicon' }],
    })
  })

  it('validateAllEngines 会把失效目录标记为 missing availability', async () => {
    enginesToArrayMock.mockResolvedValue([
      createTestEngine({
        id: 'engine-1',
        path: AbsPath.from('/engines/webgal'),
        status: 'created',
      }),
    ])
    existsMock.mockResolvedValue(false)
    validateDirectoryStructureMock.mockResolvedValue(false)

    await engineManager.validateAllEngines()

    expect(enginesUpdateMock).toHaveBeenCalledWith('engine-1', { availability: 'missing' })
  })

  it('validateAllEngines 在 manifest 无效时标记为 broken availability', async () => {
    enginesToArrayMock.mockResolvedValue([
      createTestEngine({
        id: 'engine-1',
        path: AbsPath.from('/engines/WebGAL/4.5.0'),
        status: 'created',
      }),
    ])
    existsMock.mockResolvedValue(true)
    validateDirectoryStructureMock.mockResolvedValue(true)
    readEngineManifestMock.mockResolvedValue({ status: 'missing' })

    await engineManager.validateAllEngines()

    expect(enginesUpdateMock).toHaveBeenCalledWith('engine-1', { availability: 'broken' })
  })

  it('validateAllEngines 在目录结构有效时保持 available availability', async () => {
    enginesToArrayMock.mockResolvedValue([
      createTestEngine({
        id: 'engine-1',
        path: AbsPath.from('/engines/WebGAL/4.5.0'),
        metadata: { live2dSupport: true },
        previewAssets: {
          icon: { path: '/engines/WebGAL/4.5.0/icons/favicon.ico' },
        },
        status: 'created',
      }),
    ])
    existsMock.mockResolvedValue(true)
    validateDirectoryStructureMock.mockResolvedValue(true)
    readEngineManifestMock.mockResolvedValue({
      status: 'ok',
      manifest: {
        schemaVersion: '1.0.0',
        id: 'open-webgal.webgal',
        name: 'WebGAL',
        version: '4.5.0',
        engineType: 'official',
        webgalVersion: '4.5.0',
      },
    })

    await engineManager.validateAllEngines()

    expect(enginesUpdateMock).not.toHaveBeenCalled()
  })

  it('validateAllEngines 会把 managed import 遗留的 staging 图标路径修正为最终目录', async () => {
    enginesToArrayMock.mockResolvedValue([
      createTestEngine({
        id: 'engine-1',
        path: AbsPath.from('/engines/WebGAL/4.6.2'),
        metadata: { live2dSupport: true },
        previewAssets: {
          icon: { path: '/engines/.import-staging/session/icons/favicon.ico' },
        },
        status: 'created',
      }),
    ])
    existsMock.mockResolvedValue(true)
    validateDirectoryStructureMock.mockResolvedValue(true)
    readEngineManifestMock.mockResolvedValue({
      status: 'ok',
      manifest: {
        schemaVersion: '1.0.0',
        id: 'open-webgal.webgal',
        name: 'WebGAL',
        version: '4.6.2',
        engineType: 'official',
        webgalVersion: '4.6.2',
      },
    })

    await engineManager.validateAllEngines()

    expect(enginesUpdateMock).toHaveBeenCalledWith('engine-1', {
      previewAssets: {
        icon: {
          cacheVersion: expect.any(Number),
          path: '/engines/WebGAL/4.6.2/icons/favicon.ico',
        },
      },
    })
  })

  it('validateAllEngines 在结构有效但 schemaVersion 不受支持时标记为 broken', async () => {
    enginesToArrayMock.mockResolvedValue([
      createTestEngine({
        id: 'engine-1',
        path: AbsPath.from('/engines/WebGAL/4.5.0'),
        status: 'created',
      }),
    ])
    existsMock.mockResolvedValue(true)
    validateDirectoryStructureMock.mockResolvedValue(true)
    readEngineManifestMock.mockResolvedValue({
      status: 'unsupportedSchema',
      schemaVersion: '2.0.0',
      supportedMajor: 1,
    })

    await engineManager.validateAllEngines()

    expect(enginesUpdateMock).toHaveBeenCalledWith('engine-1', { availability: 'broken' })
  })

  it('validateAllEngines 遇到多个 manifest 结构性问题时会返回失败摘要', async () => {
    enginesToArrayMock.mockResolvedValue([
      createTestEngine({
        id: 'engine-1',
        path: AbsPath.from('/engines/first'),
        status: 'created',
      }),
      createTestEngine({
        id: 'engine-2',
        path: AbsPath.from('/engines/second'),
        status: 'created',
      }),
    ])
    existsMock.mockResolvedValue(true)
    validateDirectoryStructureMock.mockResolvedValue(true)
    readEngineManifestMock.mockImplementation(async (path: AbsPath) => {
      if (path === '/engines/first') {
        return { reason: '缺少必填字段', status: 'invalid' }
      }
      return {
        schemaVersion: '2.0.0',
        status: 'unsupportedSchema',
        supportedMajor: 1,
      }
    })

    await expect(engineManager.validateAllEngines()).resolves.toEqual({
      failed: 2,
      failures: [
        { error: '缺少必填字段', path: '/engines/first' },
        { error: 'schemaVersion 2.0.0 不受支持，最高支持主版本 1', path: '/engines/second' },
      ],
      total: 2,
    })

    expect(enginesUpdateMock).toHaveBeenCalledWith('engine-1', { availability: 'broken' })
    expect(enginesUpdateMock).toHaveBeenCalledWith('engine-2', { availability: 'broken' })
  })

  it('validateAllEngines 遇到多个校验异常时会返回失败摘要', async () => {
    enginesToArrayMock.mockResolvedValue([
      createTestEngine({
        id: 'engine-1',
        path: AbsPath.from('/engines/first'),
        status: 'created',
      }),
      createTestEngine({
        id: 'engine-2',
        path: AbsPath.from('/engines/second'),
        status: 'created',
      }),
    ])
    existsMock.mockImplementation(async (path: string) => {
      if (path === '/engines/first') {
        throw new Error('disk unavailable')
      }
      throw new Error('permission denied')
    })

    await expect(engineManager.validateAllEngines()).resolves.toEqual({
      failed: 2,
      failures: [
        { error: 'Error: disk unavailable', path: '/engines/first' },
        { error: 'Error: permission denied', path: '/engines/second' },
      ],
      total: 2,
    })
  })

  it('uninstallEngine 会阻止删除仍有关联游戏的引擎', async () => {
    findGamesToArrayMock.mockResolvedValue([
      createTestGame({
        metadata: { name: 'Demo Game' },
      }),
    ])

    await expect(engineManager.uninstallEngine(createTestEngine())).rejects.toEqual(
      new AppError('IO_ERROR', '无法删除引擎，以下游戏正在使用此引擎：Demo Game'),
    )
  })

  it('canDeleteEngine 会返回关联游戏列表', async () => {
    const associatedGame = createTestGame({
      id: 'game-1',
      metadata: { name: 'Demo Game' },
    })
    findGamesToArrayMock.mockResolvedValue([associatedGame])

    await expect(engineManager.canDeleteEngine('engine-1')).resolves.toEqual({
      canDelete: false,
      associatedGames: [associatedGame],
      reason: 'ENGINE_HAS_ASSOCIATED_GAMES',
    })
  })

  it('canDeleteEngine 在没有关联游戏时允许删除', async () => {
    findGamesToArrayMock.mockResolvedValue([])

    await expect(engineManager.canDeleteEngine('engine-1')).resolves.toEqual({
      canDelete: true,
    })
  })

  it('canDeleteEngine 会阻止删除被其他游戏模板绑定的引擎', async () => {
    const boundGame = createTestGame({
      id: 'game-2',
      metadata: { name: 'Bound Game' },
    })
    engineGetMock.mockResolvedValue(createTestEngine({
      engineId: 'open-webgal.webgal',
      id: 'engine-1',
      version: '4.5.0',
    }))
    gamesToArrayMock.mockResolvedValue([boundGame])
    readProjectConfigMock.mockResolvedValue({
      version: 1,
      engine: { id: 'other.engine', version: '4.6.0' },
      template: {
        engine: { id: 'open-webgal.webgal', version: '4.5.0' },
        kind: 'engineBuiltin',
      },
    })

    await expect(engineManager.canDeleteEngine('engine-1')).resolves.toEqual({
      canDelete: false,
      associatedGames: [boundGame],
      reason: 'ENGINE_HAS_ASSOCIATED_GAMES',
    })
  })

  it('canDeleteEngine 会阻止删除被其他游戏项目配置引用的引擎', async () => {
    const boundGame = createTestGame({
      id: 'game-2',
      metadata: { name: 'Bound Game' },
    })
    engineGetMock.mockResolvedValue(createTestEngine({
      engineId: 'open-webgal.webgal',
      id: 'engine-1',
      version: '4.5.0',
    }))
    gamesToArrayMock.mockResolvedValue([boundGame])
    readProjectConfigMock.mockResolvedValue({
      version: 1,
      engine: { id: 'open-webgal.webgal', version: '4.5.0' },
    })

    await expect(engineManager.canDeleteEngine('engine-1')).resolves.toEqual({
      canDelete: false,
      associatedGames: [boundGame],
      reason: 'ENGINE_HAS_ASSOCIATED_GAMES',
    })
  })

  it('canDeleteEngine 不会因为其他版本的引用而误伤', async () => {
    engineGetMock.mockResolvedValue(createTestEngine({
      engineId: 'open-webgal.webgal',
      id: 'engine-1',
      version: '4.5.0',
    }))
    gamesToArrayMock.mockResolvedValue([createTestGame({ id: 'game-2' })])
    readProjectConfigMock.mockResolvedValue({
      version: 1,
      template: {
        engine: { id: 'open-webgal.webgal', version: '4.4.0' },
        kind: 'engineBuiltin',
      },
    })

    await expect(engineManager.canDeleteEngine('engine-1')).resolves.toEqual({
      canDelete: true,
    })
  })

  it('canDeleteEngine 在项目配置读取失败时阻止删除', async () => {
    const brokenGame = createTestGame({
      id: 'game-2',
      metadata: { name: 'Broken Game' },
    })
    engineGetMock.mockResolvedValue(createTestEngine({
      engineId: 'open-webgal.webgal',
      id: 'engine-1',
      version: '4.5.0',
    }))
    gamesToArrayMock.mockResolvedValue([brokenGame])
    readProjectConfigMock.mockRejectedValue(new Error('config unreadable'))

    await expect(engineManager.canDeleteEngine('engine-1')).resolves.toEqual({
      canDelete: false,
      reason: 'ENGINE_REFERENCE_CHECK_FAILED',
      uncheckedGames: [brokenGame],
    })
  })

  it('canDeleteEngineGroup 会汇总整组关联游戏', async () => {
    const stable = createTestEngine({
      id: 'engine-1',
      engineId: 'open-webgal.webgal',
      name: 'WebGAL',
      path: AbsPath.from('/engines/WebGAL/4.5.0'),
      version: '4.5.0',
    })
    const legacy = createTestEngine({
      id: 'engine-2',
      engineId: 'open-webgal.webgal',
      name: 'WebGAL',
      path: AbsPath.from('/engines/WebGAL/4.4.0'),
      version: '4.4.0',
    })
    const associatedGame = createTestGame({
      id: 'game-1',
      metadata: { name: 'Demo Game' },
    })

    engineWhereToArrayMock.mockResolvedValue([stable, legacy])
    findGamesToArrayMock
      .mockResolvedValueOnce([associatedGame])
      .mockResolvedValueOnce([])

    await expect(engineManager.canDeleteEngineGroup('open-webgal.webgal')).resolves.toEqual({
      canDelete: false,
      associatedGames: [associatedGame],
      reason: 'ENGINE_HAS_ASSOCIATED_GAMES',
    })

    expect(engineWhereMock).toHaveBeenCalledWith('engineId')
    expect(engineWhereEqualsMock).toHaveBeenCalledWith('open-webgal.webgal')
  })

  it('canDeleteEngineGroup 会按 engineId 阻止任意版本的模板绑定', async () => {
    const boundGame = createTestGame({
      id: 'game-2',
      metadata: { name: 'Bound Game' },
    })
    engineWhereToArrayMock.mockResolvedValue([
      createTestEngine({ engineId: 'open-webgal.webgal', id: 'engine-1', version: '4.5.0' }),
    ])
    gamesToArrayMock.mockResolvedValue([boundGame])
    readProjectConfigMock.mockResolvedValue({
      version: 1,
      template: {
        engine: { id: 'open-webgal.webgal', version: '4.4.0' },
        kind: 'engineBuiltin',
      },
    })

    await expect(engineManager.canDeleteEngineGroup('open-webgal.webgal')).resolves.toEqual({
      canDelete: false,
      associatedGames: [boundGame],
      reason: 'ENGINE_HAS_ASSOCIATED_GAMES',
    })
  })

  it('uninstallEngine 会阻止删除仅被模板绑定引用的引擎', async () => {
    const engine = createTestEngine({
      engineId: 'open-webgal.webgal',
      id: 'engine-1',
      version: '4.5.0',
    })
    engineGetMock.mockResolvedValue(engine)
    gamesToArrayMock.mockResolvedValue([
      createTestGame({ id: 'game-2', metadata: { name: 'Bound Game' } }),
    ])
    readProjectConfigMock.mockResolvedValue({
      version: 1,
      template: {
        engine: { id: 'open-webgal.webgal', version: '4.5.0' },
        kind: 'engineBuiltin',
      },
    })
    enginesDeleteMock.mockResolvedValue(undefined)

    await expect(engineManager.uninstallEngine(engine)).rejects.toEqual(
      new AppError('IO_ERROR', '无法删除引擎，以下游戏正在使用此引擎：Bound Game'),
    )
    expect(enginesDeleteMock).not.toHaveBeenCalled()
  })

  it('uninstallEngine 会删除托管目录和数据库记录', async () => {
    enginesDeleteMock.mockResolvedValue(undefined)

    await engineManager.uninstallEngine(createTestEngine())

    expect(deleteFileMock).toHaveBeenCalledWith('/engines/default', false)
    expect(enginesDeleteMock).toHaveBeenCalledWith('engine-1')
  })

  it('uninstallEngine 在删除托管目录失败时仍会移除数据库记录', async () => {
    enginesDeleteMock.mockResolvedValue(undefined)
    deleteFileMock.mockRejectedValueOnce(new Error('path missing'))

    await expect(engineManager.uninstallEngine(createTestEngine())).resolves.toBeUndefined()

    expect(deleteFileMock).toHaveBeenCalledWith('/engines/default', false)
    expect(enginesDeleteMock).toHaveBeenCalledWith('engine-1')
  })

  it('uninstallEngineGroup 会删除整组版本并清理记录', async () => {
    enginesDeleteMock.mockResolvedValue(undefined)
    engineWhereToArrayMock.mockResolvedValue([
      createTestEngine({
        id: 'engine-1',
        name: 'WebGAL',
        path: AbsPath.from('/engines/WebGAL/4.5.0'),
        version: '4.5.0',
      }),
      createTestEngine({
        id: 'engine-2',
        name: 'WebGAL',
        path: AbsPath.from('/engines/WebGAL/4.4.0'),
        version: '4.4.0',
      }),
    ])

    await engineManager.uninstallEngineGroup('open-webgal.webgal')

    expect(deleteFileMock).toHaveBeenNthCalledWith(1, '/engines/WebGAL/4.5.0', false)
    expect(deleteFileMock).toHaveBeenNthCalledWith(2, '/engines/WebGAL/4.4.0', false)
    expect(enginesDeleteMock).toHaveBeenNthCalledWith(1, 'engine-1')
    expect(enginesDeleteMock).toHaveBeenNthCalledWith(2, 'engine-2')
  })

  it('uninstallEngine 在 Android 上永久删除托管目录', async () => {
    platformMock.mockReturnValue('android')
    enginesDeleteMock.mockResolvedValue(undefined)

    await engineManager.uninstallEngine(createTestEngine())

    expect(deleteFileMock).toHaveBeenCalledWith('/engines/default', true)
    expect(enginesDeleteMock).toHaveBeenCalledWith('engine-1')
  })

  it('uninstallEngineGroup 在 Android 上永久删除所有版本', async () => {
    platformMock.mockReturnValue('android')
    enginesDeleteMock.mockResolvedValue(undefined)
    engineWhereToArrayMock.mockResolvedValue([
      createTestEngine({
        id: 'engine-1',
        name: 'WebGAL',
        path: AbsPath.from('/engines/WebGAL/4.5.0'),
        version: '4.5.0',
      }),
      createTestEngine({
        id: 'engine-2',
        name: 'WebGAL',
        path: AbsPath.from('/engines/WebGAL/4.4.0'),
        version: '4.4.0',
      }),
    ])

    await engineManager.uninstallEngineGroup('open-webgal.webgal')

    expect(deleteFileMock).toHaveBeenNthCalledWith(1, '/engines/WebGAL/4.5.0', true)
    expect(deleteFileMock).toHaveBeenNthCalledWith(2, '/engines/WebGAL/4.4.0', true)
    expect(enginesDeleteMock).toHaveBeenNthCalledWith(1, 'engine-1')
    expect(enginesDeleteMock).toHaveBeenNthCalledWith(2, 'engine-2')
  })

  it('uninstallEngine 会在 broken availability 状态下仅移除数据库记录', async () => {
    enginesDeleteMock.mockResolvedValue(undefined)

    await engineManager.uninstallEngine(createTestEngine({
      availability: 'broken',
    }))

    expect(deleteFileMock).not.toHaveBeenCalled()
    expect(enginesDeleteMock).toHaveBeenCalledWith('engine-1')
  })
})
