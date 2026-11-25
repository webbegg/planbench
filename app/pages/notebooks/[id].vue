<script setup lang="ts">
import type { EditorCustomHandlers, EditorSuggestionMenuItem, TabsItem } from '@nuxt/ui'
import type { Editor, JSONContent } from '@tiptap/core'
import { useDebounceFn } from '@vueuse/core'
import type { Source } from '#shared/types/notebook'
import type { RiskLevel, StageKey } from '#shared/types/stages'
import { RISK_LEVELS } from '#shared/utils/stages'
import { STAGE_TEMPLATES } from '#shared/utils/stage-templates'
import type { StageTab } from '~/components/StageRail.vue'
import { ResourceNodeExtension } from '~/components/editor/ResourceNodeExtension'
import { openQuestionsContent, resourceAttrsFor } from '~/composables/useResourceNode'
import { SOURCES_KEY, useSources } from '~/composables/useSources'

const route = useRoute()
const id = route.params.id as string

const toast = useToast()
const sources = useSources(id)
provide(SOURCES_KEY, sources)

const { notebook, error, saveState, save } = await useNotebook(id)
if (error.value) {
  throw createError({ status: error.value.statusCode ?? 404, message: 'Notebook not found' })
}

const stages = useStages(id)

onMounted(() => {
  sources.list()
  stages.load().catch(e => toast.add({ title: 'Could not load stages', description: errorMessage(e), color: 'error' }))
})

const notebookEditor = useTemplateRef('notebookEditor')
const getEditor = () => notebookEditor.value?.editor

const active = ref<StageTab>('brief')
const activeState = computed(() => active.value === 'brief' ? undefined : stages.byKey.value.get(active.value))
// The editor is shown for the Brief and for any stage that has been started
const showEditor = computed(() => active.value === 'brief' || !!activeState.value?.record)
const editorKey = computed(() => `${active.value}:${activeState.value?.locked ? 'ro' : 'rw'}`)

// After a risk change the active stage may no longer be part of the pipeline
watch(stages.states, (list) => {
  if (active.value !== 'brief' && !list.some(s => s.key === active.value)) active.value = 'brief'
})

// Autosave the Brief (JSON + markdown export, read by the INTENT writer and the questions endpoint)
// The markdown is captured now: by the time the debounce fires, the editor may show another stage
const saveDoc = useDebounceFn((value: JSONContent, docMarkdown: string | undefined) => {
  return save({ doc: value, docMarkdown })
}, 800)

// Stage autosave: one pending write at a time, flushed before switching stages, approving or building
let pendingStage: { key: StageKey, doc: JSONContent, markdown: string } | undefined
let stageTimer: ReturnType<typeof setTimeout> | undefined
const stageDirty = ref(false)

async function flushStage() {
  clearTimeout(stageTimer)
  const pending = pendingStage
  pendingStage = undefined
  if (!pending) return true
  const ok = await stages.save(pending.key, pending.doc, pending.markdown)
  stageDirty.value = !!pendingStage
  return ok
}

function queueStageSave(key: StageKey, value: JSONContent) {
  pendingStage = { key, doc: value, markdown: getEditor()?.getMarkdown() ?? '' }
  stageDirty.value = true
  clearTimeout(stageTimer)
  stageTimer = setTimeout(flushStage, 800)
}

const doc = computed({
  get: () => active.value === 'brief' ? notebook.value?.doc : activeState.value?.record?.doc,
  set: (value: JSONContent | undefined) => {
    if (!value) return
    if (active.value === 'brief') {
      if (!notebook.value) return
      notebook.value.doc = value
      saveDoc(value, getEditor()?.getMarkdown())
    } else if (activeState.value && !activeState.value.locked) {
      stages.setLocalDoc(active.value, value)
      queueStageSave(active.value, value)
    }
  }
})

async function selectStage(tab: StageTab) {
  if (tab === active.value) return
  await flushStage()
  active.value = tab
}

// A stage saved without a TipTap doc (just started from a template) is loaded from its markdown
watch([() => notebookEditor.value?.editor, editorKey], ([editor]) => {
  const record = activeState.value?.record
  if (!editor || !record || record.doc || !record.docMarkdown.trim()) return
  editor.commands.setContent(record.docMarkdown, { contentType: 'markdown' })
})

