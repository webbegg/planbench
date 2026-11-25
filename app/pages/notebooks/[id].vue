<script setup lang="ts">
import type { EditorCustomHandlers, EditorSuggestionMenuItem, TabsItem } from '@nuxt/ui'
import { Extension } from '@tiptap/core'
import type { Editor, JSONContent } from '@tiptap/core'
import { useDebounceFn, useLocalStorage } from '@vueuse/core'
import type { PlanIssue } from '#shared/types/issue'
import type { Notebook, Source } from '#shared/types/notebook'
import type { Project } from '#shared/types/project'
import type { RiskLevel, StageKey } from '#shared/types/stages'
import type { StageChatMessage, StageAnswer } from '#shared/types/stage-chat'
import { parseAssistantReply } from '#shared/utils/stage-edits'
import { afterApproval, draftPrompt, RISK_LEVELS, STAGE_INFO } from '#shared/utils/stages'
import { STAGE_TEMPLATES } from '#shared/utils/stage-templates'
import type { StageTab, TriageBadge } from '~/components/StageRail.vue'
import type { ProposalView } from '~/components/StageChatPanel.vue'
import { acceptTr, buildSuggestions, rejectTr, setSuggestionsTr, Suggestions } from '~/components/editor/suggestions/SuggestionsExtension'
import type { Suggestion } from '~/components/editor/suggestions/SuggestionsExtension'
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
/** The active planning stage; undefined on the Brief and Triage tabs. */
const stageKey = computed<StageKey | undefined>(() => active.value === 'brief' || active.value === 'triage' ? undefined : active.value)
const activeState = computed(() => stageKey.value && stages.byKey.value.get(stageKey.value))
// The editor is shown for the Brief and for any stage that has been started
const showEditor = computed(() => active.value === 'brief' || !!activeState.value?.record)
// Bumped when the Brief changes on disk under the editor (triage writes the map's fog)
const briefVersion = ref(0)
// Only the Brief's editor remounts on a reload: a stage editor may hold pending chat suggestions
const editorKey = computed(() => `${active.value}:${activeState.value?.locked ? 'ro' : 'rw'}:${active.value === 'brief' ? briefVersion.value : ''}`)

// After a risk change the active stage may no longer be part of the pipeline
watch(stages.states, (list) => {
  if (stageKey.value && !list.some(s => s.key === stageKey.value)) active.value = 'brief'
})

// Autosave the Brief (JSON + markdown export, read by the INTENT writer and the questions endpoint)
// The markdown is captured now: by the time the debounce fires, the editor may show another stage
const saveDoc = useDebounceFn((value: JSONContent, docMarkdown: string | undefined) => {
  return save({ doc: value, docMarkdown })
}, 800)
let briefSave: Promise<unknown> | undefined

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
      briefSave = saveDoc(value, getEditor()?.getMarkdown())
    } else if (stageKey.value && activeState.value && !activeState.value.locked) {
      stages.setLocalDoc(stageKey.value, value)
      queueStageSave(stageKey.value, value)
    }
  }
})

async function selectStage(tab: StageTab) {
  if (tab === active.value) return
  await flushStage()
  active.value = tab
}

// A document without TipTap JSON (a stage just started from a template, or a .scratch file edited
// outside the app) is loaded from its markdown. No update is emitted, so opening never rewrites the file.
watch([() => notebookEditor.value?.editor, editorKey], ([editor]) => {
  const source = active.value === 'brief' ? notebook.value : activeState.value?.record
  if (!editor || !source || source.doc || !source.docMarkdown?.trim()) return
  editor.commands.setContent(source.docMarkdown, { contentType: 'markdown', emitUpdate: false })
})

async function startStage(mode: 'template' | 'blank') {
  const key = stageKey.value
  if (!key) return
  await stages.save(key, undefined, mode === 'template' ? STAGE_TEMPLATES[key] : '')
}

async function approveStage() {
  const key = stageKey.value
  if (!key) return
  if (!(await flushStage())) return
  const fingerprint = stages.byKey.value.get(key)?.record?.fingerprint
  if (fingerprint) await stages.approve(key, fingerprint)
  await openNextStage(key)
}

/** After an approval: open the next stage and, while it is empty, have the AI draft it in the chat. */
async function openNextStage(approved: StageKey) {
  const step = afterApproval(stages.states.value, approved)
  if (!step) return
  await selectStage(step.next)
  if (!step.draft) return
  await stages.save(step.next, undefined, STAGE_TEMPLATES[step.next])
  asideTab.value = 'chat'
  if (aiOffReason.value) {
    toast.add({ title: `${STAGE_INFO[step.next].label} started from its template`, description: 'Turn AI on to have it drafted for you.', icon: 'i-lucide-file-text' })
    return
  }
  await sendInStageChat(draftPrompt(step.next))
}

