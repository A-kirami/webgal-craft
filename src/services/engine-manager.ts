import { appCacheDir } from '@tauri-apps/api/path'
import { exists } from '@tauri-apps/plugin-fs'
import sanitize from 'sanitize-filename'

import { engineCmds } from '~/commands/engine'
import { fsCmds } from '~/commands/fs'
import { projectConfigCmds } from '~/commands/project-config'
import { db } from '~/database/db'
import { Engine, Game } from '~/database/model'
import { OFFICIAL_WEBGAL_ENGINE_NAME } from '~/domain/engine/official-release'
import { isWebgalEditorRuntimeCompatible, normalizeWebgalRuntimeVersion } from '~/domain/engine/runtime-capabilities'
import { AbsPath, RelPath } from '~/domain/path'
import { engineIconPath } from '~/services/platform/app-paths'
import { fromExternalAbsPath } from '~/services/platform/path-boundary'
import { isDesktopRuntime } from '~/services/platform/runtime'
import {
  classifyAvailability,
  createWarning,
  normalizeImportPath,
  ResourceAvailability,
  ResourceHealthResult,
  ResourceWarning,
} from '~/services/resource-health'
import { toLookupPathKey } from '~/services/resource-path/lookup'
import {
  createResourceValidationFailure,
  createResourceValidationSummary,
  logResourceValidationSummary,
} from '~/services/resource-validation-summary'
import { EngineMetadata, EnginePreviewAssets } from '~/services/types'
import { useGeneralSettingsStore } from '~/stores/general-settings'
import { useManagedImportStore } from '~/stores/managed-import'
import { useResourceStore } from '~/stores/resource'
import { useRuntimeTaskStore } from '~/stores/runtime-task'
import { useStorageSettingsStore } from '~/stores/storage-settings'
import { EngineManifest, EngineManifestResult } from '~/types/engine'
import { AppError } from '~/types/errors'
import { EngineRef } from '~/types/project-config'

import type { OfficialEngineRelease } from '~/domain/engine/official-release'
import type {
  ResourceValidationFailure,
  ResourceValidationSummary,
} from '~/services/resource-validation-summary'
import type {
  PreparedManagedImport,
  PrepareManagedImportResult,
} from '~/types/managed-import'

interface EngineSnapshot {
  engineId: string
  metadata: EngineMetadata
  name: string
  previewAssets: EnginePreviewAssets
  version?: string
}

export type PreparedEngineManagedImport = PreparedManagedImport<EngineSnapshot>

interface RegisterEngineOptions extends EngineSnapshot {
  status?: Engine['status']
}

interface DeleteEngineCheckResult {
  associatedGames?: Game[]
  canDelete: boolean
  reason?: 'ENGINE_HAS_ASSOCIATED_GAMES' | 'ENGINE_REFERENCE_CHECK_FAILED'
  uncheckedGames?: Game[]
}

const LIVE2D_RUNTIME_FILES = [
  RelPath.from('lib/live2d.min.js'),
  RelPath.from('lib/live2dcubismcore.min.js'),
]

export type EngineEditorCompatibilityIssue =
  | 'unavailable'
  | 'versionInvalid'
  | 'versionTooOld'

export type EngineEditorCompatibility =
  | { compatible: true }
  | { compatible: false, issue: EngineEditorCompatibilityIssue }

function sanitizeEnginePathSegment(value: string, fieldName: '引擎名称' | '引擎版本'): string {
  const sanitized = sanitize(value ?? '', { replacement: '_' }).trim()
  if (!sanitized) {
    throw new AppError('IO_ERROR', `${fieldName}无效`)
  }

  return sanitized
}

async function resolveLive2dSupport(
  enginePath: AbsPath,
  declaredSupport: boolean | undefined,
): Promise<boolean> {
  if (declaredSupport === true) {
    return true
  }

  const runtimeFilesExist = await Promise.all(
    LIVE2D_RUNTIME_FILES.map(file => exists(AbsPath.join(enginePath, file))),
  )
  return runtimeFilesExist.every(Boolean)
}

