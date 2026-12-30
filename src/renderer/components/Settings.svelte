<script lang="ts">
  import ColorPicker from './ui/ColorPicker.svelte'
  import {
    globalPrimaryColor,
    collectionPrimaryColor,
    setGlobalAccentColor,
    setCollectionAccentColor
  } from '../stores/accent-color'
  import {
    globalTheme,
    collectionTheme,
    setGlobalTheme,
    setCollectionThemeOverride
  } from '../stores/theme'
  import type { ThemeMode } from '../lib/theme-tokens'
  import {
    userConfig,
    collectionConfig,
    userDraft,
    collectionDraft,
    collectionDeletions,
    isDirty,
    activeSection,
    settingsTarget,
    topicsSettingsScopeRequest,
    saveStatus,
    loadUserConfig,
    loadCollectionConfig,
    stageUserConfig,
    stageCollectionConfig,
    stageCollectionDelete,
    saveAllSettings,
    discardDraft
  } from '../stores/settings'
  import { requestConfirmation } from '../stores/confirmation'
  import { settingsOpen, shortcutsModalOpen } from '../stores/ui'
  import { collections, activeCollection } from '../stores/collections'
  import type { Collection } from '../../preload/api'
  import type {
    TopicDef,
    CustomClusterSummary,
    TopicUnassigned,
    ShardInfo,
    EmbeddingModelInfo,
    EmbeddingProbe
  } from '../types/cli'
  import {
    topicDefs,
    topicSummaries,
    topicUnassigned,
    topicsNeedIngest,
    topicsLoading,
    topicErrors,
    loadTopics,
    selectTopicScope,
    markCollectionTopicsNeedIngest,
    addTopic,
    updateTopic,
    removeTopic,
    migrateLegacyDotenvTopics,
    resetTopicsState,
    LEGACY_TOPICS_KEY
  } from '../stores/topics'
  import { runIngest, ingestRunning } from '../stores/ingest'
  import CustomClusterModal from './CustomClusterModal.svelte'
  import CollectionSkillsSettings from './CollectionSkillsSettings.svelte'
  import ShardIcon from './ShardIcon.svelte'
  import { compareSemver } from '../lib/cli-features.svelte'
  import {
    APP_DESCRIPTION,
    APP_NAME,
    AUTHOR_NAME,
    COMPANY_NAME,
    COMPANY_WEBSITE_URL,
    MDVDB_REPOSITORY_URL,
    TESSERACT_REPOSITORY_URL
  } from '../../shared/app-metadata'
  import {
    activeShardId,
    buildShardTree,
    shardsByCollection,
    type ShardTreeNode
  } from '../stores/shards'

  interface SettingsProps {
    onclose: () => void
  }

  let { onclose }: SettingsProps = $props()

  type Section =
    | 'cli'
    | 'embedding'
    | 'search'
    | 'chunking'
    | 'clusters'
    | 'skills'
    | 'terminal'
    | 'appearance'
    | 'about'

  const globalSections: { id: Section; label: string; icon: string }[] = [
    { id: 'cli', label: 'CLI', icon: 'terminal' },
    { id: 'embedding', label: 'Embedding Provider', icon: 'hub' },
    { id: 'search', label: 'Search Defaults', icon: 'search' },
    { id: 'chunking', label: 'Chunking', icon: 'content_cut' },
    { id: 'terminal', label: 'Terminal', icon: 'terminal' },
    { id: 'appearance', label: 'Appearance', icon: 'palette' },
    { id: 'about', label: 'About', icon: 'info' }
  ]

  const collectionSections: { id: Section; label: string; icon: string }[] = [
    { id: 'embedding', label: 'Embedding Provider', icon: 'hub' },
    { id: 'search', label: 'Search Defaults', icon: 'search' },
    { id: 'chunking', label: 'Chunking', icon: 'content_cut' },
    { id: 'clusters', label: 'Topics', icon: 'category' },
    { id: 'skills', label: 'Agent Skills', icon: 'school' },
    { id: 'appearance', label: 'Appearance', icon: 'palette' }
  ]

  const sectionExplainers: Record<Section, string> = {
    cli: 'Manage the mdvdb command-line binary used for indexing and search.',
    embedding: 'Configure which AI model generates vector embeddings for your documents.',
    search: 'Default parameters for search queries.',
    chunking: 'Control how documents are split into chunks before embedding.',
    clusters:
      'Define semantic Topics for the collection or one Shard. Changes apply immediately to the selected project-local scope.',
    skills: 'Install and update project-local skills for the AI agents that use this collection.',
    terminal:
      'Configure the embedded terminal. Leave the shell path blank to use your system default.',
    appearance: 'Visual preferences for the app.',
    about: 'Version information and resources.'
  }

  let currentSection: Section = $state('cli')
  let currentTarget: string = $state('global')
  let currentUserConfig: Record<string, string> = $state({})
  let currentCollectionConfig: Record<string, string> = $state({})
  let allCollections: Collection[] = $state([])

  // Topics (custom clusters) state — CLI-backed, immediate writes
  let currentTopicDefs: TopicDef[] = $state([])
  let currentTopicSummaries: CustomClusterSummary[] = $state([])
  let currentTopicUnassigned: TopicUnassigned | null = $state(null)
  let currentTopicsNeedIngest = $state(false)
  let currentTopicsLoading = $state(false)
  let currentTopicLoadErrors = $state({
    definitions: null as string | null,
    summaries: null as string | null,
    unassigned: null as string | null
  })
  let clusterModalOpen = $state(false)
  let clusterEditIndex: number | null = $state(null)
  let topicsError = $state('')
  let migratingTopics = $state(false)
  let currentIngestRunning = $state(false)
  let currentActiveCollectionId: string | null = $state(null)
  let currentActiveShardId: string | null = $state(null)
  let currentShardsByCollection: Record<string, ShardInfo[]> = $state({})
  let selectedTopicShardId: string | null = $state(null)
  let topicScopeInitializedCollectionId: string | null = null
  let lastTopicLoadKey: string | null = null
  let currentTopicsScopeRequest: {
    collectionId: string
    shardId: string | null
    sequence: number
  } | null = $state(null)

  // Clustering controls initialized from the resolved CLI config
  let topicsFloor = $state(0.3)
  let clusteringAlgorithm = $state('leiden')
  let clusterGranularity = $state(1)

  topicDefs.subscribe((v) => (currentTopicDefs = v))
  topicSummaries.subscribe((v) => (currentTopicSummaries = v))
  topicUnassigned.subscribe((v) => (currentTopicUnassigned = v))
  topicsNeedIngest.subscribe((v) => (currentTopicsNeedIngest = v))
  topicsLoading.subscribe((v) => (currentTopicsLoading = v))
  topicErrors.subscribe((v) => (currentTopicLoadErrors = v))
  ingestRunning.subscribe((v) => (currentIngestRunning = v))
  activeCollection.subscribe((v) => (currentActiveCollectionId = v?.id ?? null))
  activeShardId.subscribe((v) => (currentActiveShardId = v))
  shardsByCollection.subscribe((v) => (currentShardsByCollection = v))
  topicsSettingsScopeRequest.subscribe((v) => (currentTopicsScopeRequest = v))

  // CLI state
  let cliPath = $state('')
  let cliVersion = $state('')
  let appVersion = $state('')
  let checkingUpdate = $state(false)
  let latestVersion = $state('')
  let updateComparison = $derived(compareSemver(latestVersion, cliVersion))
  let updateAvailable = $derived(updateComparison !== null && updateComparison > 0)

  // Appearance state
  let fontSize = $state(14)
  let autoShowDiff = $state(true)
  let currentGlobalColor: string | null = $state(null)
  let currentCollectionColor: string | null = $state(null)
  let currentGlobalTheme: ThemeMode = $state('dark')
  let currentCollectionTheme: ThemeMode | null = $state(null)

  globalPrimaryColor.subscribe((v) => (currentGlobalColor = v))
  collectionPrimaryColor.subscribe((v) => (currentCollectionColor = v))
  globalTheme.subscribe((v) => (currentGlobalTheme = v))
  collectionTheme.subscribe((v) => (currentCollectionTheme = v))

  // Keyboard shortcuts modal (global store — also opened from Help menu)
  let shortcutsOpen = $state(false)
  shortcutsModalOpen.subscribe((v) => (shortcutsOpen = v))

  // API key visibility
  let showApiKey = $state(false)
  let embeddingModels: EmbeddingModelInfo[] = $state([])
  let embeddingModelsLoading = $state(false)
  let embeddingProbeLoading = $state(false)
  let embeddingProbeResult: EmbeddingProbe | null = $state(null)
  let embeddingProviderError = $state('')

  // Save feedback
  let currentSaveStatus: 'saved' | 'error' | null = $state(null)
  let currentIsDirty = $state(false)
  let currentUserDraft: Record<string, string> = $state({})
  let currentCollectionDraft: Record<string, string> = $state({})
  let currentCollectionDeletions: Set<string> = $state(new Set())
  let saving = $state(false)

  activeSection.subscribe((v) => (currentSection = v as Section))
  settingsTarget.subscribe((v) => (currentTarget = v))
  userConfig.subscribe((v) => (currentUserConfig = v))
  collectionConfig.subscribe((v) => (currentCollectionConfig = v))
  collections.subscribe((v) => (allCollections = v))
  saveStatus.subscribe((v) => (currentSaveStatus = v))
  isDirty.subscribe((v) => (currentIsDirty = v))
  userDraft.subscribe((v) => (currentUserDraft = v))
  collectionDraft.subscribe((v) => (currentCollectionDraft = v))
  collectionDeletions.subscribe((v) => (currentCollectionDeletions = v))

  let isGlobal = $derived(currentTarget === 'global')
  let availableSections = $derived(isGlobal ? globalSections : collectionSections)
  let targetCollection = $derived(
    isGlobal ? null : (allCollections.find((c) => c.id === currentTarget) ?? null)
  )
  let targetShards = $derived(
    targetCollection ? (currentShardsByCollection[targetCollection.id] ?? []) : []
  )
  let selectedTopicShard = $derived(
    selectedTopicShardId
      ? (targetShards.find((shard) => shard.id === selectedTopicShardId) ?? null)
      : null
  )
  let selectedTopicScopeName = $derived(
    selectedTopicShard?.name ?? targetCollection?.name ?? 'Collection'
  )

  interface TopicScopeRow {
    shard: ShardInfo
    depth: number
  }

  function flattenTopicScopes(nodes: ShardTreeNode[], depth: number = 0): TopicScopeRow[] {
    const rows: TopicScopeRow[] = []
    for (const node of nodes) {
      rows.push({ shard: node.shard, depth })
      rows.push(...flattenTopicScopes(node.children, depth + 1))
    }
    return rows
  }

  let topicScopeRows = $derived(flattenTopicScopes(buildShardTree(targetShards)))

  // Resolve effective config value: draft > collection override > user draft > user saved > empty
  function getConfigValue(key: string): string {
    if (!isGlobal) {
      // Check collection draft first
      if (currentCollectionDraft[key] !== undefined) return currentCollectionDraft[key]
      // If scheduled for deletion, fall through to user level
      if (!currentCollectionDeletions.has(key) && currentCollectionConfig[key] !== undefined) {
        return currentCollectionConfig[key]
      }
    }
    // User draft then user saved
    if (currentUserDraft[key] !== undefined) return currentUserDraft[key]
    return currentUserConfig[key] ?? ''
  }

  // Check if collection overrides a key (including draft overrides, excluding deletions)
  function isCollectionOverride(key: string): boolean {
    if (currentCollectionDeletions.has(key)) return false
    return currentCollectionDraft[key] !== undefined || currentCollectionConfig[key] !== undefined
  }

  // Get annotation for a config value
  function getAnnotation(key: string): string {
    if (isGlobal) return ''
    if (isCollectionOverride(key)) return '(overridden)'
    return '(inherited from global)'
  }

  function handleChange(key: string, value: string) {
    if (!isGlobal && targetCollection) {
      stageCollectionConfig(key, value)
    } else {
      stageUserConfig(key, value)
    }
  }

  function handleResetToInherited(key: string) {
    if (!isGlobal) {
      stageCollectionDelete(key)
    }
  }

  async function handleSaveAll() {
    saving = true
    try {
      await saveAllSettings(targetCollection?.path)
    } finally {
      saving = false
    }
  }

  function embeddingRoot(): string | null {
    if (targetCollection) return targetCollection.path
    const active = allCollections.find((collection) => collection.id === currentActiveCollectionId)
    return active?.path ?? allCollections[0]?.path ?? null
  }

  async function loadEmbeddingModels(): Promise<void> {
    const root = embeddingRoot()
    if (!root) {
      embeddingProviderError = 'Add a collection before loading a provider catalog.'
      return
    }
    embeddingModelsLoading = true
    embeddingProviderError = ''
    try {
      if (currentIsDirty) await handleSaveAll()
      const response = await window.api.embeddingModels(root, embeddingProvider || undefined)
      embeddingModels = response.models
      if (!response.discovery_available) {
        embeddingProviderError =
          'This provider has no model catalog. You can still enter any model ID.'
      }
    } catch (error) {
      embeddingProviderError = error instanceof Error ? error.message : String(error)
    } finally {
      embeddingModelsLoading = false
    }
  }

  async function probeEmbeddingProvider(): Promise<void> {
    const root = embeddingRoot()
    if (!root) {
      embeddingProviderError = 'Add a collection before testing the provider.'
      return
    }
    embeddingProbeLoading = true
    embeddingProviderError = ''
    embeddingProbeResult = null
    try {
      if (currentIsDirty) await handleSaveAll()
      embeddingProbeResult = await window.api.embeddingProbe(root)
    } catch (error) {
      embeddingProviderError = error instanceof Error ? error.message : String(error)
    } finally {
      embeddingProbeLoading = false
    }
  }

  async function confirmDiscardChanges(): Promise<boolean> {
    if (!currentIsDirty) return true
    try {
      return await requestConfirmation({
        title: 'Discard unsaved settings?',
        message: 'Your unsaved settings changes will be lost.',
        confirmLabel: 'Discard Changes',
        cancelLabel: 'Keep Editing',
        tone: 'danger'
      })
    } catch {
      // A failed native dialog must never become implicit permission to lose data.
      return false
    }
  }

  async function handleDiscard(): Promise<void> {
    if (!(await confirmDiscardChanges())) return
    discardDraft()
  }

  async function selectTarget(target: string): Promise<void> {
    if (target === currentTarget) return
    if (!(await confirmDiscardChanges())) return
    discardDraft()
    settingsTarget.set(target)
    if (target === 'global') {
      activeSection.set('cli')
    } else {
      activeSection.set('embedding')
    }
  }

  function selectSection(id: Section) {
    activeSection.set(id)
  }

  // Terminal settings state (stored via electron-store, separate from config files)
  let terminalShellPath = $state('')
  let terminalShellArgs = $state('')
  let terminalFontSize = $state(14)

  // Load configs on mount
  $effect(() => {
    loadUserConfig()
    window.api
      .findCli()
      .then((p) => (cliPath = p))
      .catch(() => {})
    window.api
      .getCliVersion()
      .then((v) => (cliVersion = v))
      .catch(() => {})
    window.api
      .getAppVersion()
      .then((v) => (appVersion = v))
      .catch(() => {})
    window.api
      .getEditorFontSize()
      .then((s) => (fontSize = s))
      .catch(() => {})
    window.api
      .getAutoShowDiff()
      .then((v) => (autoShowDiff = v))
      .catch(() => {})
    window.api
      .getTerminalShellPath()
      .then((v) => (terminalShellPath = v))
      .catch(() => {})
    window.api
      .getTerminalShellArgs()
      .then((v) => (terminalShellArgs = v))
      .catch(() => {})
    window.api
      .getTerminalFontSize()
      .then((v) => (terminalFontSize = v))
      .catch(() => {})
  })

  function saveTerminalShellPath(value: string): void {
    terminalShellPath = value
    window.api.setTerminalShellPath(value).catch(() => {})
  }

  function handleAutoShowDiffChange(value: boolean): void {
    autoShowDiff = value
    window.api.setAutoShowDiff(value).catch(() => {})
  }

  function saveTerminalShellArgs(value: string): void {
    terminalShellArgs = value
    window.api.setTerminalShellArgs(value).catch(() => {})
  }

  function adjustTerminalFontSize(delta: number): void {
    const next = Math.max(10, Math.min(24, terminalFontSize + delta))
    terminalFontSize = next
    window.api.setTerminalFontSize(next).catch(() => {})
  }

  // Load collection config when target changes to a collection
  $effect(() => {
    if (!isGlobal && targetCollection) {
      loadCollectionConfig(targetCollection.path)
    }
  })

  // Select the Topic scope once per Settings target. Explicit context-menu
  // deep links win; otherwise the active collection's Shard is the default.
  // A separate load key includes missing-folder state so definitions remain
  // editable while computed summaries are suppressed.
  $effect(() => {
    if (!isGlobal && targetCollection) {
      const root = targetCollection.path
      const request =
        currentTopicsScopeRequest?.collectionId === targetCollection.id
          ? currentTopicsScopeRequest
          : null
      if (request) {
        selectedTopicShardId = request.shardId
        topicScopeInitializedCollectionId = targetCollection.id
        topicsSettingsScopeRequest.set(null)
      } else if (topicScopeInitializedCollectionId !== targetCollection.id) {
        selectedTopicShardId =
          targetCollection.id === currentActiveCollectionId ? currentActiveShardId : null
        topicScopeInitializedCollectionId = targetCollection.id
      }

      const shard = selectedTopicShardId
        ? (targetShards.find((item) => item.id === selectedTopicShardId) ?? null)
        : null
      const loadKey = `${root}\u0000${selectedTopicShardId ?? ''}\u0000${shard?.exists ?? 'unknown'}`
      if (lastTopicLoadKey !== loadKey) {
        lastTopicLoadKey = loadKey
        selectTopicScope(root, selectedTopicShardId)
        void loadTopics(root, selectedTopicShardId, {
          activate: false,
          includeComputed: shard?.exists !== false
        })
      }

      window.api
        .config(root)
        .then((cfg) => {
          if (cfg.topics_min_similarity != null) topicsFloor = cfg.topics_min_similarity
          if (cfg.clustering_algorithm) clusteringAlgorithm = cfg.clustering_algorithm.toLowerCase()
          if (cfg.clustering_granularity != null) clusterGranularity = cfg.clustering_granularity
        })
        .catch(() => {})
    } else {
      topicScopeInitializedCollectionId = null
      lastTopicLoadKey = null
      selectedTopicShardId = null
      resetTopicsState()
    }
  })

  function getTopicSummary(name: string): CustomClusterSummary | null {
    if (selectedTopicShard?.exists === false) return null
    return currentTopicSummaries.find((c) => c.name === name) ?? null
  }

  // Legacy dotenv topics: offer a one-time import when the old key holds
  // definitions but the CLI config has none.
  let legacyTopicsRaw = $derived(
    !isGlobal && !currentCollectionDeletions.has(LEGACY_TOPICS_KEY)
      ? (currentCollectionConfig[LEGACY_TOPICS_KEY] ?? '')
      : ''
  )
  let showLegacyImport = $derived(
    selectedTopicShardId === null &&
      legacyTopicsRaw.trim().length > 0 &&
      currentTopicDefs.length === 0
  )

  function handleTopicScopeSelect(shardId: string | null): void {
    if (!targetCollection || shardId === selectedTopicShardId) return
    selectedTopicShardId = shardId
    clusterEditIndex = null
    clusterModalOpen = false
    topicsError = ''
  }

  async function handleLegacyImport() {
    if (!targetCollection) return
    migratingTopics = true
    topicsError = ''
    try {
      await migrateLegacyDotenvTopics(targetCollection.path, legacyTopicsRaw)
    } catch (err) {
      topicsError = err instanceof Error ? err.message : String(err)
    } finally {
      migratingTopics = false
    }
  }

  function handleAddCluster() {
    clusterEditIndex = null
    clusterModalOpen = true
  }

  function handleEditCluster(index: number) {
    clusterEditIndex = index
    clusterModalOpen = true
  }

  async function handleRemoveCluster(index: number) {
    if (!targetCollection) return
    const def = currentTopicDefs[index]
    if (!def) return
    topicsError = ''
    try {
      await removeTopic(targetCollection.path, def.name, selectedTopicShardId)
    } catch (err) {
      topicsError = err instanceof Error ? err.message : String(err)
    }
  }

  async function handleClusterModalSave(def: TopicDef) {
    if (!targetCollection) return
    topicsError = ''
    const editingName = clusterEditIndex !== null ? currentTopicDefs[clusterEditIndex]?.name : null
    clusterModalOpen = false
    try {
      if (editingName) {
        await updateTopic(targetCollection.path, editingName, def, selectedTopicShardId)
      } else {
        await addTopic(targetCollection.path, def, selectedTopicShardId)
      }
    } catch (err) {
      topicsError = err instanceof Error ? err.message : String(err)
    }
  }

  function handleClusterModalClose() {
    clusterModalOpen = false
  }

  async function handleTopicsFloorChange(value: number) {
    topicsFloor = value
    if (!targetCollection) return
    topicsError = ''
    try {
      await window.api.setConfigValue(
        targetCollection.path,
        'clustering.topics.min_similarity',
        String(value)
      )
      markCollectionTopicsNeedIngest(targetCollection.path)
    } catch (err) {
      topicsError = err instanceof Error ? err.message : String(err)
    }
  }

  async function handleAlgorithmChange(value: string) {
    clusteringAlgorithm = value
    if (!targetCollection) return
    topicsError = ''
    try {
      await window.api.setConfigValue(targetCollection.path, 'clustering.algorithm', value)
      markCollectionTopicsNeedIngest(targetCollection.path)
    } catch (err) {
      topicsError = err instanceof Error ? err.message : String(err)
    }
  }

  async function handleGranularityChange(value: string) {
    clusterGranularity = Number(value)
    if (!targetCollection) return
    try {
      await window.api.setConfigValue(targetCollection.path, 'clustering.granularity', value)
    } catch {
      // Non-critical — the notice below the slider explains the reindex requirement
    }
  }

  async function handleTopicsReingest(): Promise<void> {
    if (!targetCollection || selectedTopicShard?.exists === false) return
    await runIngest()
    markCollectionTopicsNeedIngest(targetCollection.path, false)
    await loadTopics(targetCollection.path, selectedTopicShardId, {
      activate: false,
      includeComputed: true
    })
  }

  async function checkForUpdate() {
    checkingUpdate = true
    try {
      latestVersion = await window.api.checkLatestCliVersion()
    } catch {
      latestVersion = 'Error checking'
    } finally {
      checkingUpdate = false
    }
  }

  async function reinstallCli() {
    try {
      await window.api.installCli()
      cliVersion = await window.api.getCliVersion()
      cliPath = await window.api.findCli()
    } catch {
      // handled silently
    }
  }

  function adjustFontSize(delta: number) {
    const newSize = Math.max(10, Math.min(24, fontSize + delta))
    fontSize = newSize
    window.api.setEditorFontSize(newSize)
  }

  async function handleClose(): Promise<void> {
    if (!(await confirmDiscardChanges())) return
    discardDraft()
    settingsTarget.set('global')
    activeSection.set('cli')
    settingsOpen.set(false)
    onclose?.()
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && !shortcutsOpen) {
      void handleClose()
    }
    if (e.key === 's' && (e.metaKey || e.ctrlKey) && currentIsDirty) {
      e.preventDefault()
      handleSaveAll()
    }
  }

  // Embedding provider-dependent visibility
  let embeddingProvider = $derived(getConfigValue('MDVDB_EMBEDDING_PROVIDER'))
  let embeddingProviderLower = $derived((embeddingProvider || 'openai').toLowerCase())
  let showHostUrl = $derived(
    embeddingProviderLower === 'ollama' || embeddingProviderLower === 'custom'
  )
  let providerSecretKey = $derived(
    embeddingProviderLower === 'openrouter'
      ? 'OPENROUTER_API_KEY'
      : embeddingProviderLower === 'gemini'
        ? 'GEMINI_API_KEY'
        : embeddingProviderLower === 'azure' || embeddingProviderLower === 'azure-openai'
          ? getConfigValue('AZURE_OPENAI_AUTH') === 'bearer'
            ? 'AZURE_OPENAI_ACCESS_TOKEN'
            : 'AZURE_OPENAI_API_KEY'
          : embeddingProviderLower === 'huggingface'
            ? 'HF_TOKEN'
            : embeddingProviderLower === 'bedrock'
              ? 'AWS_BEARER_TOKEN_BEDROCK'
              : 'OPENAI_API_KEY'
  )
  let showProviderSecret = $derived(!['ollama', 'custom'].includes(embeddingProviderLower))
