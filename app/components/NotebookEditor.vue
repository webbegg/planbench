<script setup lang="ts">
import type { EditorCustomHandlers, EditorSuggestionMenuItem } from '@nuxt/ui'
import type { Editor, Extensions, JSONContent } from '@tiptap/core'
import { TaskList, TaskItem } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import { Markdown } from '@tiptap/markdown'
import { CellSelection } from '@tiptap/pm/tables'
import { CodeBlockShiki } from 'tiptap-extension-code-block-shiki'

// The notebook is stored as TipTap JSON (lossless for custom nodes). The Markdown
// extension is still registered so AI features and the intent export can serialize to markdown.
const model = defineModel<JSONContent | undefined>()

const props = defineProps<{
  extraExtensions?: Extensions
  extraHandlers?: EditorCustomHandlers
  extraSuggestions?: EditorSuggestionMenuItem[][]
}>()

const editorRef = useTemplateRef('editorRef')

const { extension: Completion, handlers: aiHandlers, isLoading: aiLoading } = useEditorCompletion(editorRef)

const customHandlers = computed(() => ({
  table: {
    canExecute: (editor: Editor) => editor.can().insertTable({ rows: 3, cols: 3, withHeaderRow: true }),
    execute: (editor: Editor) => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }),
    isActive: (editor: Editor) => editor.isActive('table'),
    isDisabled: undefined
  },
  ...aiHandlers,
  ...props.extraHandlers
}) satisfies EditorCustomHandlers)

const { items: emojiItems, extension: Emoji } = useEditorEmojis()
const { items: baseSuggestionItems } = useEditorSuggestions(customHandlers.value)
const suggestionItems = computed(() => [...(props.extraSuggestions ?? []), ...baseSuggestionItems])
const { getItems: getDragHandleItems, onNodeChange } = useEditorDragHandle(customHandlers.value)
const { bubbleToolbarItems, getImageToolbarItems, getTableToolbarItems } = useEditorToolbar(customHandlers.value, { aiLoading })

const extensions = computed(() => [
  Markdown.configure({ markedOptions: { gfm: true } }),
  CodeBlockShiki.configure({
    defaultTheme: 'material-theme',
    themes: {
      light: 'material-theme-lighter',
      dark: 'material-theme-palenight'
    }
  }),
  Completion,
  Emoji,
  TableKit,
  TaskList,
  TaskItem,
  ...(props.extraExtensions ?? [])
])

defineExpose({
  editor: computed(() => editorRef.value?.editor as Editor | undefined)
})
</script>

<template>
  <UEditor
    ref="editorRef"
    v-slot="{ editor, handlers }"
    v-model="model"
    content-type="json"
    :extensions="extensions"
    :handlers="customHandlers"
    autofocus
    placeholder="Write, paste a link, or type '/' for commands..."
    class="min-h-[60vh]"
    :ui="{
      base: 'p-4 sm:px-14 sm:py-8',
      content: 'max-w-4xl mx-auto'
    }"
  >
    <UEditorToolbar
      :editor="editor"
      :items="bubbleToolbarItems"
      layout="bubble"
      :should-show="({ editor, view, state }: any) => {
        if (editor.isActive('image') || state.selection instanceof CellSelection) {
          return false
        }
        const { selection } = state
        return view.hasFocus() && !selection.empty
      }"
    >
      <template #link>
        <EditorLinkPopover :editor="editor" />
      </template>
    </UEditorToolbar>

    <UEditorToolbar
      :editor="editor"
      :items="getImageToolbarItems(editor)"
      layout="bubble"
      :should-show="({ editor, view }: any) => editor.isActive('image') && view.hasFocus()"
    />

    <UEditorToolbar
      :editor="editor"
      :items="getTableToolbarItems(editor)"
      layout="bubble"
      :should-show="({ editor, view }: any) => editor.state.selection instanceof CellSelection && view.hasFocus()"
    />

    <UEditorEmojiMenu
      :editor="editor"
      :items="emojiItems"
    />

    <UEditorSuggestionMenu
      :editor="editor"
      :items="suggestionItems"
    />

    <UEditorDragHandle
      v-slot="{ ui, onClick }"
      :editor="editor"
      @node-change="onNodeChange"
    >
      <UButton
        icon="i-lucide-plus"
        color="neutral"
        variant="ghost"
        size="sm"
        :class="ui.handle()"
        @click="(e: MouseEvent) => {
          e.stopPropagation()
          const node = onClick()

          handlers.suggestion?.execute(editor, { pos: node?.pos }).run()
        }"
      />

      <UDropdownMenu
        v-slot="{ open }"
        :modal="false"
        :items="getDragHandleItems(editor)"
        :content="{ side: 'left' }"
        :ui="{ content: 'w-48', label: 'text-xs' }"
        @update:open="editor.chain().setMeta('lockDragHandle', $event).run()"
      >
        <UButton
          color="neutral"
          variant="ghost"
          active-variant="soft"
          size="sm"
          icon="i-lucide-grip-vertical"
          :active="open"
          :class="ui.handle()"
        />
      </UDropdownMenu>
    </UEditorDragHandle>
  </UEditor>
</template>