async function buildEngineMetadata(enginePath: AbsPath, manifest: EngineManifest): Promise<EngineMetadata> {
  const live2dSupport = await resolveLive2dSupport(enginePath, manifest.live2dSupport)

  return {
    type: manifest.engineType as EngineMetadata['type'],
    webgalVersion: manifest.webgalVersion,
    description: manifest.description ?? '',
    descriptions: manifest.descriptions,
    maintainer: manifest.maintainer,
    license: manifest.license,
    icon: manifest.icon ?? 'icons/favicon.ico',
    urls: manifest.urls,
    live2dSupport,
    spineSupport: manifest.spineSupport,
  }
}

async function resolveEngineIconPreviewPath(
  enginePath: AbsPath,
  metadata: EngineMetadata,
): Promise<string> {
  if (!metadata.icon || metadata.icon === 'icons/favicon.ico') {
    return engineIconPath(enginePath)
  }

  return AbsPath.join(enginePath, RelPath.from(metadata.icon))
}

async function classifyEngine(enginePath: AbsPath): Promise<EngineManifestResult> {
  return engineCmds.readEngineManifest(enginePath)
}

async function buildEngineSnapshot(enginePath: AbsPath, manifest: EngineManifest): Promise<EngineSnapshot> {
  const metadata = await buildEngineMetadata(enginePath, manifest)

  return {
    engineId: manifest.id,
    name: manifest.name,
    version: manifest.version,
    metadata,
    previewAssets: {
      icon: {
        path: await resolveEngineIconPreviewPath(enginePath, metadata),
      },
    },
  }
}

async function resolveEngineSnapshot(enginePath: AbsPath): Promise<EngineSnapshot> {
  const result = await classifyEngine(enginePath)
  if (result.status !== 'ok') {
    throw new AppError('IO_ERROR', '引擎缺少有效的 webgal-engine.json')
  }

  return buildEngineSnapshot(enginePath, result.manifest)
}

function withEnginePreviewCacheVersion(
  previewAssets: EnginePreviewAssets,
  cacheVersion: number = Date.now(),
): EnginePreviewAssets {
  return {
    icon: {
      ...previewAssets.icon,
      cacheVersion,
    },
  }
}

function resolveManagedEngineRelativePath(engine: Pick<EngineSnapshot, 'engineId' | 'name' | 'version'>): RelPath {
  const nameSegment = sanitizeEnginePathSegment(engine.name, '引擎名称')
  const versionSegment = sanitizeEnginePathSegment(engine.version ?? engine.engineId, '引擎版本')
  return RelPath.append(RelPath.append(RelPath.empty(), nameSegment), versionSegment)
}

async function resolveManagedEnginePath(engine: Pick<EngineSnapshot, 'engineId' | 'name' | 'version'>): Promise<AbsPath> {
  const storageSettingsStore = useStorageSettingsStore()
  return AbsPath.join(
    AbsPath.from(storageSettingsStore.engineSavePath),
    resolveManagedEngineRelativePath(engine),
  )
}

export function isEngineUsable(engine: Pick<Engine, 'status' | 'availability'>): boolean {
  return engine.status === 'created' && engine.availability === 'available'
}

export function evaluateEngineEditorCompatibility(
  engine: Pick<Engine, 'status' | 'availability' | 'metadata'>,
): EngineEditorCompatibility {
  if (!isEngineUsable(engine)) {
    return { compatible: false, issue: 'unavailable' }
  }

  const webgalVersion = normalizeWebgalRuntimeVersion(engine.metadata.webgalVersion)
  if (!webgalVersion) {
    return { compatible: false, issue: 'versionInvalid' }
  }

  if (!isWebgalEditorRuntimeCompatible(webgalVersion)) {
    return { compatible: false, issue: 'versionTooOld' }
  }

  return { compatible: true }
}

export function isEngineEditorCompatible(engine: Pick<Engine, 'status' | 'availability' | 'metadata'>): boolean {
  return evaluateEngineEditorCompatibility(engine).compatible
}

