<script setup lang="ts">
import { SOURCES_KEY } from '~/composables/useSources'

interface OpenQuestion {
  question: string
  why: string
  sourceIds: string[]
}

const props = defineProps<{ notebookId: string }>()
const emit = defineEmits<{ insert: [questions: string[]] }>()

const toast = useToast()
const sources = inject(SOURCES_KEY)!
const questions = ref<OpenQuestion[]>([])
const loading = ref(false)
const asked = ref(false)

function citedTitles(q: OpenQuestion) {
  return q.sourceIds.map(id => sources.byId.value.get(id)?.title ?? id)
}

async function find() {
  loading.value = true
  try {
    const res = await api<{ questions: OpenQuestion[] }>(`/api/notebooks/${props.notebookId}/questions`, { method: 'POST' })
    questions.value = res.questions
    asked.value = true
  } catch (e) {
    toast.add({ title: 'Could not find open questions', description: errorMessage(e), color: 'error' })
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="space-y-3">
    <div class="flex items-center justify-between gap-2">
      <UButton
        icon="i-lucide-circle-help"
        label="Find open questions"
        size="xs"
        variant="soft"
        :loading="loading"
        @click="find"
      />
      <UButton
        v-if="questions.length"
        icon="i-lucide-list-plus"
        label="Insert into notebook"
        size="xs"
        color="neutral"
        variant="ghost"
        @click="emit('insert', questions.map(q => q.question))"
      />
    </div>

    <p
      v-if="asked && !questions.length"
      class="text-sm text-muted"
    >
      No open questions found.
    </p>

    <div
      v-for="(q, i) in questions"
      :key="i"
      class="space-y-1 rounded-md border border-default p-3"
    >
      <p class="text-sm font-medium">
        {{ q.question }}
      </p>
      <p class="text-xs text-muted">
        {{ q.why }}
      </p>
      <div
        v-if="q.sourceIds.length"
        class="flex flex-wrap gap-1"
      >
        <UBadge
          v-for="(title, j) in citedTitles(q)"
          :key="j"
          :label="title"
          color="neutral"
          variant="outline"
          size="sm"
        />
      </div>
    </div>
  </div>
</template>