/** Sends once the newly selected stage's chat has loaded, so the load can't replace the new turn. */
async function sendInStageChat(message: string) {
  await nextTick()
  await chat.load()
  await sendChat(message)
}

function insertResource(source: Source, editor: Editor | undefined = getEditor()) {
  editor?.chain().focus().insertContent({ type: 'resource', attrs: resourceAttrsFor(source) }).run()
}

function insertQuestions(questions: string[]) {
  const editor = getEditor()
  if (!editor || !questions.length) return
  editor.chain().insertContentAt(editor.state.doc.content.size, openQuestionsContent(questions)).focus('end').run()
}

// --- Side chat: context per stage, AI edits shown as inline suggestions ---
const aiStatus = useAiStatus()
// Project notebooks answer through a read-only agent in the repo unless the user turns it off
const readRepo = useLocalStorage('planbench:chat-read-repo', true)
const chat = useStageChat(id, stageKey, readRepo)
const chatProject = ref<Project>()
onMounted(async () => {
  if (!notebook.value?.projectId) return
  chatProject.value = (await api<{ project: Project }>(`/api/projects/${notebook.value.projectId}`).catch(() => undefined))?.project
})
const chatSelection = ref<string>()
const pendingSuggestions = ref<Suggestion[]>([])
const failedByMessage = ref<Record<string, number>>({})

// A new editor instance (stage switch, lock change) starts without suggestions
watch(editorKey, () => {
  pendingSuggestions.value = []
  chatSelection.value = undefined
})

const chatDisabledReason = computed(() => {
  const state = activeState.value
  if (!state) return 'The chat works on planning stages: pick one in the rail.'
  if (state.locked && state.blockedBy) return `Approve ${STAGE_INFO[state.blockedBy].label} first.`
  if (!state.record) return 'Start this stage first (from the template or blank).'
  if (aiStatus.value?.auth === 'none') return aiStatus.value.reason || 'AI is not configured.'
  return undefined
})

const proposals = computed(() => {
  const out: Record<string, ProposalView> = {}
  for (const m of chat.messages.value) {
    if (m.role !== 'assistant') continue
    out[m.id] = { pending: pendingSuggestions.value.filter(s => s.group === m.id).length, failed: failedByMessage.value[m.id] ?? 0 }
  }
  return out
})

function addSelectionToChat() {
  const editor = getEditor()
  if (!editor || !activeState.value) return false
  const { from, to, empty } = editor.state.selection
  if (empty) return false
  const markdown = editor.markdown?.serialize(editor.state.doc.cut(from, to).toJSON()) ?? editor.state.doc.textBetween(from, to, '\n')
  chatSelection.value = markdown.trim().slice(0, 8000)
  asideTab.value = 'chat'
  asideOpen.value = true
  return true
}

const ChatShortcut = Extension.create({
  name: 'stageChatShortcut',
  addKeyboardShortcuts: () => ({ 'Mod-l': () => addSelectionToChat() })
})

function showProposal(message: StageChatMessage) {
  const editor = getEditor()
  if (!editor) return
  const { edits } = parseAssistantReply(message.content)
  const { suggestions, failed } = buildSuggestions(editor, edits, message.id)
  failedByMessage.value = { ...failedByMessage.value, [message.id]: failed.length }
  editor.view.dispatch(setSuggestionsTr(editor.state, suggestions))
  if (!suggestions.length) {
    toast.add({ title: 'No change could be placed', description: 'The proposed text was not found in the current document.', color: 'warning' })
    return
  }
  nextTick(() => editor.view.dom.querySelector('.suggest-controls')?.scrollIntoView({ block: 'center', behavior: 'smooth' }))
}

function resolveProposal(message: StageChatMessage, accept: boolean) {
  const editor = getEditor()
  if (!editor) return
  const ids = pendingSuggestions.value.filter(s => s.group === message.id).map(s => s.id)
  const tr = accept ? acceptTr(editor.state, ids) : rejectTr(editor.state, ids)
  if (tr) editor.view.dispatch(tr)
}

async function sendChat(message: string, selection?: string) {
  // The server answers about the saved version of the stage
  if (!(await flushStage())) return
  const reply = await chat.send(message, selection)
  if (reply && parseAssistantReply(reply.content).edits.length) showProposal(reply)
}