export function assertEngineEditorCompatible(engine: Pick<Engine, 'status' | 'availability' | 'metadata'>): void {
  const compatibility = evaluateEngineEditorCompatibility(engine)
  if (compatibility.compatible) {
    return
  }

  throw new AppError('ENGINE_EDITOR_INCOMPATIBLE', '引擎不能作为 WebGAL Craft 编辑器运行时', {
    details: {
      reason: 'ENGINE_EDITOR_INCOMPATIBLE',
      issue: compatibility.issue,
    },
  })
}

async function validateEngine(enginePath: AbsPath): Promise<boolean> {
  return fsCmds.validateDirectoryStructure(
    enginePath,
    ['game/template'],
    ['index.html', 'game/config.txt'],
  )
}

async function getEnginePreviewAssets(enginePath: AbsPath): Promise<EnginePreviewAssets> {
  const snapshot = await resolveEngineSnapshot(enginePath)
  return snapshot.previewAssets
}

async function getEngineSnapshot(enginePath: AbsPath): Promise<Pick<Engine, 'engineId' | 'name' | 'version' | 'metadata' | 'previewAssets'>> {
  const snapshot = await resolveEngineSnapshot(enginePath)

  return {
    engineId: snapshot.engineId,
    name: snapshot.name,
    version: snapshot.version,
    metadata: snapshot.metadata,
    previewAssets: withEnginePreviewCacheVersion(snapshot.previewAssets),
  }
}

async function registerEngine(
  enginePath: AbsPath,
  options: RegisterEngineOptions,
): Promise<string> {
  const previewAssets = withEnginePreviewCacheVersion(options.previewAssets)

  return db.engines.add({
    id: crypto.randomUUID(),
    path: enginePath,
    pathLookupKey: toLookupPathKey(enginePath),
    engineId: options.engineId,
    name: options.name,
    version: options.version,
    createdAt: Date.now(),
    status: options.status ?? 'created',
    availability: 'available',
    metadata: options.metadata,
    previewAssets,
  })
}

async function findEngineByRef(engineRef: EngineRef): Promise<Engine | undefined> {
  if (engineRef.version === undefined) {
    return undefined
  }

  return db.engines
    .where('[engineId+version]')
    .equals([engineRef.id, engineRef.version])
    .first()
}

async function findAssociatedGames(engineDbId: string) {
  return db.games.where('engineId').equals(engineDbId).toArray()
}

async function findEnginesByEngineId(engineId: string) {
  return db.engines.where('engineId').equals(engineId).toArray()
}

interface EngineReferenceInspection {
  associatedGame?: Game
  uncheckedGame?: Game
}

interface EngineReferenceBlockers {
  associatedGames: Game[]
  uncheckedGames: Game[]
}

/**
 * project.wgcp 里的 `engine` 字段与 `engineBuiltin` 模板绑定都按逻辑引用（engineId + version）
 * 记录引擎依赖，与 games.engineId（数据库主键）不同源：前者决定游戏用哪个引擎运行，
 * 后者决定游戏还能不能解析出模板层。删除引擎必须两者都查，否则会悄悄删掉游戏依赖的引擎。
 */
async function inspectGameEngineReferences(
  matchesEngineRef: (ref: EngineRef) => boolean,
  game: Game,
): Promise<EngineReferenceInspection> {
  try {
    const config = await projectConfigCmds.readProjectConfig(game.path)
    if (config.engine && matchesEngineRef(config.engine)) {
      return { associatedGame: game }
    }
    if (config.template?.kind === 'engineBuiltin' && matchesEngineRef(config.template.engine)) {
      return { associatedGame: game }
    }
  } catch (error) {
    // 与模板删除一致：读不出配置就无法确认引用关系，阻止删除以避免打断游戏
    logger.warn(`[引擎删除] 读取游戏项目配置失败，阻止删除以避免误删引用: ${game.path} - ${error}`)
    return { uncheckedGame: game }
  }

  return {}
}

async function findEngineReferenceBlockers(
  matchesEngineRef: (ref: EngineRef) => boolean,
): Promise<EngineReferenceBlockers> {
  const games = await db.games.toArray()
  const inspections = await Promise.all(games.map(game => inspectGameEngineReferences(matchesEngineRef, game)))

  return {
    associatedGames: inspections
      .map(inspection => inspection.associatedGame)
      .filter(game => game !== undefined),
    uncheckedGames: inspections
      .map(inspection => inspection.uncheckedGame)
      .filter(game => game !== undefined),
  }
}