</script>

<svelte:window onkeydown={handleKeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
  class="settings-overlay"
  role="dialog"
  aria-modal="true"
  aria-label="Settings"
  tabindex="-1"
  onclick={(e) => {
    if (e.target === e.currentTarget) void handleClose()
  }}
>
  <div class="settings-panel">
    <div class="settings-header">
      <h1 class="settings-title">Settings</h1>
      <button class="close-btn" onclick={handleClose} title="Close settings">
        <span class="material-symbols-outlined">close</span>
      </button>
    </div>

    <div class="settings-body">
      <nav class="settings-nav">
        <button class="nav-item" class:active={isGlobal} onclick={() => selectTarget('global')}>
          <span class="material-symbols-outlined nav-icon">settings</span>
          Global Settings
        </button>

        {#if allCollections.length > 0}
          <div class="nav-section-header">Collections</div>
          {#each allCollections as collection}
            <button
              class="nav-item"
              class:active={currentTarget === collection.id}
              onclick={() => selectTarget(collection.id)}
            >
              <span class="material-symbols-outlined nav-icon">folder</span>
              <span class="nav-label">{collection.name}</span>
            </button>
          {/each}
        {/if}
      </nav>

      <div class="settings-content">
        {#if isGlobal}
          <h2 class="page-title">Global System-Wide Settings</h2>
          <p class="page-explainer">
            These settings apply to all collections unless a collection has its own overrides.
          </p>
        {:else}
          <h2 class="page-title">Settings for {targetCollection?.name ?? 'Unknown'}</h2>
          <p class="page-explainer">
            These settings override global defaults for this collection only. Reset a field to
            inherit from global settings.
          </p>
        {/if}

        <div class="section-tabs">
          {#each availableSections as section}
            <button
              class="section-tab"
              class:active={currentSection === section.id}
              onclick={() => selectSection(section.id)}
            >
              <span class="material-symbols-outlined">{section.icon}</span>
              {section.label}
            </button>
          {/each}
        </div>

        {#if currentSection === 'cli' && isGlobal}
          <div class="section">
            <h2 class="section-title">CLI Configuration</h2>
            <p class="section-explainer">{sectionExplainers.cli}</p>
            <div class="field-group">
              <span class="field-label">Binary Path</span>
              <div class="field-value mono">{cliPath || 'Not found'}</div>
            </div>
            <div class="field-group">
              <span class="field-label">Version</span>
              <div class="field-row">
                <span class="field-value mono">{cliVersion || 'Unknown'}</span>
                <button class="action-btn" onclick={checkForUpdate} disabled={checkingUpdate}>
                  {checkingUpdate ? 'Checking...' : 'Check for Update'}
                </button>
              </div>
              {#if latestVersion}
                <div class="field-hint" class:update-hint={updateAvailable}>
                  {updateAvailable
                    ? `Update available: ${latestVersion}`
                    : `Latest: ${latestVersion}`}
                </div>
              {/if}
            </div>
            <div class="field-group">
              <button class="action-btn" onclick={reinstallCli}>
                {updateAvailable ? 'Update CLI' : 'Reinstall CLI'}
              </button>
            </div>
          </div>
        {:else if currentSection === 'embedding'}
          <div class="section">
            <h2 class="section-title">Embedding Provider</h2>
            <p class="section-explainer">{sectionExplainers.embedding}</p>
            <div class="field-group">
              <label class="field-label" for="setting-embedding-provider">
                Provider
                <span class="annotation">{getAnnotation('MDVDB_EMBEDDING_PROVIDER')}</span>
              </label>
              <div class="field-row">
                <select
                  id="setting-embedding-provider"
                  class="field-select"
                  value={getConfigValue('MDVDB_EMBEDDING_PROVIDER')}
                  onchange={(e) =>
                    handleChange('MDVDB_EMBEDDING_PROVIDER', (e.target as HTMLSelectElement).value)}
                >
                  <option value="">— Select —</option>
                  <option value="openai">OpenAI</option>
                  <option value="openrouter">OpenRouter</option>
                  <option value="gemini">Google Gemini</option>
                  <option value="azure">Azure OpenAI</option>
                  <option value="bedrock">AWS Bedrock</option>
                  <option value="huggingface">Hugging Face</option>
                  <option value="ollama">Ollama</option>
                  <option value="custom">Custom</option>
                </select>
                {#if !isGlobal && isCollectionOverride('MDVDB_EMBEDDING_PROVIDER')}
                  <button
                    class="reset-btn"
                    title="Reset to inherited"
                    onclick={() => handleResetToInherited('MDVDB_EMBEDDING_PROVIDER')}
                  >
                    <span class="material-symbols-outlined">undo</span>
                  </button>
                {/if}
              </div>
            </div>
            <div class="field-group">
              <label class="field-label" for="setting-embedding-model">
                Model
                <span class="annotation">{getAnnotation('MDVDB_EMBEDDING_MODEL')}</span>
              </label>
              <div class="field-row">
                <input
                  id="setting-embedding-model"
                  class="field-input"
                  type="text"
                  list="embedding-model-options"
                  value={getConfigValue('MDVDB_EMBEDDING_MODEL')}
                  placeholder="Provider model ID or deployment name"
                  oninput={(e) =>
                    handleChange('MDVDB_EMBEDDING_MODEL', (e.target as HTMLInputElement).value)}
                />
                {#if !isGlobal && isCollectionOverride('MDVDB_EMBEDDING_MODEL')}
                  <button
                    class="reset-btn"
                    title="Reset to inherited"
                    onclick={() => handleResetToInherited('MDVDB_EMBEDDING_MODEL')}
                  >
                    <span class="material-symbols-outlined">undo</span>
                  </button>
                {/if}
              </div>
              <datalist id="embedding-model-options">
                {#each embeddingModels as model}
                  <option value={model.id}>{model.name ?? model.id}</option>
                {/each}
              </datalist>
              <div class="field-row provider-actions">
                <button
                  class="action-btn"
                  onclick={loadEmbeddingModels}
                  disabled={embeddingModelsLoading || !embeddingProvider}
                >
                  {embeddingModelsLoading ? 'Loading…' : 'Refresh models'}
                </button>
                <button
                  class="action-btn"
                  onclick={probeEmbeddingProvider}
                  disabled={embeddingProbeLoading || !embeddingProvider}
                >
                  {embeddingProbeLoading ? 'Testing…' : 'Test / Probe'}
                </button>
              </div>
              {#if embeddingProbeResult}
                <div class="field-hint success-hint">
                  Connected to {embeddingProbeResult.provider}: {embeddingProbeResult.dimensions}
                  dimensions in {embeddingProbeResult.latency_ms} ms.
                </div>
              {/if}
              {#if embeddingProviderError}
                <div class="field-hint error-hint">{embeddingProviderError}</div>
              {/if}
            </div>
            {#if showProviderSecret}
              <div class="field-group">
                <label class="field-label" for="setting-api-key">
                  Credential ({providerSecretKey})
                  <span class="annotation">{getAnnotation(providerSecretKey)}</span>
                </label>
                <div class="field-row">
                  <input
                    id="setting-api-key"
                    class="field-input"
                    type={showApiKey ? 'text' : 'password'}
                    value={getConfigValue(providerSecretKey)}
                    placeholder={providerSecretKey === 'OPENAI_API_KEY'
                      ? 'sk-...'
                      : 'Stored locally in .env'}
                    oninput={(e) =>
                      handleChange(providerSecretKey, (e.target as HTMLInputElement).value)}
                  />
                  <button
                    class="icon-btn"
                    onclick={() => (showApiKey = !showApiKey)}
                    title={showApiKey ? 'Hide' : 'Show'}
                  >
                    <span class="material-symbols-outlined"
                      >{showApiKey ? 'visibility_off' : 'visibility'}</span
                    >
                  </button>
                  {#if !isGlobal && isCollectionOverride(providerSecretKey)}
                    <button
                      class="reset-btn"
                      title="Reset to inherited"
                      onclick={() => handleResetToInherited(providerSecretKey)}
                    >
                      <span class="material-symbols-outlined">undo</span>
                    </button>
                  {/if}
                </div>
                {#if !isGlobal}
                  <div class="plaintext-warning" role="note">
                    <span class="material-symbols-outlined">warning</span>
                    <span>
                      Collection credentials are stored with owner-only permissions in
                      <code>.markdownvdb/.env</code>. Prefer Global Settings when the vault is
                      synced.
                    </span>
                  </div>
                {/if}
              </div>
            {/if}
            <div class="field-group">
              <label class="field-label" for="setting-embedding-dimensions">
                Dimensions
                <span class="annotation">{getAnnotation('MDVDB_EMBEDDING_DIMENSIONS')}</span>
              </label>
              <div class="field-row">
                <input
                  id="setting-embedding-dimensions"
                  class="field-input field-input-sm"
                  type="text"
                  value={getConfigValue('MDVDB_EMBEDDING_DIMENSIONS')}
                  placeholder="auto"
                  oninput={(e) =>
                    handleChange(
                      'MDVDB_EMBEDDING_DIMENSIONS',
                      (e.target as HTMLInputElement).value
                    )}
                />
                {#if !isGlobal && isCollectionOverride('MDVDB_EMBEDDING_DIMENSIONS')}
                  <button
                    class="reset-btn"
                    title="Reset to inherited"
                    onclick={() => handleResetToInherited('MDVDB_EMBEDDING_DIMENSIONS')}
                  >
                    <span class="material-symbols-outlined">undo</span>
                  </button>
                {/if}
              </div>
              <div class="field-hint">
                Use <code>auto</code> to infer dimensions from the first inference response.
              </div>
            </div>
            {#if embeddingProviderLower === 'azure' || embeddingProviderLower === 'azure-openai'}
              <div class="field-group">
                <label class="field-label" for="setting-azure-endpoint"
                  >Azure resource endpoint</label
                >
                <input
                  id="setting-azure-endpoint"
                  class="field-input"
                  type="url"
                  value={getConfigValue('MDVDB_EMBEDDING_ENDPOINT')}
                  placeholder="https://resource.openai.azure.com"
                  oninput={(event) =>
                    handleChange(
                      'MDVDB_EMBEDDING_ENDPOINT',
                      (event.target as HTMLInputElement).value
                    )}
                />
              </div>
              <div class="field-group">
                <label class="field-label" for="setting-azure-auth">Authentication</label>
                <select
                  id="setting-azure-auth"
                  class="field-select"
                  value={getConfigValue('AZURE_OPENAI_AUTH') || 'api_key'}
                  onchange={(event) =>
                    handleChange('AZURE_OPENAI_AUTH', (event.target as HTMLSelectElement).value)}
                >
                  <option value="api_key">API key</option>
                  <option value="bearer">External bearer token</option>
                </select>
              </div>
            {/if}

            {#if embeddingProviderLower === 'huggingface'}
              <div class="field-group">
                <label class="field-label" for="setting-hf-mode">Inference service</label>
                <select
                  id="setting-hf-mode"
                  class="field-select"
                  value={getConfigValue('HF_INFERENCE_MODE') || 'serverless'}
                  onchange={(event) =>
                    handleChange('HF_INFERENCE_MODE', (event.target as HTMLSelectElement).value)}
                >
                  <option value="serverless">HF Inference (serverless)</option>
                  <option value="endpoint">Dedicated Endpoint / TEI</option>
                </select>
              </div>
              {#if getConfigValue('HF_INFERENCE_MODE') === 'endpoint'}
                <div class="field-group">
                  <label class="field-label" for="setting-hf-endpoint">Exact invocation URL</label>
                  <input
                    id="setting-hf-endpoint"
                    class="field-input"
                    type="url"
                    value={getConfigValue('HF_INFERENCE_ENDPOINT')}
                    oninput={(event) =>
                      handleChange(
                        'HF_INFERENCE_ENDPOINT',
                        (event.target as HTMLInputElement).value
                      )}
                  />
                </div>
              {/if}
              <div class="field-row">
                <label class="field-label checkbox-label">
                  <input
                    type="checkbox"
                    checked={(getConfigValue('HF_NORMALIZE') || 'true') === 'true'}
                    onchange={(event) =>
                      handleChange(
                        'HF_NORMALIZE',
                        (event.target as HTMLInputElement).checked ? 'true' : 'false'
                      )}
                  />
                  Normalize vectors
                </label>
                <label class="field-label checkbox-label">
                  <input
                    type="checkbox"
                    checked={(getConfigValue('HF_TRUNCATE') || 'true') === 'true'}
                    onchange={(event) =>
                      handleChange(
                        'HF_TRUNCATE',
                        (event.target as HTMLInputElement).checked ? 'true' : 'false'
                      )}
                  />
                  Truncate long inputs
                </label>
                <select
                  class="field-select"
                  aria-label="Truncation direction"
                  value={getConfigValue('HF_TRUNCATION_DIRECTION') || 'right'}
                  onchange={(event) =>
                    handleChange(
                      'HF_TRUNCATION_DIRECTION',
                      (event.target as HTMLSelectElement).value
                    )}
                >
                  <option value="right">Truncate right</option>
                  <option value="left">Truncate left</option>
                </select>
              </div>
              <div class="field-row">
                <label class="field-label">
                  Query prompt name
                  <input
                    class="field-input"
                    value={getConfigValue('HF_QUERY_PROMPT_NAME')}
                    placeholder="Optional"
                    oninput={(event) =>
                      handleChange(
                        'HF_QUERY_PROMPT_NAME',
                        (event.target as HTMLInputElement).value
                      )}
                  />
                </label>
                <label class="field-label">
                  Document prompt name
                  <input
                    class="field-input"
                    value={getConfigValue('HF_DOCUMENT_PROMPT_NAME')}
                    placeholder="Optional"
                    oninput={(event) =>
                      handleChange(
                        'HF_DOCUMENT_PROMPT_NAME',
                        (event.target as HTMLInputElement).value
                      )}
                  />
                </label>
              </div>
            {/if}

            {#if embeddingProviderLower === 'bedrock'}
              <div class="field-row">
                <label class="field-label">
                  AWS region
                  <input
                    class="field-input"
                    value={getConfigValue('AWS_BEDROCK_REGION')}
                    placeholder="eu-central-1"
                    oninput={(event) =>
                      handleChange('AWS_BEDROCK_REGION', (event.target as HTMLInputElement).value)}
                  />
                </label>
                <label class="field-label">
                  Shared profile
                  <input
                    class="field-input"
                    value={getConfigValue('AWS_BEDROCK_PROFILE')}
                    placeholder="default"
                    oninput={(event) =>
                      handleChange('AWS_BEDROCK_PROFILE', (event.target as HTMLInputElement).value)}
                  />
                </label>
              </div>
              <div class="field-group">
                <label class="field-label" for="setting-bedrock-endpoint">Custom endpoint</label>
                <input
                  id="setting-bedrock-endpoint"
                  class="field-input"
                  type="url"
                  value={getConfigValue('AWS_BEDROCK_ENDPOINT')}
                  placeholder="Optional VPC or compatible endpoint"
                  oninput={(event) =>
                    handleChange('AWS_BEDROCK_ENDPOINT', (event.target as HTMLInputElement).value)}
                />
              </div>
              <div class="field-row">
                <label class="field-label">
                  Access key ID
                  <input
                    class="field-input"
                    type={showApiKey ? 'text' : 'password'}
                    value={getConfigValue('AWS_ACCESS_KEY_ID')}
                    placeholder="Optional when using bearer token or profile"
                    oninput={(event) =>
                      handleChange('AWS_ACCESS_KEY_ID', (event.target as HTMLInputElement).value)}
                  />
                </label>
                <label class="field-label">
                  Secret access key
                  <input
                    class="field-input"
                    type={showApiKey ? 'text' : 'password'}
                    value={getConfigValue('AWS_SECRET_ACCESS_KEY')}
                    oninput={(event) =>
                      handleChange(
                        'AWS_SECRET_ACCESS_KEY',
                        (event.target as HTMLInputElement).value
                      )}
                  />
                </label>
              </div>
              <div class="field-group">
                <label class="field-label" for="setting-bedrock-session-token">
                  Session token
                </label>
                <input
                  id="setting-bedrock-session-token"
                  class="field-input"
                  type={showApiKey ? 'text' : 'password'}
                  value={getConfigValue('AWS_SESSION_TOKEN')}
                  placeholder="Required for temporary credentials"
                  oninput={(event) =>
                    handleChange('AWS_SESSION_TOKEN', (event.target as HTMLInputElement).value)}
                />
              </div>
              <div class="field-group">
                <label class="field-label" for="setting-bedrock-format">Payload codec</label>
                <select
                  id="setting-bedrock-format"
                  class="field-select"
                  value={getConfigValue('AWS_BEDROCK_FORMAT') || 'titan'}
                  onchange={(event) =>
                    handleChange('AWS_BEDROCK_FORMAT', (event.target as HTMLSelectElement).value)}
                >
                  <option value="titan">Titan-compatible</option>
                  <option value="cohere">Cohere-compatible</option>
                  <option value="custom">Custom JSON</option>
                </select>
              </div>
              {#if getConfigValue('AWS_BEDROCK_FORMAT') === 'custom'}
                <div class="field-group">
                  <label class="field-label" for="setting-bedrock-invocation">
                    Invocation shape
                  </label>
                  <select
                    id="setting-bedrock-invocation"
                    class="field-select"
                    value={getConfigValue('AWS_BEDROCK_INVOCATION') || 'single'}
                    onchange={(event) =>
                      handleChange(
                        'AWS_BEDROCK_INVOCATION',
                        (event.target as HTMLSelectElement).value
                      )}
                  >
                    <option value="single">One request per input</option>
                    <option value="batch">One request per batch</option>
                  </select>
                  <label class="field-label" for="setting-bedrock-template">Request template</label>
                  <textarea
                    id="setting-bedrock-template"
                    class="field-input config-textarea"
                    value={getConfigValue('AWS_BEDROCK_REQUEST_TEMPLATE')}
                    placeholder={'{"texts":"$inputs"}'}
                    oninput={(event) =>
                      handleChange(
                        'AWS_BEDROCK_REQUEST_TEMPLATE',
                        (event.target as HTMLTextAreaElement).value
                      )}
                  ></textarea>
                  <label class="field-label" for="setting-bedrock-pointer">Embeddings pointer</label
                  >
                  <input
                    id="setting-bedrock-pointer"
                    class="field-input"
                    value={getConfigValue('AWS_BEDROCK_EMBEDDINGS_POINTER') || '/embedding'}
                    oninput={(event) =>
                      handleChange(
                        'AWS_BEDROCK_EMBEDDINGS_POINTER',
                        (event.target as HTMLInputElement).value
                      )}
                  />
                  <label class="field-label" for="setting-bedrock-item-pointer">
                    Item embedding pointer
                  </label>
                  <input
                    id="setting-bedrock-item-pointer"
                    class="field-input"
                    value={getConfigValue('AWS_BEDROCK_ITEM_EMBEDDING_POINTER')}
                    placeholder="Optional, for arrays of response objects"
                    oninput={(event) =>
                      handleChange(
                        'AWS_BEDROCK_ITEM_EMBEDDING_POINTER',
                        (event.target as HTMLInputElement).value
                      )}
                  />
                  <div class="field-row">
                    <input
                      class="field-input"
                      value={getConfigValue('AWS_BEDROCK_QUERY_PURPOSE')}
                      placeholder="Optional query purpose value"
                      oninput={(event) =>
                        handleChange(
                          'AWS_BEDROCK_QUERY_PURPOSE',
                          (event.target as HTMLInputElement).value
                        )}
                    />
                    <input
                      class="field-input"
                      value={getConfigValue('AWS_BEDROCK_DOCUMENT_PURPOSE')}
                      placeholder="Optional document purpose value"
                      oninput={(event) =>
                        handleChange(
                          'AWS_BEDROCK_DOCUMENT_PURPOSE',
                          (event.target as HTMLInputElement).value
                        )}
                    />
                  </div>
                </div>
              {/if}
            {/if}

            <div class="field-group">
              <label class="field-label" for="setting-purpose-mode">Query/document handling</label>
              <select
                id="setting-purpose-mode"
                class="field-select"
                value={getConfigValue('MDVDB_EMBEDDING_PURPOSE_MODE') || 'none'}
                onchange={(event) =>
                  handleChange(
                    'MDVDB_EMBEDDING_PURPOSE_MODE',
                    (event.target as HTMLSelectElement).value
                  )}
              >
                <option value="none">None</option>
                <option value="native">Provider-native values</option>
                <option value="prefix">Text prefixes</option>
              </select>
              {#if (getConfigValue('MDVDB_EMBEDDING_PURPOSE_MODE') || 'none') !== 'none'}
                <div class="field-row">
                  <input
                    class="field-input"
                    value={getConfigValue('MDVDB_EMBEDDING_QUERY_PURPOSE')}
                    placeholder="Query value or prefix"
                    oninput={(event) =>
                      handleChange(
                        'MDVDB_EMBEDDING_QUERY_PURPOSE',
                        (event.target as HTMLInputElement).value
                      )}
                  />
                  <input
                    class="field-input"
                    value={getConfigValue('MDVDB_EMBEDDING_DOCUMENT_PURPOSE')}
                    placeholder="Document value or prefix"
                    oninput={(event) =>
                      handleChange(
                        'MDVDB_EMBEDDING_DOCUMENT_PURPOSE',
                        (event.target as HTMLInputElement).value
                      )}
                  />
                </div>
              {/if}
            </div>
            {#if showHostUrl}
              <div class="field-group">
                <label class="field-label" for="setting-ollama-host">
                  Host URL
                  <span class="annotation">{getAnnotation('OLLAMA_HOST')}</span>
                </label>
                <div class="field-row">
                  <input
                    id="setting-ollama-host"
                    class="field-input"
                    type="text"
                    value={getConfigValue('OLLAMA_HOST')}
                    placeholder="http://localhost:11434"
                    oninput={(e) =>
                      handleChange('OLLAMA_HOST', (e.target as HTMLInputElement).value)}
                  />
                  {#if !isGlobal && isCollectionOverride('OLLAMA_HOST')}
                    <button
                      class="reset-btn"
                      title="Reset to inherited"
                      onclick={() => handleResetToInherited('OLLAMA_HOST')}
                    >
                      <span class="material-symbols-outlined">undo</span>
                    </button>
                  {/if}
                </div>
              </div>
            {/if}
          </div>
        {:else if currentSection === 'search'}
          <div class="section">
            <h2 class="section-title">Search Defaults</h2>
            <p class="section-explainer">{sectionExplainers.search}</p>
            <div class="field-group">
              <label class="field-label" for="setting-search-mode">
                Mode
                <span class="annotation">{getAnnotation('MDVDB_SEARCH_MODE')}</span>
              </label>
              <div class="field-row">
                <select
                  id="setting-search-mode"
                  class="field-select"
                  value={getConfigValue('MDVDB_SEARCH_MODE')}
                  onchange={(e) =>
                    handleChange('MDVDB_SEARCH_MODE', (e.target as HTMLSelectElement).value)}
                >
                  <option value="">— Default —</option>
                  <option value="hybrid">Hybrid</option>
                  <option value="semantic">Semantic</option>
                  <option value="lexical">Lexical</option>
                </select>
                {#if !isGlobal && isCollectionOverride('MDVDB_SEARCH_MODE')}
                  <button
                    class="reset-btn"
                    title="Reset to inherited"
                    onclick={() => handleResetToInherited('MDVDB_SEARCH_MODE')}
                  >
                    <span class="material-symbols-outlined">undo</span>
                  </button>
                {/if}
              </div>
            </div>
            <div class="field-group">
              <label class="field-label" for="setting-search-limit">
                Result Limit
                <span class="annotation">{getAnnotation('MDVDB_SEARCH_DEFAULT_LIMIT')}</span>
              </label>
              <div class="field-row">
                <input
                  id="setting-search-limit"
                  class="field-input field-input-sm"
                  type="number"
                  value={getConfigValue('MDVDB_SEARCH_DEFAULT_LIMIT')}
                  placeholder="10"
                  oninput={(e) =>
                    handleChange(
                      'MDVDB_SEARCH_DEFAULT_LIMIT',
                      (e.target as HTMLInputElement).value
                    )}
                />
                {#if !isGlobal && isCollectionOverride('MDVDB_SEARCH_DEFAULT_LIMIT')}
                  <button
                    class="reset-btn"
                    title="Reset to inherited"
                    onclick={() => handleResetToInherited('MDVDB_SEARCH_DEFAULT_LIMIT')}
                  >
                    <span class="material-symbols-outlined">undo</span>
                  </button>
                {/if}
              </div>
            </div>
            <div class="field-group">
              <label class="field-label" for="setting-search-min-score">
                Min Score
                <span class="annotation">{getAnnotation('MDVDB_SEARCH_MIN_SCORE')}</span>
              </label>
              <div class="field-row">
                <input
                  id="setting-search-min-score"
                  class="field-input field-input-sm"
                  type="number"
                  step="0.01"
                  value={getConfigValue('MDVDB_SEARCH_MIN_SCORE')}
                  placeholder="0.0"
                  oninput={(e) =>
                    handleChange('MDVDB_SEARCH_MIN_SCORE', (e.target as HTMLInputElement).value)}
                />
                {#if !isGlobal && isCollectionOverride('MDVDB_SEARCH_MIN_SCORE')}
                  <button
                    class="reset-btn"
                    title="Reset to inherited"
                    onclick={() => handleResetToInherited('MDVDB_SEARCH_MIN_SCORE')}
                  >
                    <span class="material-symbols-outlined">undo</span>
                  </button>
                {/if}
              </div>
            </div>
            <div class="field-group">
              <span class="field-label">
                Link Boosting
                <span class="annotation">{getAnnotation('MDVDB_SEARCH_BOOST_LINKS')}</span>
              </span>
              <div class="field-row">
                <label class="toggle-label">
                  <input
                    type="checkbox"
                    checked={getConfigValue('MDVDB_SEARCH_BOOST_LINKS') === 'true'}
                    onchange={(e) =>
                      handleChange(
                        'MDVDB_SEARCH_BOOST_LINKS',
                        (e.target as HTMLInputElement).checked ? 'true' : 'false'
                      )}
                  />
                  Boost results linked to top matches
                </label>
                {#if !isGlobal && isCollectionOverride('MDVDB_SEARCH_BOOST_LINKS')}
                  <button
                    class="reset-btn"
                    title="Reset to inherited"
                    onclick={() => handleResetToInherited('MDVDB_SEARCH_BOOST_LINKS')}
                  >
                    <span class="material-symbols-outlined">undo</span>
                  </button>
                {/if}
              </div>
            </div>
            {#if getConfigValue('MDVDB_SEARCH_BOOST_LINKS') === 'true'}
              <div class="field-group">
                <label class="field-label" for="setting-search-boost-hops">
                  Boost Hop Depth
                  <span class="annotation">{getAnnotation('MDVDB_SEARCH_BOOST_HOPS')}</span>
                </label>
                <div class="field-row">
                  <input
                    id="setting-search-boost-hops"
                    class="field-input field-input-sm"
                    type="number"
                    min="1"
                    max="3"
                    value={getConfigValue('MDVDB_SEARCH_BOOST_HOPS')}
                    placeholder="1"
                    oninput={(e) =>
                      handleChange('MDVDB_SEARCH_BOOST_HOPS', (e.target as HTMLInputElement).value)}
                  />
                  {#if !isGlobal && isCollectionOverride('MDVDB_SEARCH_BOOST_HOPS')}
                    <button
                      class="reset-btn"
                      title="Reset to inherited"
                      onclick={() => handleResetToInherited('MDVDB_SEARCH_BOOST_HOPS')}
                    >
                      <span class="material-symbols-outlined">undo</span>
                    </button>
                  {/if}
                </div>
                <div class="field-hint">
                  How many link hops to traverse for score boosting (1–3)
                </div>
              </div>
            {/if}
            <div class="field-group">
              <label class="field-label" for="setting-search-expand-graph">
                Graph Expansion Depth
                <span class="annotation">{getAnnotation('MDVDB_SEARCH_EXPAND_GRAPH')}</span>
              </label>
              <div class="field-row">
                <input
                  id="setting-search-expand-graph"
                  class="field-input field-input-sm"
                  type="number"
                  min="0"
                  max="3"
                  value={getConfigValue('MDVDB_SEARCH_EXPAND_GRAPH')}
                  placeholder="0"
                  oninput={(e) =>
                    handleChange('MDVDB_SEARCH_EXPAND_GRAPH', (e.target as HTMLInputElement).value)}
                />
                {#if !isGlobal && isCollectionOverride('MDVDB_SEARCH_EXPAND_GRAPH')}
                  <button
                    class="reset-btn"
                    title="Reset to inherited"
                    onclick={() => handleResetToInherited('MDVDB_SEARCH_EXPAND_GRAPH')}
                  >
                    <span class="material-symbols-outlined">undo</span>
                  </button>
                {/if}
              </div>
              <div class="field-hint">
                Include context from linked files in results (0 = disabled, 1–3 = hop depth)
              </div>
            </div>
            {#if Number(getConfigValue('MDVDB_SEARCH_EXPAND_GRAPH')) > 0}
              <div class="field-group">
                <label class="field-label" for="setting-search-expand-limit">
                  Expansion Limit Per Hop
                  <span class="annotation">{getAnnotation('MDVDB_SEARCH_EXPAND_LIMIT')}</span>
                </label>
                <div class="field-row">
                  <input
                    id="setting-search-expand-limit"
                    class="field-input field-input-sm"
                    type="number"
                    min="1"
                    max="10"
                    value={getConfigValue('MDVDB_SEARCH_EXPAND_LIMIT')}
                    placeholder="3"
                    oninput={(e) =>
                      handleChange(
                        'MDVDB_SEARCH_EXPAND_LIMIT',
                        (e.target as HTMLInputElement).value
                      )}
                  />
                  {#if !isGlobal && isCollectionOverride('MDVDB_SEARCH_EXPAND_LIMIT')}
                    <button
                      class="reset-btn"
                      title="Reset to inherited"
                      onclick={() => handleResetToInherited('MDVDB_SEARCH_EXPAND_LIMIT')}
                    >
                      <span class="material-symbols-outlined">undo</span>
                    </button>
                  {/if}
                </div>
                <div class="field-hint">Maximum graph context items per hop level (1–10)</div>
              </div>
            {/if}
            <div class="field-group">
              <span class="field-label">
                Time Decay
                <span class="annotation">{getAnnotation('MDVDB_SEARCH_DECAY')}</span>
              </span>
              <div class="field-row">
                <label class="toggle-label">
                  <input
                    type="checkbox"
                    checked={getConfigValue('MDVDB_SEARCH_DECAY') === 'true'}
                    onchange={(e) =>
                      handleChange(
                        'MDVDB_SEARCH_DECAY',
                        (e.target as HTMLInputElement).checked ? 'true' : 'false'
                      )}
                  />
                  Enable time decay
                </label>
                {#if !isGlobal && isCollectionOverride('MDVDB_SEARCH_DECAY')}
                  <button
                    class="reset-btn"
                    title="Reset to inherited"
                    onclick={() => handleResetToInherited('MDVDB_SEARCH_DECAY')}
                  >
                    <span class="material-symbols-outlined">undo</span>
                  </button>
                {/if}
              </div>
            </div>
            {#if getConfigValue('MDVDB_SEARCH_DECAY') === 'true'}
              <div class="field-group">
                <label class="field-label" for="setting-search-decay-half-life">
                  Half-Life (days)
                  <span class="annotation">{getAnnotation('MDVDB_SEARCH_DECAY_HALF_LIFE')}</span>
                </label>
                <div class="field-row">
                  <input
                    id="setting-search-decay-half-life"
                    class="field-input field-input-sm"
                    type="number"
                    value={getConfigValue('MDVDB_SEARCH_DECAY_HALF_LIFE')}
                    placeholder="90"
                    oninput={(e) =>
                      handleChange(
                        'MDVDB_SEARCH_DECAY_HALF_LIFE',
                        (e.target as HTMLInputElement).value
                      )}
                  />
                  {#if !isGlobal && isCollectionOverride('MDVDB_SEARCH_DECAY_HALF_LIFE')}
                    <button
                      class="reset-btn"
                      title="Reset to inherited"
                      onclick={() => handleResetToInherited('MDVDB_SEARCH_DECAY_HALF_LIFE')}
                    >
                      <span class="material-symbols-outlined">undo</span>
                    </button>
                  {/if}
                </div>
              </div>
              <div class="field-group">
                <label class="field-label" for="setting-search-decay-exclude">
                  Exclude Paths
                  <span class="annotation">{getAnnotation('MDVDB_SEARCH_DECAY_EXCLUDE')}</span>
                </label>
                <div class="field-row">
                  <input
                    id="setting-search-decay-exclude"
                    class="field-input"
                    type="text"
                    value={getConfigValue('MDVDB_SEARCH_DECAY_EXCLUDE')}
                    placeholder="docs/reference,wiki/glossary"
                    oninput={(e) =>
                      handleChange(
                        'MDVDB_SEARCH_DECAY_EXCLUDE',
                        (e.target as HTMLInputElement).value
                      )}
                  />
                  {#if !isGlobal && isCollectionOverride('MDVDB_SEARCH_DECAY_EXCLUDE')}
                    <button
                      class="reset-btn"
                      title="Reset to inherited"
                      onclick={() => handleResetToInherited('MDVDB_SEARCH_DECAY_EXCLUDE')}
                    >
                      <span class="material-symbols-outlined">undo</span>
                    </button>
                  {/if}
                </div>
                <div class="field-hint">
                  Comma-separated path prefixes immune to decay (evergreen content)
                </div>
              </div>
              <div class="field-group">
                <label class="field-label" for="setting-search-decay-include">
                  Include Paths
                  <span class="annotation">{getAnnotation('MDVDB_SEARCH_DECAY_INCLUDE')}</span>
                </label>
                <div class="field-row">
                  <input
                    id="setting-search-decay-include"
                    class="field-input"
                    type="text"
                    value={getConfigValue('MDVDB_SEARCH_DECAY_INCLUDE')}
                    placeholder="journal,daily"
                    oninput={(e) =>
                      handleChange(
                        'MDVDB_SEARCH_DECAY_INCLUDE',
                        (e.target as HTMLInputElement).value
                      )}
                  />
                  {#if !isGlobal && isCollectionOverride('MDVDB_SEARCH_DECAY_INCLUDE')}
                    <button
                      class="reset-btn"
                      title="Reset to inherited"
                      onclick={() => handleResetToInherited('MDVDB_SEARCH_DECAY_INCLUDE')}
                    >
                      <span class="material-symbols-outlined">undo</span>
                    </button>
                  {/if}
                </div>
                <div class="field-hint">
                  Comma-separated path prefixes where decay applies (whitelist). Empty = all files.
                  Exclude takes precedence.
                </div>
              </div>
            {/if}
          </div>
        {:else if currentSection === 'chunking'}
          <div class="section">
            <h2 class="section-title">Chunking</h2>
            <p class="section-explainer">{sectionExplainers.chunking}</p>
            <div class="field-group">
              <label class="field-label" for="setting-chunk-max-tokens">
                Max Tokens
                <span class="annotation">{getAnnotation('MDVDB_CHUNK_MAX_TOKENS')}</span>
              </label>
              <div class="field-row">
                <input
                  id="setting-chunk-max-tokens"
                  class="field-input field-input-sm"
                  type="number"
                  value={getConfigValue('MDVDB_CHUNK_MAX_TOKENS')}
                  placeholder="512"
                  oninput={(e) =>
                    handleChange('MDVDB_CHUNK_MAX_TOKENS', (e.target as HTMLInputElement).value)}
                />
                {#if !isGlobal && isCollectionOverride('MDVDB_CHUNK_MAX_TOKENS')}
                  <button
                    class="reset-btn"
                    title="Reset to inherited"
                    onclick={() => handleResetToInherited('MDVDB_CHUNK_MAX_TOKENS')}
                  >
                    <span class="material-symbols-outlined">undo</span>
                  </button>
                {/if}
              </div>
            </div>
            <div class="field-group">
              <label class="field-label" for="setting-chunk-overlap-tokens">
                Overlap
                <span class="annotation">{getAnnotation('MDVDB_CHUNK_OVERLAP_TOKENS')}</span>
              </label>
              <div class="field-row">
                <input
                  id="setting-chunk-overlap-tokens"
                  class="field-input field-input-sm"
                  type="number"
                  value={getConfigValue('MDVDB_CHUNK_OVERLAP_TOKENS')}
                  placeholder="50"
                  oninput={(e) =>
                    handleChange(
                      'MDVDB_CHUNK_OVERLAP_TOKENS',
                      (e.target as HTMLInputElement).value
                    )}
                />
                {#if !isGlobal && isCollectionOverride('MDVDB_CHUNK_OVERLAP_TOKENS')}
                  <button
                    class="reset-btn"
                    title="Reset to inherited"
                    onclick={() => handleResetToInherited('MDVDB_CHUNK_OVERLAP_TOKENS')}
                  >
                    <span class="material-symbols-outlined">undo</span>
                  </button>
                {/if}
              </div>
            </div>
            <div class="field-group">
              <label class="field-label" for="setting-cluster-granularity">
                Cluster Granularity
                {#if isGlobal}
                  <span class="annotation">{getAnnotation('MDVDB_CLUSTER_GRANULARITY')}</span>
                {/if}
              </label>
              <div class="field-row slider-row">
                <span class="slider-label">Coarse</span>
                <input
                  id="setting-cluster-granularity"
                  class="field-slider"
                  type="range"
                  min="0.25"
                  max="4"
                  step="0.25"
                  value={isGlobal
                    ? getConfigValue('MDVDB_CLUSTER_GRANULARITY') || '1'
                    : String(clusterGranularity)}
                  oninput={(e) => {
                    const v = (e.target as HTMLInputElement).value
                    if (isGlobal) handleChange('MDVDB_CLUSTER_GRANULARITY', v)
                    else clusterGranularity = Number(v)
                  }}
                  onchange={(e) => {
                    if (!isGlobal) handleGranularityChange((e.target as HTMLInputElement).value)
                  }}
                />
                <span class="slider-label">Fine</span>
                <span class="slider-value"
                  >{isGlobal
                    ? getConfigValue('MDVDB_CLUSTER_GRANULARITY') || '1.0'
                    : clusterGranularity}x</span
                >
              </div>
              <div class="field-hint">
                Controls the number of topic clusters. Higher = more, finer-grained clusters.
              </div>
              {#if !isGlobal}
                <div class="field-notice">
                  <span class="material-symbols-outlined notice-icon">info</span>
                  Written directly to the collection config. Changing it requires a full reindex to take
                  effect.
                </div>
              {/if}
            </div>
          </div>
        {:else if currentSection === 'clusters' && !isGlobal}
          <div class="section">
            <div class="section-header-row">
              <h2 class="section-title">
                Topics
                <span class="topic-scope-heading">· {selectedTopicScopeName}</span>
              </h2>
              <button
                class="btn-icon"
                onclick={handleAddCluster}
                title={selectedTopicShardId
                  ? `Add topic to ${selectedTopicScopeName}`
                  : 'Add collection topic'}
              >
                <span class="material-symbols-outlined">add</span>
              </button>
            </div>
            <p class="section-explainer">{sectionExplainers.clusters}</p>

            <div class="topic-scope-picker">
              <span class="field-label">Topic Scope</span>
              <div class="topic-scope-tree" role="tree" aria-label="Topic scope">
                <button
                  type="button"
                  class="topic-scope-row"
                  class:active={selectedTopicShardId === null}
                  role="treeitem"
                  aria-level="1"
                  aria-selected={selectedTopicShardId === null}
                  onclick={() => handleTopicScopeSelect(null)}
                >
                  <span class="material-symbols-outlined" aria-hidden="true">folder_open</span>
                  <span>Collection-wide Topics</span>
                </button>
                {#each topicScopeRows as row (row.shard.id)}
                  <button
                    type="button"
                    class="topic-scope-row shard-scope-row"
                    class:active={selectedTopicShardId === row.shard.id}
                    class:missing={!row.shard.exists}
                    role="treeitem"
                    aria-level={row.depth + 2}
                    aria-selected={selectedTopicShardId === row.shard.id}
                    style:padding-left={`${12 + (row.depth + 1) * 16}px`}
                    title={row.shard.exists
                      ? `${row.shard.name} Topics`
                      : `Missing folder: ${row.shard.path}. Topic definitions remain editable.`}
                    onclick={() => handleTopicScopeSelect(row.shard.id)}
                  >
                    <ShardIcon size={15} />
                    <span>{row.shard.name}</span>
                    {#if !row.shard.exists}
                      <span
                        class="material-symbols-outlined topic-scope-warning"
                        aria-label="Missing folder">warning</span
                      >
                    {/if}
                  </button>
                {/each}
              </div>
              <p class="field-hint">
                Collection Topics apply at the root. Each Shard keeps its own local definitions.
              </p>
            </div>

            {#if selectedTopicShard?.exists === false}
              <div class="field-notice topics-banner missing-shard-topics" role="status">
                <span class="material-symbols-outlined notice-icon">warning</span>
                <span class="topics-banner-text">
                  This Shard folder is missing. Its local Topic definitions remain editable, but
                  computed assignments are unavailable until the folder is restored or retargeted.
                </span>
              </div>
            {/if}

            {#if showLegacyImport}
              <div class="field-notice topics-banner">
                <span class="material-symbols-outlined notice-icon">history</span>
                <span class="topics-banner-text"
                  >Legacy cluster definitions found in the old config format.</span
                >
                <button class="action-btn" onclick={handleLegacyImport} disabled={migratingTopics}>
                  {migratingTopics ? 'Importing…' : 'Import'}
                </button>
              </div>
            {/if}

            {#if currentTopicsNeedIngest}
              <div class="field-notice topics-banner">
                <span class="material-symbols-outlined notice-icon">info</span>
                <span class="topics-banner-text"
                  >Topic changes require a re-ingest to take effect.</span
                >
                {#if targetCollection && targetCollection.id === currentActiveCollectionId}
                  <button
                    class="action-btn"
                    onclick={handleTopicsReingest}
                    disabled={currentIngestRunning || selectedTopicShard?.exists === false}
                  >
                    {currentIngestRunning ? 'Ingesting…' : 'Re-ingest collection'}
                  </button>
                {/if}
              </div>
            {/if}

            {#if topicsError}
              <p class="field-error">{topicsError}</p>
            {/if}
            {#if currentTopicLoadErrors.definitions}
              <div class="field-notice topics-banner topic-load-error" role="alert">
                <span class="material-symbols-outlined notice-icon">error</span>
                <span class="topics-banner-text">
                  Topic definitions could not be refreshed: {currentTopicLoadErrors.definitions}
                  Existing definitions are shown where available.
                </span>
              </div>
            {/if}
            {#if selectedTopicShard?.exists !== false && (currentTopicLoadErrors.summaries || currentTopicLoadErrors.unassigned)}
              <div class="field-notice topics-banner topic-load-error" role="status">
                <span class="material-symbols-outlined notice-icon">info</span>
                <span class="topics-banner-text">
                  Computed Topic assignments are unavailable.
                  {currentTopicLoadErrors.summaries ?? currentTopicLoadErrors.unassigned}
                </span>
              </div>
            {/if}

            {#if currentTopicsLoading && currentTopicDefs.length === 0}
              <p class="empty-state">Loading Topics…</p>
            {:else if currentTopicDefs.length === 0}
              <p class="empty-state">
                {selectedTopicShardId
                  ? 'No local Topics defined for this Shard. Click + to add one.'
                  : 'No collection-wide Topics defined. Click + to add one.'}
              </p>
            {:else}
              <div class="cluster-list">
                {#each currentTopicDefs as def, i}
                  {@const summary = getTopicSummary(def.name)}
                  <div class="cluster-card">
                    <div class="cluster-card-header">
                      <span class="cluster-name">{def.name}</span>
                      <span class="threshold-chip">
                        {def.threshold != null
                          ? `custom ${def.threshold.toFixed(2)}`
                          : 'global floor'}
                      </span>
                      <div class="cluster-actions">
                        <button
                          class="btn-icon btn-icon-sm"
                          onclick={() => handleEditCluster(i)}
                          title="Edit"
                        >
                          <span class="material-symbols-outlined">edit</span>
                        </button>
                        <button
                          class="btn-icon btn-icon-sm"
                          onclick={() => handleRemoveCluster(i)}
                          title="Remove"
                        >
                          <span class="material-symbols-outlined">close</span>
                        </button>
                      </div>
                    </div>
                    {#if def.description}
                      <div class="cluster-description">{def.description}</div>
                    {/if}
                    {#if def.seeds.length > 0}
                      <div class="cluster-seeds">Seeds: {def.seeds.join(', ')}</div>
                    {/if}
                    {#if summary}
                      <div class="cluster-doc-count">
                        {summary.document_count}
                        {summary.document_count === 1 ? 'doc' : 'docs'}{summary.mean_score != null
                          ? ` · avg ${Math.round(summary.mean_score * 100)}%`
                          : ''}
                      </div>
                    {/if}
                  </div>
                {/each}
              </div>
            {/if}

            {#if currentTopicUnassigned && selectedTopicShard?.exists !== false}
              <div class="unassigned-row">
                <span class="material-symbols-outlined unassigned-icon">scatter_plot</span>
                Unassigned: {currentTopicUnassigned.count}
              </div>
            {/if}

            <div class="field-group" style="margin-top: 20px;">
              <label class="field-label" for="setting-topics-floor"
                >Collection-wide Similarity Floor</label
              >
              <div class="field-row slider-row">
                <span class="slider-label">Loose</span>
                <input
                  id="setting-topics-floor"
                  class="field-slider"
                  type="range"
                  min="0"
                  max="0.9"
                  step="0.05"
                  value={topicsFloor}
                  oninput={(e) => (topicsFloor = Number((e.target as HTMLInputElement).value))}
                  onchange={(e) =>
                    handleTopicsFloorChange(Number((e.target as HTMLInputElement).value))}
                />
                <span class="slider-label">Strict</span>
                <span class="slider-value">{topicsFloor.toFixed(2)}</span>
              </div>
              <div class="field-hint">
                Minimum similarity shared by the collection and every Shard. Topics with a custom
                threshold override this.
              </div>
            </div>

            <div class="field-group">
              <label class="field-label" for="setting-clustering-algorithm"
                >Collection-wide Clustering Algorithm</label
              >
              <div class="field-row">
                <select
                  id="setting-clustering-algorithm"
                  class="field-select"
                  value={clusteringAlgorithm}
                  onchange={(e) => handleAlgorithmChange((e.target as HTMLSelectElement).value)}
                >
                  <option value="leiden">Leiden (default)</option>
                  <option value="kmeans">K-means</option>
                </select>
              </div>
              <div class="field-hint">
                Algorithm shared by collection and Shard analysis. Changing it requires a collection
                re-ingest.
              </div>
            </div>
          </div>

          {#if clusterModalOpen}
            <CustomClusterModal
              existingDef={clusterEditIndex !== null ? currentTopicDefs[clusterEditIndex] : null}
              existingNames={currentTopicDefs
                .map((d) => d.name)
                .filter((_, i) => i !== clusterEditIndex)}
              onsave={handleClusterModalSave}
              onclose={handleClusterModalClose}
            />
          {/if}
        {:else if currentSection === 'skills' && !isGlobal && targetCollection}
          <CollectionSkillsSettings collectionId={targetCollection.id} />
        {:else if currentSection === 'terminal' && isGlobal}
          <div class="section">
            <h2 class="section-title">Terminal</h2>
            <p class="section-explainer">{sectionExplainers.terminal}</p>

            <div class="field-group">
              <label class="field-label" for="terminal-shell-path">Shell Path</label>
              <p class="field-hint">
                Absolute path to the shell binary. Leave blank to use your system default.
              </p>
              <input
                id="terminal-shell-path"
                type="text"
                class="field-input"
                placeholder="/bin/zsh"
                value={terminalShellPath}
                oninput={(e) => saveTerminalShellPath((e.currentTarget as HTMLInputElement).value)}
              />
            </div>

            <div class="field-group">
              <label class="field-label" for="terminal-shell-args">Shell Arguments</label>
              <p class="field-hint">Space-separated arguments passed to the shell on launch.</p>
              <input
                id="terminal-shell-args"
                type="text"
                class="field-input"
                placeholder="-l"
                value={terminalShellArgs}
                oninput={(e) => saveTerminalShellArgs((e.currentTarget as HTMLInputElement).value)}
              />
            </div>

            <div class="field-group">
              <span class="field-label">Terminal Font Size</span>
              <div class="field-row font-size-row">
                <button
                  class="font-btn"
                  onclick={() => adjustTerminalFontSize(-1)}
                  disabled={terminalFontSize <= 10}
                >
                  <span class="material-symbols-outlined">remove</span>
                </button>
                <span class="font-size-value">{terminalFontSize}px</span>
                <button
                  class="font-btn"
                  onclick={() => adjustTerminalFontSize(1)}
                  disabled={terminalFontSize >= 24}
                >
                  <span class="material-symbols-outlined">add</span>
                </button>
              </div>
            </div>
          </div>
        {:else if currentSection === 'appearance' && isGlobal}
          <div class="section">
            <h2 class="section-title">Appearance</h2>
            <p class="section-explainer">{sectionExplainers.appearance}</p>
            <div class="field-group">
              <span class="field-label">Theme</span>
              <div class="theme-picker">
                <button
                  class="theme-btn"
                  class:active={currentGlobalTheme === 'light'}
                  onclick={() => setGlobalTheme('light')}
                >
                  <span class="material-symbols-outlined">light_mode</span> Light
                </button>
                <button
                  class="theme-btn"
                  class:active={currentGlobalTheme === 'dark'}
                  onclick={() => setGlobalTheme('dark')}
                >
                  <span class="material-symbols-outlined">dark_mode</span> Dark
                </button>
                <button
                  class="theme-btn"
                  class:active={currentGlobalTheme === 'auto'}
                  onclick={() => setGlobalTheme('auto')}
                >
                  <span class="material-symbols-outlined">contrast</span> Auto
                </button>
              </div>
            </div>
            <div class="field-group">
              <span class="field-label">Editor Font Size</span>
              <div class="field-row font-size-row">
                <button
                  class="font-btn"
                  onclick={() => adjustFontSize(-1)}
                  disabled={fontSize <= 10}
                >
                  <span class="material-symbols-outlined">remove</span>
                </button>
                <span class="font-size-value">{fontSize}px</span>
                <button
                  class="font-btn"
                  onclick={() => adjustFontSize(1)}
                  disabled={fontSize >= 24}
                >
                  <span class="material-symbols-outlined">add</span>
                </button>
              </div>
            </div>
            <div class="field-group">
              <span class="field-label">Primary Accent Color</span>
              <p class="field-hint">Changes the accent color used throughout the app.</p>
              <ColorPicker
                value={currentGlobalColor}
                defaultColor="#00E5FF"
                onchange={(hex) => setGlobalAccentColor(hex)}
                showReset={true}
              />
            </div>
            <div class="field-group">
              <span class="field-label">External Changes</span>
              <div class="field-row">
                <label class="toggle-label">
                  <input
                    type="checkbox"
                    checked={autoShowDiff}
                    onchange={(e) =>
                      handleAutoShowDiffChange((e.target as HTMLInputElement).checked)}
                  />
                  Automatically show diff when a file with unsaved changes is modified on disk
                </label>
              </div>
            </div>
          </div>
        {:else if currentSection === 'appearance' && !isGlobal}
          <div class="section">
            <h2 class="section-title">Appearance</h2>
            <p class="section-explainer">Visual preferences for this collection.</p>
            <div class="field-group">
              <span class="field-label">
                Theme
                <span class="annotation"
                  >{currentCollectionTheme ? '(overridden)' : '(inherited from global)'}</span
                >
              </span>
              <div class="theme-picker">
                <button
                  class="theme-btn"
                  class:active={currentCollectionTheme === 'light'}
                  onclick={() =>
                    targetCollection && setCollectionThemeOverride(targetCollection.id, 'light')}
                >
                  <span class="material-symbols-outlined">light_mode</span> Light
                </button>
                <button
                  class="theme-btn"
                  class:active={currentCollectionTheme === 'dark'}
                  onclick={() =>
                    targetCollection && setCollectionThemeOverride(targetCollection.id, 'dark')}
                >
                  <span class="material-symbols-outlined">dark_mode</span> Dark
                </button>
                <button
                  class="theme-btn"
                  class:active={currentCollectionTheme === 'auto'}
                  onclick={() =>
                    targetCollection && setCollectionThemeOverride(targetCollection.id, 'auto')}
                >
                  <span class="material-symbols-outlined">contrast</span> Auto
                </button>
                {#if currentCollectionTheme}
                  <button
                    class="theme-btn reset"
                    onclick={() =>
                      targetCollection && setCollectionThemeOverride(targetCollection.id, null)}
                  >
                    <span class="material-symbols-outlined">undo</span> Reset
                  </button>
                {/if}
              </div>
            </div>
            <div class="field-group">
              <span class="field-label">
                Primary Accent Color
                <span class="annotation"
                  >{currentCollectionColor ? '(overridden)' : '(inherited from global)'}</span
                >
              </span>
              <ColorPicker
                value={currentCollectionColor}
                defaultColor={currentGlobalColor ?? '#00E5FF'}
                onchange={(hex) => {
                  if (targetCollection) {
                    setCollectionAccentColor(targetCollection.id, hex)
                  }
                }}
                showReset={true}
                showInheritedHint={currentCollectionColor === null}
              />
            </div>
          </div>
        {:else if currentSection === 'about' && isGlobal}
          <div class="section">
            <h2 class="section-title">About</h2>
            <p class="section-explainer">{sectionExplainers.about}</p>
            <div class="about-intro">
              <div class="about-mark" aria-hidden="true">T</div>
              <div>
                <h3>{APP_NAME}</h3>
                <p>{APP_DESCRIPTION}</p>
              </div>
            </div>
            <div class="about-versions">
              <div class="about-version">
                <span class="field-label">App Version</span>
                <div class="field-value mono">{appVersion || 'Unknown'}</div>
              </div>
              <div class="about-version">
                <span class="field-label">mdvdb CLI Version</span>
                <div class="field-value mono">{cliVersion || 'Unknown'}</div>
              </div>
            </div>
            <div class="field-group">
              <span class="field-label">Source Code</span>
              <div class="about-links">
                <button
                  class="about-link"
                  onclick={() => window.api.openExternalUrl(TESSERACT_REPOSITORY_URL)}
                >
                  <span class="material-symbols-outlined" aria-hidden="true">desktop_windows</span>
                  <span class="about-link-copy">
                    <strong>Tesseract</strong>
                    <span>Desktop app repository</span>
                  </span>
                  <span class="material-symbols-outlined about-link-open" aria-hidden="true"
                    >open_in_new</span
                  >
                </button>
                <button
                  class="about-link"
                  onclick={() => window.api.openExternalUrl(MDVDB_REPOSITORY_URL)}
                >
                  <span class="material-symbols-outlined" aria-hidden="true">terminal</span>
                  <span class="about-link-copy">
                    <strong>mdvdb CLI</strong>
                    <span>Database engine and CLI repository</span>
                  </span>
                  <span class="material-symbols-outlined about-link-open" aria-hidden="true"
                    >open_in_new</span
                  >
                </button>
              </div>
            </div>
            <div class="field-group">
              <span class="field-label">Created By</span>
              <div class="about-credit">
                <strong>{AUTHOR_NAME}</strong>
                <button onclick={() => window.api.openExternalUrl(COMPANY_WEBSITE_URL)}>
                  {COMPANY_NAME}
                  <span class="material-symbols-outlined" aria-hidden="true">open_in_new</span>
                </button>
              </div>
            </div>
            <div class="field-group">
              <span class="field-label">Keyboard Shortcuts</span>
              <button class="action-btn" onclick={() => shortcutsModalOpen.set(true)}>
                <span class="material-symbols-outlined">keyboard</span>
                View Shortcuts
              </button>
            </div>
          </div>
        {/if}

        {#if currentIsDirty || currentSaveStatus}
          <div class="settings-action-bar" aria-live="polite">
            {#if currentSaveStatus}
              <div class="save-toast" class:error={currentSaveStatus === 'error'}>
                <span class="material-symbols-outlined save-toast-icon">
                  {currentSaveStatus === 'saved' ? 'check_circle' : 'error'}
                </span>
                {currentSaveStatus === 'saved' ? 'Settings saved' : 'Failed to save'}
              </div>
            {/if}
            {#if currentIsDirty}
              <div class="action-bar-buttons">
                <button class="discard-btn" onclick={handleDiscard} disabled={saving}>
                  Discard
                </button>
                <button class="save-btn" onclick={handleSaveAll} disabled={saving}>
                  <span class="material-symbols-outlined save-btn-icon">save</span>
                  {saving ? 'Saving...' : 'Save'}
                </button>
              </div>
            {/if}
          </div>
        {/if}
      </div>
    </div>
  </div>
</div>

<style>
  .settings-overlay {
    position: fixed;
    inset: 0;
    z-index: var(--z-overlay, 40);
    background: rgba(0, 0, 0, 0.6);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 32px;
    animation: overlay-in 150ms ease-out;
  }

  @keyframes overlay-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .settings-overlay {
      animation: none;
    }
  }

  .settings-panel {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    background: var(--color-bg, #09090b);
    color: var(--color-text, #e4e4e7);
    border-radius: 12px;
    border: 1px solid var(--color-border, #27272a);
    box-shadow: 0 24px 48px rgba(0, 0, 0, 0.4);
    overflow: hidden;
  }

  .settings-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 16px 24px;
    border-bottom: 1px solid var(--color-border, #27272a);
  }

  .settings-title {
    font-size: var(--text-lg, 16px);
    font-weight: var(--weight-bold, 700);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    margin: 0;
  }

  .settings-action-bar {
    position: sticky;
    bottom: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 0;
    margin-top: 24px;
    border-top: 1px solid var(--color-border, #27272a);
    background: var(--color-bg, #09090b);
    animation: bar-in 150ms ease-out;
  }

  .action-bar-buttons {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-left: auto;
  }

  .save-toast {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--text-xs, 10px);
    font-weight: var(--weight-bold, 700);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #22c55e;
    animation: toast-in 150ms ease-out;
  }

  .save-toast.error {
    color: #ef4444;
  }

  .update-hint {
    color: #f59e0b;
  }

  .plaintext-warning {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    margin-top: 8px;
    padding: 10px 12px;
    border: 1px solid rgba(245, 158, 11, 0.35);
    border-radius: var(--radius-sm, 2px);
    background: rgba(245, 158, 11, 0.08);
    color: #f59e0b;
    font-size: var(--text-xs, 10px);
    line-height: 1.5;
  }

  .plaintext-warning .material-symbols-outlined {
    flex-shrink: 0;
    font-size: 16px;
  }

  .plaintext-warning code {
    color: inherit;
  }

  .save-toast-icon {
    font-size: 16px;
  }

  @keyframes bar-in {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  @keyframes toast-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .settings-action-bar,
    .save-toast {
      animation: none;
    }
  }

  .save-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 16px;
    background: var(--color-primary, #00e5ff);
    border: none;
    border-radius: var(--radius-sm, 2px);
    color: #000;
    font-family: inherit;
    font-size: var(--text-xs, 10px);
    font-weight: var(--weight-bold, 700);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    cursor: pointer;
    transition: opacity var(--transition-fast, 150ms ease);
  }

  .save-btn:hover:not(:disabled) {
    opacity: 0.85;
  }

  .save-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .save-btn-icon {
    font-size: 14px;
  }

  .discard-btn {
    padding: 6px 14px;
    background: none;
    border: 1px solid var(--color-border, #27272a);
    border-radius: var(--radius-sm, 2px);
    color: var(--color-text-dim, #71717a);
    font-family: inherit;
    font-size: var(--text-xs, 10px);
    font-weight: var(--weight-bold, 700);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    cursor: pointer;
    transition:
      color var(--transition-fast, 150ms ease),
      border-color var(--transition-fast, 150ms ease);
  }

  .discard-btn:hover:not(:disabled) {
    color: var(--color-text, #e4e4e7);
    border-color: var(--color-border-hover, #3f3f46);
  }

  .discard-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .close-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    background: none;
    border: 1px solid var(--color-border, #27272a);
    border-radius: var(--radius-sm, 2px);
    color: var(--color-text-dim, #71717a);
    cursor: pointer;
    transition:
      color var(--transition-fast, 150ms ease),
      border-color var(--transition-fast, 150ms ease);
  }

  .close-btn:hover {
    color: var(--color-text-white, #fff);
    border-color: var(--color-border-hover, #3f3f46);
  }

  .settings-body {
    display: flex;
    flex: 1;
    overflow: hidden;
  }

  .settings-nav {
    display: flex;
    flex-direction: column;
    width: 200px;
    min-width: 200px;
    border-right: 1px solid var(--color-border, #27272a);
    padding: 8px 0;
    overflow-y: auto;
  }

  .nav-item {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 16px;
    background: none;
    border: none;
    color: var(--color-text-dim, #71717a);
    font-family: inherit;
    font-size: var(--text-sm, 12px);
    text-align: left;
    cursor: pointer;
    transition:
      color var(--transition-fast, 150ms ease),
      background var(--transition-fast, 150ms ease);
  }

  .nav-item:hover {
    color: var(--color-text, #e4e4e7);
    background: var(--color-surface, #161617);
  }

  .nav-item.active {
    color: var(--color-primary, #00e5ff);
    background: var(--color-surface, #161617);
  }

  .nav-icon {
    font-size: 18px;
  }

  .nav-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .nav-section-header {
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: var(--color-text-dim, #71717a);
    padding: 16px 16px 8px;
    margin-top: 8px;
    border-top: 1px solid var(--color-border, #27272a);
  }

  .settings-content {
    flex: 1;
    padding: 24px;
    overflow-y: auto;
  }

  .page-title {
    font-size: var(--text-lg, 16px);
    font-weight: var(--weight-bold, 700);
    margin: 0 0 8px 0;
  }

  .page-explainer {
    font-size: var(--text-sm, 12px);
    color: var(--color-text-dim, #71717a);
    margin: 0 0 20px 0;
    line-height: 1.5;
  }

  .section-tabs {
    display: flex;
    gap: 0;
    margin-bottom: 20px;
    border-bottom: 1px solid var(--color-border, #27272a);
    flex-wrap: wrap;
  }

  .section-tab {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 14px;
    background: none;
    border: none;
    border-bottom: 2px solid transparent;
    color: var(--color-text-dim, #71717a);
    font-family: inherit;
    font-size: var(--text-xs, 10px);
    font-weight: var(--weight-bold, 700);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    cursor: pointer;
    transition:
      color var(--transition-fast, 150ms ease),
      border-color var(--transition-fast, 150ms ease);
  }

  .section-tab:hover {
    color: var(--color-text, #e4e4e7);
  }

  .section-tab.active {
    color: var(--color-primary, #00e5ff);
    border-bottom-color: var(--color-primary, #00e5ff);
  }

  .section-tab .material-symbols-outlined {
    font-size: 14px;
  }

  .section {
    max-width: 480px;
  }

  .section-title {
    font-size: var(--text-base, 14px);
    font-weight: var(--weight-bold, 700);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    margin: 0 0 6px 0;
  }

  .section-explainer {
    font-size: var(--text-xs, 10px);
    color: var(--color-text-dim, #71717a);
    margin: 0 0 16px 0;
    line-height: 1.5;
  }

  .field-group {
    margin-bottom: 16px;
  }

  .field-label {
    display: block;
    font-size: var(--text-xs, 10px);
    font-weight: var(--weight-bold, 700);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--color-text-dim, #71717a);
    margin-bottom: 6px;
  }

  .annotation {
    font-weight: 400;
    text-transform: none;
    letter-spacing: normal;
    color: var(--color-primary, #00e5ff);
    font-size: var(--text-xs, 10px);
  }

  .field-value {
    font-size: var(--text-sm, 12px);
    color: var(--color-text, #e4e4e7);
  }

  .field-value.mono {
    font-family: var(--font-mono, 'JetBrains Mono', monospace);
  }

  .about-intro {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 14px;
    margin-bottom: 16px;
    background: var(--color-surface, #161617);
    border: 1px solid var(--color-border, #27272a);
    border-radius: var(--radius-md, 6px);
  }

  .about-mark {
    display: grid;
    place-items: center;
    width: 42px;
    height: 42px;
    flex: 0 0 auto;
    border: 1px solid color-mix(in srgb, var(--color-primary, #00e5ff) 45%, transparent);
    border-radius: var(--radius-md, 6px);
    color: var(--color-primary, #00e5ff);
    font-family: var(--font-mono, 'JetBrains Mono', monospace);
    font-size: 20px;
    font-weight: var(--weight-bold, 700);
  }

  .about-intro h3 {
    margin: 0 0 3px;
    font-size: var(--text-base, 14px);
  }

  .about-intro p {
    margin: 0;
    color: var(--color-text-dim, #71717a);
    font-size: var(--text-sm, 12px);
    line-height: 1.45;
  }

  .about-versions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
    margin-bottom: 16px;
  }

  .about-version {
    padding: 10px 12px;
    background: var(--color-surface-dark, #0a0a0a);
    border: 1px solid var(--color-border, #27272a);
    border-radius: var(--radius-md, 6px);
  }

  .about-version .field-label {
    margin-bottom: 4px;
  }

  .about-links {
    display: grid;
    gap: 8px;
  }

  .about-link {
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 10px 12px;
    background: none;
    border: 1px solid var(--color-border, #27272a);
    border-radius: var(--radius-md, 6px);
    color: var(--color-text, #e4e4e7);
    font-family: inherit;
    text-align: left;
    cursor: pointer;
  }

  .about-link:hover {
    background: var(--color-surface, #161617);
    border-color: color-mix(in srgb, var(--color-primary, #00e5ff) 35%, var(--color-border));
  }

  .about-link > .material-symbols-outlined:first-child {
    color: var(--color-primary, #00e5ff);
    font-size: 18px;
  }

  .about-link-copy {
    display: grid;
    gap: 2px;
  }

  .about-link-copy strong {
    font-size: var(--text-sm, 12px);
  }

  .about-link-copy span {
    color: var(--color-text-dim, #71717a);
    font-size: var(--text-xs, 10px);
  }

  .about-link-open {
    color: var(--color-text-dim, #71717a);
    font-size: 16px;
  }

  .about-credit {
    display: grid;
    gap: 5px;
    font-size: var(--text-sm, 12px);
  }

  .about-credit button {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    justify-self: start;
    padding: 0;
    background: none;
    border: 0;
    color: var(--color-primary, #00e5ff);
    font: inherit;
    cursor: pointer;
  }

  .about-credit .material-symbols-outlined {
    font-size: 14px;
  }

  .field-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .field-input {
    flex: 1;
    padding: 6px 12px;
    background: var(--color-surface-darker, #0a0a0a);
    border: 1px solid var(--color-border, #27272a);
    border-radius: var(--radius-md, 6px);
    font-family: var(--font-mono, 'JetBrains Mono', monospace);
    font-size: var(--text-sm, 12px);
    color: var(--color-text-white, #fff);
    outline: none;
    transition: border-color var(--transition-fast, 150ms ease);
  }

  .field-input:focus {
    border-color: var(--color-primary, #00e5ff);
  }

  .field-input-sm {
    max-width: 120px;
  }

  .field-select {
    flex: 1;
    padding: 6px 12px;
    background: var(--color-surface-darker, #0a0a0a);
    border: 1px solid var(--color-border, #27272a);
    border-radius: var(--radius-md, 6px);
    font-family: var(--font-mono, 'JetBrains Mono', monospace);
    font-size: var(--text-sm, 12px);
    color: var(--color-text-white, #fff);
    outline: none;
    cursor: pointer;
  }

  .field-select:focus {
    border-color: var(--color-primary, #00e5ff);
  }

  .field-hint {
    font-size: var(--text-xs, 10px);
    color: var(--color-text-dim, #71717a);
    margin-top: 4px;
  }

  .provider-actions {
    margin-top: 8px;
  }

  .success-hint {
    color: var(--color-success, #22c55e);
  }

  .error-hint {
    color: var(--color-danger, #ef4444);
  }

  .config-textarea {
    min-height: 96px;
    resize: vertical;
  }

  .checkbox-label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 0;
    white-space: nowrap;
  }

  .action-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 14px;
    background: var(--color-surface, #161617);
    border: 1px solid var(--color-border, #27272a);
    border-radius: var(--radius-sm, 2px);
    color: var(--color-text, #e4e4e7);
    font-family: inherit;
    font-size: var(--text-sm, 12px);
    font-weight: var(--weight-bold, 700);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    cursor: pointer;
    transition:
      background var(--transition-fast, 150ms ease),
      border-color var(--transition-fast, 150ms ease);
  }

  .action-btn:hover:not(:disabled) {
    background: var(--color-surface-dark, #0a0a0a);
    border-color: var(--color-border-hover, #3f3f46);
  }

  .action-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .icon-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    background: none;
    border: 1px solid var(--color-border, #27272a);
    border-radius: var(--radius-sm, 2px);
    color: var(--color-text-dim, #71717a);
    cursor: pointer;
    transition: color var(--transition-fast, 150ms ease);
  }

  .icon-btn:hover {
    color: var(--color-text-white, #fff);
  }

  .reset-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    background: none;
    border: none;
    color: var(--color-text-dim, #71717a);
    cursor: pointer;
    padding: 0;
    transition: color var(--transition-fast, 150ms ease);
  }

  .reset-btn:hover {
    color: var(--color-primary, #00e5ff);
  }

  .reset-btn .material-symbols-outlined {
    font-size: 16px;
  }

  .toggle-label {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--text-sm, 12px);
    color: var(--color-text, #e4e4e7);
    cursor: pointer;
  }

  .toggle-label input[type='checkbox'] {
    accent-color: var(--color-primary, #00e5ff);
  }

  .theme-picker {
    display: flex;
    gap: 6px;
  }

  .theme-btn {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 6px 12px;
    background: var(--color-surface, #161617);
    border: 1px solid var(--color-border, #27272a);
    border-radius: var(--radius-sm, 4px);
    color: var(--color-text-dim, #71717a);
    font-size: var(--text-xs, 10px);
    font-family: inherit;
    cursor: pointer;
    transition: all var(--transition-fast, 150ms ease);
  }

  .theme-btn:hover {
    border-color: var(--color-border-hover, #3f3f46);
    color: var(--color-text, #e4e4e7);
  }

  .theme-btn.active {
    background: var(--color-primary-dim, rgba(0, 229, 255, 0.1));
    border-color: var(--color-primary, #00e5ff);
    color: var(--color-primary, #00e5ff);
  }

  .theme-btn.reset {
    color: var(--color-text-dim, #71717a);
    border-style: dashed;
  }

  .theme-btn .material-symbols-outlined {
    font-size: 16px;
  }

  .font-size-row {
    gap: 12px;
  }

  .font-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    background: var(--color-surface, #161617);
    border: 1px solid var(--color-border, #27272a);
    border-radius: var(--radius-sm, 2px);
    color: var(--color-text, #e4e4e7);
    cursor: pointer;
    transition: background var(--transition-fast, 150ms ease);
  }

  .font-btn:hover:not(:disabled) {
    background: var(--color-surface-dark, #0a0a0a);
  }

  .font-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .font-btn .material-symbols-outlined {
    font-size: 18px;
  }

  .font-size-value {
    font-family: var(--font-mono, 'JetBrains Mono', monospace);
    font-size: var(--text-sm, 12px);
    min-width: 40px;
    text-align: center;
  }

  .slider-row {
    gap: 10px;
  }

  .field-slider {
    flex: 1;
    -webkit-appearance: none;
    appearance: none;
    height: 4px;
    background: var(--color-border, #27272a);
    border-radius: 2px;
    outline: none;
    cursor: pointer;
  }

  .field-slider::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--color-primary, #00e5ff);
    cursor: pointer;
    border: none;
  }

  .field-slider:focus::-webkit-slider-thumb {
    box-shadow: 0 0 0 3px var(--color-primary-glow, rgba(0, 229, 255, 0.2));
  }

  .slider-label {
    font-size: var(--text-xs, 10px);
    color: var(--color-text-dim, #71717a);
    white-space: nowrap;
  }

  .slider-value {
    font-family: var(--font-mono, 'JetBrains Mono', monospace);
    font-size: var(--text-sm, 12px);
    color: var(--color-text-white, #fff);
    min-width: 36px;
    text-align: right;
  }

  .field-notice {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 8px;
    padding: 8px 12px;
    background: rgba(234, 179, 8, 0.08);
    border: 1px solid rgba(234, 179, 8, 0.25);
    border-radius: var(--radius-sm, 2px);
    font-size: var(--text-xs, 10px);
    color: #eab308;
  }

  .notice-icon {
    font-size: 14px;
  }

  /* Custom Clusters */
  .section-header-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .topic-scope-heading {
    color: var(--color-primary, #00e5ff);
    font-weight: 500;
    text-transform: none;
    letter-spacing: normal;
  }

  .topic-scope-picker {
    margin-bottom: 16px;
  }

  .topic-scope-tree {
    overflow: hidden;
    border: 1px solid var(--color-border, #27272a);
    border-radius: var(--radius-md, 6px);
    background: var(--color-surface-darker, #0a0a0a);
  }

  .topic-scope-row {
    display: flex;
    align-items: center;
    gap: 7px;
    width: 100%;
    min-height: 30px;
    padding: 5px 12px;
    border: 0;
    background: transparent;
    color: var(--color-text-dim, #71717a);
    font: inherit;
    font-size: 12px;
    text-align: left;
    cursor: pointer;
  }

  .topic-scope-row + .topic-scope-row {
    border-top: 1px solid color-mix(in srgb, var(--color-border, #27272a) 70%, transparent);
  }

  .topic-scope-row:hover,
  .topic-scope-row:focus-visible {
    background: var(--color-surface, #161617);
    color: var(--color-text, #e4e4e7);
    outline: none;
  }

  .topic-scope-row:focus-visible {
    box-shadow: inset 0 0 0 1px var(--color-primary, #00e5ff);
  }

  .topic-scope-row.active {
    background: var(--color-primary-dim, rgba(0, 229, 255, 0.1));
    color: var(--color-primary, #00e5ff);
  }

  .topic-scope-row .material-symbols-outlined {
    font-size: 16px;
  }

  .shard-scope-row {
    color: var(--color-text, #e4e4e7);
  }

  .shard-scope-row.missing {
    color: var(--color-warning, #f59e0b);
  }

  .topic-scope-warning {
    margin-left: auto;
    color: var(--color-warning, #f59e0b);
  }

  .missing-shard-topics {
    border-color: rgba(245, 158, 11, 0.35);
    color: var(--color-warning, #f59e0b);
  }

  .topic-load-error {
    border-color: rgba(239, 68, 68, 0.35);
  }

  .cluster-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .cluster-card {
    background: var(--color-surface);
    border: 1px solid var(--color-border);
    border-radius: 8px;
    padding: 10px 12px;
  }

  .cluster-card-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 4px;
  }

  .cluster-name {
    font-weight: 600;
    color: var(--color-text);
    font-size: 13px;
  }

  .cluster-actions {
    display: flex;
    gap: 2px;
  }

  .cluster-seeds {
    font-size: 11px;
    color: var(--color-text-dim);
    line-height: 1.4;
  }

  .cluster-description {
    font-size: 11px;
    color: var(--color-text-dim);
    line-height: 1.4;
    margin-bottom: 2px;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .cluster-doc-count {
    font-size: 11px;
    color: var(--color-text-dim);
    margin-top: 2px;
  }

  .threshold-chip {
    font-size: 10px;
    font-family: var(--font-mono, 'JetBrains Mono', monospace);
    color: var(--color-text-dim);
    background: var(--color-surface-dark, #0a0a0a);
    border: 1px solid var(--color-border);
    border-radius: 9999px;
    padding: 1px 8px;
    margin-left: 8px;
    margin-right: auto;
    white-space: nowrap;
  }

  .unassigned-row {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 10px;
    font-size: 12px;
    color: var(--color-text-dim);
  }

  .unassigned-icon {
    font-size: 16px;
  }

  .topics-banner {
    justify-content: space-between;
    margin-bottom: 12px;
  }

  .topics-banner-text {
    flex: 1;
  }

  .field-error {
    font-size: 12px;
    color: #ef4444;
    margin: 0 0 12px 0;
  }

  .btn-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    background: transparent;
    border: none;
    border-radius: var(--radius-md, 6px);
    color: var(--color-text-dim, #71717a);
    cursor: pointer;
    transition:
      color var(--transition-fast, 150ms ease),
      background var(--transition-fast, 150ms ease);
  }

  .btn-icon:hover {
    color: var(--color-primary, #00e5ff);
    background: var(--color-surface-dark, #0a0a0a);
  }

  .btn-icon .material-symbols-outlined {
    font-size: 18px;
  }

  .btn-icon-sm {
    width: 24px;
    height: 24px;
  }

  .btn-icon-sm .material-symbols-outlined {
    font-size: 16px;
  }

  .empty-state {
    font-size: 12px;
    color: var(--color-text-dim);
    font-style: italic;
    padding: 16px 0;
  }
</style>