// Pasting a lone URL snapshots it as a resource; if that fails, the URL is pasted as text
const extensions = [Suggestions.configure({
  onChange: (list) => {
    pendingSuggestions.value = list
  }
}), ChatShortcut, ResourceNodeExtension.configure({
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
const asideTab = ref('sources')
const asideTabs = computed(() => [
  { label: 'Chat', icon: 'i-lucide-messages-square', slot: 'chat' as const, value: 'chat' },
  { label: 'Sources', icon: 'i-lucide-library', slot: 'sources' as const, value: 'sources' },
  {
    label: 'Questions', icon: 'i-lucide-circle-help', slot: 'questions' as const, value: 'questions',
    // Open questions, in warning colour while any blocks planning
    ...(questions.open.value.length && {
      badge: { label: String(questions.open.value.length), color: questions.open.value.some(q => q.blocking) ? 'warning' as const : 'neutral' as const, variant: 'subtle' as const, size: 'sm' as const }
    })
  },
  { label: 'Progress', icon: 'i-lucide-list-checks', slot: 'progress' as const, value: 'progress' }
] satisfies TabsItem[])

// Stages open on their chat
watch(stageKey, (key) => {
  if (key) asideTab.value = 'chat'
})

// --- Triage (project notebooks: it reads the repository) ---
async function reloadBrief() {
  const fresh = await api<Notebook>(`/api/notebooks/${id}`)
  notebook.value = fresh
  briefVersion.value++
}
const questions = useQuestions(id)
const triage = useTriage(id, async () => {
  await Promise.all([reloadBrief(), questions.load()])
  await chat.load()
})
onMounted(async () => {
  if (!notebook.value?.projectId) return
  questions.load()
  const autoTriage = route.query.triage === 'auto'
  if (autoTriage) {
    // Just created: open on triage (the checklist when AI is off) and run it once
    active.value = 'triage'
    await navigateTo({ query: { ...route.query, triage: undefined } }, { replace: true })
  }
  await triage.load()
  if (autoTriage && aiStatus.value && aiStatus.value.auth !== 'none' && !triage.view.value.triage && !triage.running.value) await runTriage()
})

// --- Grilling: the first stage's chat works through the open tickets ---
const chatQuestions = computed(() => stageKey.value && stageKey.value === stages.states.value[0]?.key ? questions.open.value : [])

async function recordAnswer(answer: StageAnswer) {
  // The map is rewritten with the decision line: save pending Brief edits first
  await briefSave
  const issue = await questions.answer(answer.issue, answer.answer)
  if (!issue) return
  toast.add({ title: 'Answer recorded', description: `${issue.title} → resolved, added to Decisions so far`, icon: 'i-lucide-check' })
  await Promise.all([reloadBrief(), chat.load()])
}

const triageBadge = computed<TriageBadge | undefined>(() => {
  if (!notebook.value?.projectId) return undefined
  const { triage: result, stale } = triage.view.value
  if (triage.running.value) return { label: 'Running', color: 'info', icon: 'i-lucide-loader', iconClass: 'text-info animate-spin' }
  if (!result) return { label: 'Not run', color: 'neutral', icon: 'i-lucide-circle-dashed', iconClass: 'text-muted' }
  if (stale) return { label: 'Stale', color: 'warning', icon: 'i-lucide-history', iconClass: 'text-warning' }
  return result.verdict === 'ready'
    ? { label: 'Ready', color: 'success', icon: 'i-lucide-circle-check', iconClass: 'text-success' }
    : { label: 'Needs info', color: 'warning', icon: 'i-lucide-circle-help', iconClass: 'text-warning' }
})

async function runTriage() {
  await triage.start(async () => {
    await flushStage()
    await briefSave
  })
}

// --- Questions tab: decision cards answered without the chat ---
const aiOffReason = computed(() => aiStatus.value?.auth === 'none' ? aiStatus.value.reason || 'AI is not configured.' : undefined)

async function answerQuestion(file: string, text: string) {
  // The map gets the decision line: save pending Brief edits first
  await briefSave
  const issue = await questions.answer(file, text)
  if (!issue) return
  toast.add({ title: 'Answer recorded', description: `${issue.title} → added to Decisions so far`, icon: 'i-lucide-check' })
  await reloadBrief()
}

async function deferQuestion(file: string, assumption: string) {
  await briefSave
  const issue = await questions.defer(file, assumption)
  if (!issue) return
  toast.add({ title: 'Decided later', description: `Until then the plan assumes: ${assumption}`, icon: 'i-lucide-clock' })
  await reloadBrief()
}

/** Opens the first stage's chat on this question. */
async function discussQuestion(issue: PlanIssue) {
  await afterTriage()
  await sendInStageChat(`Let's settle #${String(issue.number).padStart(2, '0')} "${issue.title}": ${issue.question ?? issue.title}`)
}

async function afterTriage() {
  const first = stages.states.value[0]?.key
  if (!first) return
  await selectStage(first)
  // Grilling happens in the first stage's chat, which needs the stage started
  if (!stages.byKey.value.get(first)?.record) await stages.save(first, undefined, STAGE_TEMPLATES[first])
  asideTab.value = 'chat'
}

function setProgressDoc(value: string | undefined) {
  if (notebook.value) notebook.value.progressDoc = value
}

// --- Tasks: the approved plan becomes one ticket per task, for a coding agent to work ---
const planState = computed(() => stages.states.value.at(-1))
const tasksBlocked = computed(() => {
  if (!notebook.value?.projectId) return 'Task tickets live in the repository: move this notebook into a project first'
  const state = planState.value
  if (state?.status !== 'approved') return `Approve the ${state ? STAGE_INFO[state.key].label : 'plan'} first; its tasks become tickets`
  return undefined
})

async function createTasks() {
  if (!(await flushStage())) return
  const result = await questions.createTasks()
  if (!result) return
  const parts = [`${result.created} written`, result.kept && `${result.kept} kept (already started)`, result.removed && `${result.removed} replaced`].filter(Boolean)
  toast.add({ title: 'Task tickets ready', description: `${parts.join(', ')} in .scratch/${notebook.value?.slug}/issues/`, icon: 'i-lucide-list-checks' })
  asideTab.value = 'progress'
  asideOpen.value = true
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
        :text="tasksBlocked ?? 'Split the plan into .scratch tickets (Type: task) for your coding agent'"
      >
        <span>
          <UButton
            icon="i-lucide-list-checks"
            :label="questions.tasks.value.length ? 'Update tasks' : 'Create tasks'"
            size="sm"
            :disabled="!!tasksBlocked"
            :loading="questions.creatingTasks.value"
            data-create-tasks
            @click="createTasks"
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
          :triage="triageBadge"
          @update:active="selectStage"
          @update:risk="setRisk"
        />
      </aside>

      <div class="min-w-0 flex-1">
        <TriagePanel
          v-if="active === 'triage'"
          :view="triage.view.value"
          :job="triage.job.value"
          :running="triage.running.value"
          :error="triage.error.value"
          :risk="stages.risk.value"
          :slug="notebook.slug"
          :busy="stages.busy.value"
          :disabled-reason="aiStatus?.auth === 'none' ? aiStatus.reason || 'AI is not configured.' : undefined"
          @run="runTriage"
          @cancel="triage.cancel()"
          @use-risk="setRisk"
          @next="afterTriage"
        />
        <StageBar
          v-if="activeState"
          :state="activeState"
          :busy="stages.busy.value"
          :dirty="stageDirty || pendingSuggestions.length > 0"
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
          v-model="asideTab"
          :items="asideTabs"
          variant="link"
          class="w-full"
          :ui="{ leadingIcon: 'hidden', trigger: 'px-1.5' }"
        >
          <template #chat>
            <StageChatPanel
              v-model:selection="chatSelection"
              v-model:read-repo="readRepo"
              class="h-[calc(100vh-var(--ui-header-height)-6rem)] pt-3"
              :messages="chat.messages.value"
              :chips="chat.chips.value"
              :draft="chat.draft.value"
              :activity="chat.activity.value"
              :sending="chat.sending.value"
              :disabled-reason="chatDisabledReason"
              :fingerprint="activeState?.record?.fingerprint"
              :proposals="proposals"
              :open-questions="chatQuestions"
              :issues="questions.byFile.value"
              :recording="questions.recording.value"
              :repo-name="chatProject?.name"
              @send="sendChat"
              @record-answer="recordAnswer"
              @stop="chat.stop()"
              @clear="chat.clear()"
              @add-selection="addSelectionToChat"
              @show="showProposal"
              @accept="resolveProposal($event, true)"
              @reject="resolveProposal($event, false)"
            />
          </template>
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
              :in-project="!!notebook.projectId"
              :open="questions.open.value"
              :deferred="questions.deferred.value"
              :recording="questions.recording.value"
              :ai-disabled-reason="aiOffReason"
              :chat-disabled-reason="aiOffReason"
              class="pt-3"
              @answer="answerQuestion"
              @defer="deferQuestion"
              @discuss="discussQuestion"
              @found="questions.load()"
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
            :help="`Plans live in <repo>/.scratch/${notebook.slug}/`"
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