/** 直接绑定与逻辑引用可能命中同一个游戏，按 id 去重 */
function uniqueGames(games: Game[]): Game[] {
  return [...new Map(games.map(game => [game.id, game])).values()]
}

async function canDeleteEngine(id: string): Promise<DeleteEngineCheckResult> {
  const engine = await db.engines.get(id)
  const boundGames = await findAssociatedGames(id)
  // 记录已不存在时无法确定逻辑引用，退回只检查直接绑定
  const references = engine
    ? await findEngineReferenceBlockers(ref => ref.id === engine.engineId && ref.version === engine.version)
    : { associatedGames: [], uncheckedGames: [] }

  return buildDeleteCheckResult([...boundGames, ...references.associatedGames], references.uncheckedGames)
}

async function canDeleteEngineGroup(engineId: string): Promise<DeleteEngineCheckResult> {
  const engines = await findEnginesByEngineId(engineId)
  const [gamesByEngine, references] = await Promise.all([
    Promise.all(engines.map(engine => findAssociatedGames(engine.id))),
    // 整组卸载会移除该 engineId 的所有版本，因此按 id 匹配即可
    findEngineReferenceBlockers(ref => ref.id === engineId),
  ])

  return buildDeleteCheckResult(
    [...gamesByEngine.flat(), ...references.associatedGames],
    references.uncheckedGames,
  )
}

function buildDeleteCheckResult(
  associatedGames: Game[],
  uncheckedGames: Game[],
): DeleteEngineCheckResult {
  const uniqueAssociatedGames = uniqueGames(associatedGames)
  if (uniqueAssociatedGames.length > 0) {
    return { canDelete: false, reason: 'ENGINE_HAS_ASSOCIATED_GAMES', associatedGames: uniqueAssociatedGames }
  }
  if (uncheckedGames.length > 0) {
    return { canDelete: false, reason: 'ENGINE_REFERENCE_CHECK_FAILED', uncheckedGames }
  }
  return { canDelete: true }
}

async function validateEngineRecordForBatch(engine: Engine): Promise<ResourceValidationFailure | undefined> {
  try {
    const pathExists = await exists(engine.path)
    const structureValid = pathExists ? await validateEngine(engine.path) : false
    const classification = structureValid ? await classifyEngine(engine.path) : undefined
    const nextAvailability: ResourceAvailability = classifyAvailability({
      pathExists,
      structureValid,
      semanticsValid: classification?.status === 'ok',
    })
    const patch: Partial<Pick<Engine, 'availability' | 'metadata' | 'previewAssets'>> = {}
    if (engine.availability !== nextAvailability) {
      patch.availability = nextAvailability
    }
    if (classification?.status === 'ok') {
      const metadata = await buildEngineMetadata(engine.path, classification.manifest)
      if (engine.metadata.live2dSupport !== metadata.live2dSupport) {
        patch.metadata = {
          ...engine.metadata,
          live2dSupport: metadata.live2dSupport,
        }
      }
      const expectedIconPath = await resolveEngineIconPreviewPath(engine.path, metadata)
      if (engine.previewAssets.icon.path !== expectedIconPath) {
        patch.previewAssets = withEnginePreviewCacheVersion({
          icon: { path: expectedIconPath },
        })
      }
    }
    if (Object.keys(patch).length > 0) {
      await db.engines.update(engine.id, patch)
    }
    const manifestIssue = describeEngineManifestValidationIssue(classification)
    return manifestIssue
      ? createResourceValidationFailure(engine.path, manifestIssue)
      : undefined
  } catch (error) {
    return createResourceValidationFailure(engine.path, error)
  }
}

function describeEngineManifestValidationIssue(classification: EngineManifestResult | undefined): string | undefined {
  if (!classification || classification.status === 'ok') {
    return
  }

  if (classification.status === 'missing') {
    return '缺少 webgal-engine.json'
  }

  if (classification.status === 'invalid') {
    return classification.reason
  }

  return `schemaVersion ${classification.schemaVersion} 不受支持，最高支持主版本 ${classification.supportedMajor}`
}