async function startStage(mode: 'template' | 'blank') {
  if (active.value === 'brief') return
  await stages.save(active.value, undefined, mode === 'template' ? STAGE_TEMPLATES[active.value] : '')
}

async function approveStage() {
  if (active.value === 'brief') return
  const key = active.value
  if (!(await flushStage())) return
  const fingerprint = stages.byKey.value.get(key)?.record?.fingerprint
  if (fingerprint) await stages.approve(key, fingerprint)
}

function insertResource(source: Source, editor: Editor | undefined = getEditor()) {
  editor?.chain().focus().insertContent({ type: 'resource', attrs: resourceAttrsFor(source) }).run()
}

function insertQuestions(questions: string[]) {
  const editor = getEditor()
  if (!editor || !questions.length) return
  editor.chain().insertContentAt(editor.state.doc.content.size, openQuestionsContent(questions)).focus('end').run()
}

// Pasting a lone URL snapshots it as a resource; if that fails, the URL is pasted as text
const extensions = [ResourceNodeExtension.configure({
  onPasteUrl: (url, editor) => {
    toast.add({ title: 'Adding resource…', description: url, icon: 'i-lucide-loader' })
    sources.add({ url }).then((source) => {
      if (source) insertResource(source, editor)
      else editor.chain().focus().insertContent(url).run()
    })
    return true
  }
})]

const addOpen = ref(false)

const editorHandlers = {
  resource: {
    canExecute: () => true,
    execute: (editor: Editor) => {
      addOpen.value = true
      return editor.chain()
    },
    isActive: () => false,
    isDisabled: undefined
  }
} satisfies EditorCustomHandlers

const editorSuggestions: EditorSuggestionMenuItem[][] = [[{
  type: 'label',
  label: 'Resources'
}, {
  kind: 'resource',
  label: 'Add resource',
  description: 'Link, PDF, GitHub, Jira or note',
  icon: 'i-lucide-library-big'
}]]

const asideOpen = ref(false)
const asideTabs = [
  { label: 'Sources', icon: 'i-lucide-library', slot: 'sources' as const },
  { label: 'Questions', icon: 'i-lucide-circle-help', slot: 'questions' as const },
  { label: 'Progress', icon: 'i-lucide-list-checks', slot: 'progress' as const }
] satisfies TabsItem[]

function setProgressDoc(value: string | undefined) {
  if (notebook.value) notebook.value.progressDoc = value
}

const buildOpen = ref(false)

// Flush pending autosaves so the build reads the latest notes and stages
async function flushSave() {
  if (!notebook.value) return
  if (!(await flushStage())) throw new Error('Could not save the stage before building')
  if (active.value !== 'brief') return
  await save({ doc: notebook.value.doc, docMarkdown: getEditor()?.getMarkdown() })
  if (saveState.value === 'error') throw new Error('Could not save the notebook before building')
}

const settingsOpen = ref(false)
const settings = reactive({ title: notebook.value?.title ?? '', repoPath: notebook.value?.repoPath ?? '' })

async function saveSettings() {
  await save({ title: settings.title, repoPath: settings.repoPath })
  if (saveState.value === 'saved') settingsOpen.value = false
}

const riskItems = RISK_LEVELS.map(value => ({ value, label: { low: 'Low: one quick plan', normal: 'Normal: full pipeline', high: 'High: full pipeline' }[value] }))

async function setRisk(value: RiskLevel) {
  await flushStage()
  await stages.setRisk(value)
}

const currentSaveState = computed(() => active.value === 'brief' ? saveState.value : stages.saveState.value)
const saveLabel = computed(() => ({
  idle: '',
  saving: 'Saving…',
  saved: 'Saved',
  error: 'Not saved'
})[currentSaveState.value])

useSeoMeta({ title: () => notebook.value?.title ?? 'Notebook' })
</script>

