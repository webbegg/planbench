<script setup lang="ts">
import type { TabsItem } from '@nuxt/ui'
import type { Source } from '#shared/types/notebook'
import { SOURCES_KEY } from '~/composables/useSources'

const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ added: [source: Source] }>()

const sources = inject(SOURCES_KEY)!

const tabs = [
  { label: 'Link', icon: 'i-lucide-link', slot: 'url' as const, value: 'url' },
  { label: 'Note', icon: 'i-lucide-sticky-note', slot: 'note' as const, value: 'note' }
] satisfies TabsItem[]

const tab = ref('url')
const url = ref('')
const note = reactive({ title: '', markdown: '' })
const submitting = ref(false)

const canSubmit = computed(() => tab.value === 'url'
  ? !!url.value.trim()
  : !!note.title.trim() && !!note.markdown.trim())

watch(open, (value) => {
  if (!value) return
  url.value = ''
  note.title = ''
  note.markdown = ''
})

async function submit() {
  if (!canSubmit.value || submitting.value) return
  submitting.value = true
  try {
    const source = await sources.add(tab.value === 'url'
      ? { url: url.value.trim() }
      : { note: { title: note.title.trim(), markdown: note.markdown } })
    if (source) {
      open.value = false
      emit('added', source)
    }
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="Add resource"
    description="Snapshot a link (web page, PDF, GitHub, Jira) or write a note."
  >
    <template #body>
      <form @submit.prevent="submit">
        <UTabs
          v-model="tab"
          :items="tabs"
          :content="false"
          class="w-full"
        />
        <!-- Both panels share one box, so switching tabs never resizes the modal -->
        <StablePanels
          :active="tab"
          class="pt-2"
        >
          <template #url>
            <UFormField label="URL">
              <UInput
                v-model="url"
                type="url"
                placeholder="https://github.com/acme/shop/issues/42"
                autofocus
                class="w-full"
              />
            </UFormField>
          </template>
          <template #note>
            <div class="space-y-3">
              <UFormField label="Title">
                <UInput
                  v-model="note.title"
                  class="w-full"
                />
              </UFormField>
              <UFormField label="Markdown">
                <UTextarea
                  v-model="note.markdown"
                  :rows="8"
                  class="w-full"
                />
              </UFormField>
            </div>
          </template>
        </StablePanels>
        <div class="mt-4 flex justify-end gap-2">
          <UButton
            label="Cancel"
            color="neutral"
            variant="ghost"
            @click="open = false"
          />
          <UButton
            type="submit"
            label="Add"
            :loading="submitting"
            :disabled="!canSubmit"
          />
        </div>
      </form>
    </template>
  </UModal>
</template>