async function validateAllEngines(): Promise<ResourceValidationSummary> {
  const engines = await db.engines.toArray()
  const targets = engines
    .filter(engine => engine.status !== 'creating' && engine.status !== 'error')
  const validationResults = await Promise.all(targets.map(engine => validateEngineRecordForBatch(engine)))
  const failures = validationResults
    .filter((failure): failure is ResourceValidationFailure => failure !== undefined)
  const summary = createResourceValidationSummary(targets.length, failures)
  logResourceValidationSummary('引擎校验', summary)
  return summary
}

async function assertEngineImportable(enginePath: AbsPath): Promise<EngineSnapshot> {
  if (!(await validateEngine(enginePath))) {
    logger.warn(`[引擎导入] 无效的引擎文件夹: ${enginePath}`)
    throw new AppError('INVALID_STRUCTURE', '无效的引擎文件夹')
  }

  const classification = await classifyEngine(enginePath)
  const manifestIssue = describeEngineManifestValidationIssue(classification)
  if (manifestIssue) {
    logger.warn(`[引擎导入] 引擎清单无效: 路径=${enginePath}, 原因=${manifestIssue}`)
  }
  if (classification.status === 'unsupportedSchema') {
    throw new AppError(
      'INVALID_MANIFEST',
      `引擎清单 schemaVersion ${classification.schemaVersion} 不受支持，当前最高支持主版本 ${classification.supportedMajor}，请升级宿主或使用兼容的引擎`,
      {
        details: {
          reason: 'UNSUPPORTED_SCHEMA',
          schemaVersion: classification.schemaVersion,
          supportedMajor: classification.supportedMajor,
        },
      },
    )
  }
  if (classification.status === 'missing') {
    throw new AppError('INVALID_MANIFEST', '不支持导入旧版引擎，请导入包含该引擎的项目或使用受支持的引擎版本', {
      details: { reason: 'LEGACY_ENGINE' },
    })
  }
  if (classification.status === 'invalid') {
    throw new AppError('INVALID_MANIFEST', classification.reason, {
      details: {
        reason: 'PARSE_FAILED',
        manifestReason: classification.reason,
      },
    })
  }

  return buildEngineSnapshot(enginePath, classification.manifest)
}

async function copyAndFinalizeEngine(
  engineId: string,
  sourcePath: AbsPath,
  targetPath: AbsPath,
): Promise<void> {
  const resourceStore = useResourceStore()

  await fsCmds.copyDirectoryWithProgress(sourcePath, targetPath, (progress) => {
    resourceStore.updateProgress(engineId, progress)
  })

  resourceStore.finishProgress(engineId)
  await db.engines.update(engineId, {
    status: 'created',
    ...await getEngineSnapshot(targetPath),
  })
}

async function findEngineByLookupPath(path: AbsPath): Promise<Engine | undefined> {
  return db.engines.where('pathLookupKey').equals(toLookupPathKey(path)).first()
}

function identityKeyOf(
  input: { path: AbsPath, engineId?: string, version?: string },
): string {
  if (input.engineId && input.version) {
    return `${input.engineId}:${input.version}`
  }

  return toLookupPathKey(input.path)
}

async function collectEngineWarnings(
  enginePath: AbsPath,
  metadata: EngineMetadata,
): Promise<ResourceWarning[]> {
  const warnings: ResourceWarning[] = []
  const iconPath = await resolveEngineIconPreviewPath(enginePath, metadata)
  if (!(await exists(iconPath))) {
    warnings.push(createWarning('missing-favicon', '引擎 favicon 不存在'))
  }
  return warnings
}

