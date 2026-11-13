<script setup lang="ts">
import type { JSONContent } from '@tiptap/core'

const route = useRoute()
const id = route.params.id as string

const { notebook, error, saveState, save, saveDoc } = await useNotebook(id)
if (error.value) {
  throw createError({ status: error.value.statusCode ?? 404, message: 'Notebook not found' })
}

const doc = computed({
  get: () => notebook.value?.doc,
  set: (value: JSONContent | undefined) => {
    if (!notebook.value || !value) return
    notebook.value.doc = value
    saveDoc(value)
  }
})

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
        <span class="font-medium truncate max-w-64">{{ notebook.title }}</span>
      </template>

      <span
        class="text-xs"
        :class="saveState === 'error' ? 'text-error' : 'text-muted'"
      >{{ saveLabel }}</span>

      <UButton
        icon="i-lucide-settings-2"
        color="neutral"
        variant="ghost"
        size="sm"
        aria-label="Notebook settings"
        @click="settingsOpen = true"
      />
    </AppHeader>

    <NotebookEditor v-model="doc" />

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