<template>
  <div v-if="notebook">
    <AppHeader>
      <template #left>
        <UIcon
          name="i-lucide-chevron-right"
          class="text-dimmed"
        />
        <span class="max-w-64 truncate font-medium">{{ notebook.title }}</span>
      </template>

      <span
        class="text-xs"
        :class="currentSaveState === 'error' ? 'text-error' : 'text-muted'"
      >{{ saveLabel }}</span>

      <UButton
        icon="i-lucide-panel-right"
        color="neutral"
        variant="ghost"
        size="sm"
        aria-label="Toggle sources panel"
        class="lg:hidden"
        @click="asideOpen = !asideOpen"
      />

      <UButton
        icon="i-lucide-settings-2"
        color="neutral"
        variant="ghost"
        size="sm"
        aria-label="Notebook settings"
        @click="settingsOpen = true"
      />

      <UTooltip
        text="Set a target repository in notebook settings"
        :disabled="!!notebook.repoPath"
      >
        <span>
          <UButton
            icon="i-lucide-hammer"
            label="Build intent"
            size="sm"
            :disabled="!notebook.repoPath"
            @click="buildOpen = true"
          />
        </span>
      </UTooltip>
    </AppHeader>

    <div class="flex flex-col lg:flex-row">
      <aside
        class="
          border-b border-default p-2
          lg:sticky lg:top-(--ui-header-height) lg:h-[calc(100vh-var(--ui-header-height))]
          lg:w-64 lg:shrink-0 lg:overflow-y-auto lg:border-r lg:border-b-0 lg:p-3
        "
      >
        <StageRail
          :active="active"
          :states="stages.states.value"
          :risk="stages.risk.value"
          :busy="stages.busy.value"
          @update:active="selectStage"
          @update:risk="setRisk"
        />
      </aside>

      <div class="min-w-0 flex-1">
        <StageBar
          v-if="activeState"
          :state="activeState"
          :busy="stages.busy.value"
          :dirty="stageDirty"
          @approve="approveStage"
          @revoke="stages.revoke(activeState.key)"
          @goto="selectStage"
          @start="startStage"
        />
        <NotebookEditor
          v-if="showEditor"
          :key="editorKey"
          ref="notebookEditor"
          v-model="doc"
          :editable="!activeState?.locked"
          :extra-extensions="extensions"
          :extra-handlers="editorHandlers"
          :extra-suggestions="editorSuggestions"
        />
      </div>

      <aside
        class="
          fixed inset-y-0 right-0 z-40 w-full max-w-sm overflow-y-auto border-l
          border-default bg-default p-4
          lg:sticky lg:top-(--ui-header-height) lg:z-auto lg:block
          lg:h-[calc(100vh-var(--ui-header-height))] lg:w-96 lg:max-w-none
        "
        :class="asideOpen ? 'block' : 'hidden'"
      >
        <div class="mb-2 flex justify-end lg:hidden">
          <UButton
            icon="i-lucide-x"
            color="neutral"
            variant="ghost"
            size="sm"
            aria-label="Close panel"
            @click="asideOpen = false"
          />
        </div>
        <UTabs
          :items="asideTabs"
          variant="link"
          class="w-full"
        >
          <template #sources>
            <SourcesPanel
              class="pt-3"
              @add="addOpen = true"
              @insert="insertResource"
            />
          </template>
          <template #questions>
            <QuestionsPanel
              :notebook-id="id"
              class="pt-3"
              @insert="insertQuestions"
            />
          </template>
          <template #progress>
            <ProgressPanel
              :notebook-id="id"
              :slug="notebook.slug"
              :progress-doc="notebook.progressDoc"
              class="pt-3"
              @update:progress-doc="setProgressDoc"
            />
          </template>
        </UTabs>
      </aside>
    </div>

    <AddResourceModal
      v-model:open="addOpen"
      @added="(source: Source) => insertResource(source)"
    />

    <BuildIntentSlideover
      v-model:open="buildOpen"
      :notebook-id="id"
      :slug="notebook.slug"
      :repo-path="notebook.repoPath"
      :before-start="flushSave"
    />

    <USlideover
      v-model:open="settingsOpen"
      title="Notebook settings"
    >
      <template #body>
        <form
          class="space-y-4"
          @submit.prevent="saveSettings"
        >
          <UFormField label="Title">
            <UInput
              v-model="settings.title"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Target repository"
            :help="`INTENT pack goes to <repo>/intent/${notebook.slug}/`"
          >
            <UInput
              v-model="settings.repoPath"
              placeholder="/home/me/projects/shop"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Planning depth"
            help="Low risk compresses the stages into one quick plan. Stage documents are kept when you switch."
          >
            <USelect
              :model-value="stages.risk.value"
              :items="riskItems"
              :disabled="stages.busy.value"
              class="w-full"
              @update:model-value="setRisk"
            />
          </UFormField>
          <UButton
            type="submit"
            label="Save"
            :loading="saveState === 'saving'"
          />
        </form>
      </template>
    </USlideover>
  </div>
</template>