async function inspectEngine(
  rawPath: AbsPath,
): Promise<ResourceHealthResult<EngineSnapshot>> {
  const { normalizedPath, lookupKey } = normalizeImportPath(rawPath)

  if (!(await exists(normalizedPath))) {
    return {
      availability: 'missing',
      warnings: [],
      blockingIssue: { code: 'DIR_NOT_FOUND', message: '引擎目录不存在' },
      normalizedPath,
      lookupKey,
    }
  }

  if (!(await validateEngine(normalizedPath))) {
    return {
      availability: 'broken',
      warnings: [],
      blockingIssue: { code: 'INVALID_STRUCTURE', message: '无效的引擎文件夹' },
      normalizedPath,
      lookupKey,
    }
  }

  const classification = await classifyEngine(normalizedPath)
  if (classification.status !== 'ok') {
    return {
      availability: 'broken',
      warnings: [],
      blockingIssue: classifyEngineToBlockingIssue(classification),
      normalizedPath,
      lookupKey,
    }
  }

  const snapshot = await buildEngineSnapshot(normalizedPath, classification.manifest)
  const warnings = await collectEngineWarnings(normalizedPath, snapshot.metadata)

  return {
    availability: 'available',
    warnings,
    payload: snapshot,
    normalizedPath,
    lookupKey,
  }
}

function classifyEngineToBlockingIssue(classification: EngineManifestResult) {
  if (classification.status === 'unsupportedSchema') {
    return {
      code: 'INVALID_MANIFEST' as const,
      message: `引擎清单 schemaVersion ${classification.schemaVersion} 不受支持`,
      details: {
        reason: 'UNSUPPORTED_SCHEMA',
        schemaVersion: classification.schemaVersion,
        supportedMajor: classification.supportedMajor,
      },
    }
  }
  if (classification.status === 'missing') {
    return {
      code: 'INVALID_MANIFEST' as const,
      message: '不支持导入旧版引擎',
      details: { reason: 'LEGACY_ENGINE' },
    }
  }
  if (classification.status === 'invalid') {
    return {
      code: 'INVALID_MANIFEST' as const,
      message: classification.reason,
      details: { reason: 'PARSE_FAILED', manifestReason: classification.reason },
    }
  }
  return { code: 'INVALID_MANIFEST' as const, message: '引擎清单无效' }
}

export interface ImportEngineResult {
  id: string
  alreadyRegistered: boolean
}

async function prepareManagedImport(
  stagingPath: AbsPath,
): Promise<PrepareManagedImportResult<EngineSnapshot>> {
  const { normalizedPath } = normalizeImportPath(stagingPath)
  const snapshot = await assertEngineImportable(normalizedPath)
  assertEngineEditorCompatible({
    status: 'created',
    availability: 'available',
    metadata: snapshot.metadata,
  })

  const existing = await findEngineByRef({
    id: snapshot.engineId,
    version: snapshot.version,
  })
  if (existing) {
    return { kind: 'duplicate', existingId: existing.id }
  }

  return {
    kind: 'ready',
    prepared: {
      finalRelativePath: resolveManagedEngineRelativePath(snapshot),
      plan: snapshot,
    },
  }
}

async function registerManagedImport(
  finalPath: AbsPath,
  prepared: PreparedEngineManagedImport,
): Promise<{ id: string }> {
  const { normalizedPath } = normalizeImportPath(finalPath)
  const plan = prepared.plan
  return {
    id: await registerEngine(normalizedPath, {
      ...plan,
      previewAssets: {
        icon: {
          ...plan.previewAssets.icon,
          path: await resolveEngineIconPreviewPath(normalizedPath, plan.metadata),
        },
      },
    }),
  }
}

