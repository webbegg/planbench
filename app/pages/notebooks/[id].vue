<script setup lang="ts">
import type { EditorCustomHandlers, EditorSuggestionMenuItem, TabsItem } from '@nuxt/ui'
import type { Editor, JSONContent } from '@tiptap/core'
import { useDebounceFn } from '@vueuse/core'
import type { Source } from '#shared/types/notebook'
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

onMounted(() => sources.list())

const notebookEditor = useTemplateRef('notebookEditor')
const getEditor = () => notebookEditor.value?.editor

// Autosave the JSON document together with its markdown export (read by the INTENT writer)
const saveDoc = useDebounceFn((value: JSONContent) => {
  return save({ doc: value, docMarkdown: getEditor()?.getMarkdown() })
}, 800)

const doc = computed({
  get: () => notebook.value?.doc,
  set: (value: JSONContent | undefined) => {
    if (!notebook.value || !value) return
    notebook.value.doc = value
    saveDoc(value)
  }
})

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

// Flush the pending autosave so the build reads the latest notes
async function flushSave() {
  if (!notebook.value) return
  await save({ doc: notebook.value.doc, docMarkdown: getEditor()?.getMarkdown() })
  if (saveState.value === 'error') throw new Error('Could not save the notebook before building')
}

const settingsOpen = ref(false)
const settings = reactive({ title: notebook.value?.title ?? '', repoPath: notebook.value?.repoPath ?? '' })

async function saveSettings() {
  await save({ title: settings.title, repoPath: settings.repoPath })
  if (saveState.value === 'saved') settingsOpen.value = false
}

const saveLabel = computed(() => ({
  idle: '',
  saving: 'Saving…',
  saved: 'Saved',
  error: 'Not saved'
})[saveState.value])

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
        :class="saveState === 'error' ? 'text-error' : 'text-muted'"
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

    <div class="flex">
      <div class="min-w-0 flex-1">
        <NotebookEditor
          ref="notebookEditor"
          v-model="doc"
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