async function importEngine(enginePath: AbsPath): Promise<ImportEngineResult> {
  const { normalizedPath, lookupKey: sourceLookupKey } = normalizeImportPath(enginePath)

  // 幂等：源路径已注册直接返回既有 ID
  const existingBySource = await findEngineByLookupPath(normalizedPath)
  if (existingBySource) {
    return { id: existingBySource.id, alreadyRegistered: true }
  }

  const snapshot = await assertEngineImportable(normalizedPath)
  assertEngineEditorCompatible({
    status: 'created',
    availability: 'available',
    metadata: snapshot.metadata,
  })

  // 幂等：同 engineId+version 的引擎已注册（首选场景：用户拖入源目录但 DB 里只有托管目标路径）
  const existingByRef = await findEngineByRef({
    id: snapshot.engineId,
    version: snapshot.version,
  })
  if (existingByRef) {
    return { id: existingByRef.id, alreadyRegistered: true }
  }

  const { normalizedPath: targetPath, lookupKey: targetLookupKey } = normalizeImportPath(
    await resolveManagedEnginePath(snapshot),
  )

  if (sourceLookupKey === targetLookupKey) {
    logger.info(
      `[引擎导入] 直接注册托管目录: 名称=${snapshot.name}, 引擎ID=${snapshot.engineId}, `
      + `版本=${snapshot.version ?? '未知'}, 路径=${normalizedPath}`,
    )
    return { id: await registerEngine(targetPath, snapshot), alreadyRegistered: false }
  }

  // 目标路径在文件系统中已存在但 DB 里无对应记录 → 冲突
  if (await exists(targetPath)) {
    throw new AppError('TARGET_CONFLICT', '目标引擎目录已存在，请先清理后重试')
  }

  logger.info(
    `[引擎导入] 开始: 名称=${snapshot.name}, 引擎ID=${snapshot.engineId}, `
    + `版本=${snapshot.version ?? '未知'}, 源=${normalizedPath}, 目标=${targetPath}`,
  )
  const engineId = await registerEngine(targetPath, {
    ...snapshot,
    status: 'creating',
  })
  useResourceStore().updateProgress(engineId, 0)
  const finishUpdateBlocker = useRuntimeTaskStore()
    .beginBlockingTask(`import-engine:${engineId}`)

  try {
    await copyAndFinalizeEngine(engineId, normalizedPath, targetPath)
    logger.info(
      `[引擎导入] 完成: ID=${engineId}, 名称=${snapshot.name}, 引擎ID=${snapshot.engineId}, `
      + `版本=${snapshot.version ?? '未知'}, 源=${normalizedPath}, 目标=${targetPath}`,
    )
    return { id: engineId, alreadyRegistered: false }
  } catch (error) {
    logger.error(
      `[引擎导入] 失败: ID=${engineId}, 名称=${snapshot.name}, 引擎ID=${snapshot.engineId}, `
      + `版本=${snapshot.version ?? '未知'}, 源=${normalizedPath}, 目标=${targetPath} - ${error}`,
    )
    useResourceStore().finishProgress(engineId)
    await db.engines.update(engineId, { status: 'error' }).catch((error_) => {
      logger.warn(`[引擎导入] 清理异常 - 更新状态失败: ID=${engineId}, 目标=${targetPath} - ${error_}`)
    })
    if (await exists(targetPath)) {
      await fsCmds.deleteFile(targetPath, true).catch((error_) => {
        logger.warn(`[引擎导入] 清理异常 - 删除目录失败: ID=${engineId}, 目标=${targetPath} - ${error_}`)
      })
    }
    throw error
  } finally {
    finishUpdateBlocker()
  }
}

export interface OfficialEngineInstallResult extends ImportEngineResult {
  release: OfficialEngineRelease
}

/** Rust 下载命令启动前收到的取消请求，按版本号记录 */
const officialEngineInstallCancelRequests = new Set<string>()

async function installOfficialEngine(version: string): Promise<OfficialEngineInstallResult> {
  const managedImportStore = useManagedImportStore()
  if (!managedImportStore.begin('engine', {
    kind: 'official-engine-install',
    engineName: OFFICIAL_WEBGAL_ENGINE_NAME,
    engineVersion: version,
  })) {
    throw new AppError('IO_ERROR', '已有目录导入正在进行', {
      details: { reason: 'IMPORT_BUSY' },
    })
  }

  let stagingPath: AbsPath | undefined
  try {
    const releases = await engineCmds.getOfficialEngineReleases()
    const release = releases.find(item => item.version === version)
    if (!release) {
      throw new AppError('IO_ERROR', '官方引擎版本已不可用，请刷新后重试', {
        details: { reason: 'OFFICIAL_ENGINE_VERSION_NOT_FOUND' },
      })
    }
    const existing = await findEngineByRef({
      id: release.engineId,
      version: release.version,
    })
    if (existing && isEngineUsable(existing)) {
      return { id: existing.id, alreadyRegistered: true, release }
    }
    if (existing) {
      throw new AppError('IO_ERROR', '该版本已有不可用记录，请先卸载后重试', {
        details: { reason: 'OFFICIAL_ENGINE_UNAVAILABLE' },
      })
    }

    stagingPath = AbsPath.join(
      fromExternalAbsPath(await appCacheDir()),
      RelPath.append(RelPath.from('official-engine-downloads'), sanitizeEnginePathSegment(release.version, '引擎版本')),
    )
    if (await exists(stagingPath)) {
      await fsCmds.deleteFile(stagingPath, true)
    }

    managedImportStore.updateProgress({
      sessionId: `official-engine-${release.version}`,
      resourceKind: 'engine',
      phase: 'downloading',
      copiedBytes: 0,
      copiedFiles: 0,
    })
    if (officialEngineInstallCancelRequests.has(release.version)) {
      throw new AppError('CANCELLED', '操作已取消')
    }
    const generalSettingsStore = useGeneralSettingsStore()
    await engineCmds.downloadOfficialEngine(release.version, stagingPath, (progress) => {
      managedImportStore.updateProgress({
        sessionId: `official-engine-${release.version}`,
        resourceKind: 'engine',
        phase: progress.phase,
        copiedBytes: progress.downloadedBytes,
        copiedFiles: progress.extractedFiles ?? 0,
        currentEntry: progress.entry,
        totalBytes: progress.totalBytes,
      })
    }, generalSettingsStore.officialEngineDownloadProxy)

    managedImportStore.updatePhase('validating')
    const imported = await importEngine(stagingPath)
    return { ...imported, release }
  } finally {
    officialEngineInstallCancelRequests.delete(version)
    try {
      if (stagingPath && await exists(stagingPath)) {
        await fsCmds.deleteFile(stagingPath, true)
      }
    } catch (error) {
      logger.warn(`[官方引擎] 清理下载目录失败: ${stagingPath} - ${error}`)
    }
    managedImportStore.finish()
  }
}

async function cancelOfficialEngineInstall(version: string): Promise<void> {
  // 先记录请求：若下载命令尚未启动，由 installOfficialEngine 启动前检查兜底
  officialEngineInstallCancelRequests.add(version)
  await engineCmds.cancelOfficialEngineDownload(version)
}

function assertDeletable(deleteCheck: DeleteEngineCheckResult): void {
  if (!deleteCheck.canDelete) {
    const names = deleteCheck.associatedGames?.map(game => game.metadata.name).join('、') ?? ''
    throw new AppError('IO_ERROR', `无法删除引擎，以下游戏正在使用此引擎：${names}`)
  }
}

async function uninstallEngine(engine: Engine): Promise<void> {
  assertDeletable(await canDeleteEngine(engine.id))
  logger.info(`[引擎卸载] ${engine.name}@${engine.version ?? '未知'}: ${engine.path}`)
  if (engine.availability === 'available') {
    try {
      await fsCmds.deleteFile(engine.path, !isDesktopRuntime())
    } catch (error) {
      logger.warn(`[引擎卸载] 删除托管目录失败，继续清理数据库记录: ${engine.path} - ${error}`)
    }
  }
  await db.engines.delete(engine.id)
}

async function uninstallEngineGroup(engineId: string): Promise<void> {
  assertDeletable(await canDeleteEngineGroup(engineId))
  const engines = await findEnginesByEngineId(engineId)
  logger.info(`[引擎组卸载] ${engineId} (${engines.length} 个版本)`)
  await Promise.all(engines.map(engine => uninstallEngine(engine)))
}

export const engineManager = {
  validateEngine,
  classifyEngine,
  inspectEngine,
  getEnginePreviewAssets,
  findEngineByRef,
  cancelOfficialEngineInstall,
  getLatestOfficialEngineRelease: engineCmds.getLatestOfficialEngineRelease,
  getOfficialEngineReleases: engineCmds.getOfficialEngineReleases,
  canDeleteEngine,
  canDeleteEngineGroup,
  validateAllEngines,
  importEngine,
  installOfficialEngine,
  prepareManagedImport,
  registerManagedImport,
  uninstallEngine,
  uninstallEngineGroup,
  identityKeyOf,
  evaluateEngineEditorCompatibility,
  isEngineEditorCompatible,
  assertEngineEditorCompatible,
}
