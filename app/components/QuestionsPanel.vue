<script setup lang="ts">
import { questionCardKey, type PlanIssue } from '#shared/types/issue'
import { SOURCES_KEY } from '~/composables/useSources'

interface OpenQuestion {
  question: string
  why: string
  sourceIds: string[]
}

const props = defineProps<{
  notebookId: string
  /** Project notebooks keep questions as tickets and answer them here. */
  inProject: boolean
  open: PlanIssue[]
  deferred: PlanIssue[]
  /** Ticket being saved. */
  recording?: string
  /** Why finding questions (AI) can't run, if so. */
  aiDisabledReason?: string
  chatDisabledReason?: string
}>()

const emit = defineEmits<{
  answer: [file: string, text: string]
  defer: [file: string, assumption: string]
  discuss: [issue: PlanIssue]
  found: []
  insert: [questions: string[]]
}>()

const toast = useToast()
const sources = inject(SOURCES_KEY)!
const loose = ref<OpenQuestion[]>([])
const loading = ref(false)
const asked = ref(false)
const reopened = ref<string[]>([])

const blocking = computed(() => props.open.filter(i => i.blocking))
const other = computed(() => props.open.filter(i => !i.blocking))
const stillDeferred = computed(() => props.deferred.filter(i => !reopened.value.includes(i.file)))
const reopenedCards = computed(() => props.deferred.filter(i => reopened.value.includes(i.file)))

function citedTitles(q: OpenQuestion) {
  return q.sourceIds.map(id => sources.byId.value.get(id)?.title ?? id)
}

async function find() {
  loading.value = true
  try {
    const res = await api<{ questions: OpenQuestion[], issues?: PlanIssue[] }>(`/api/notebooks/${props.notebookId}/questions`, { method: 'POST' })
    asked.value = true
    if (props.inProject) {
      emit('found')
      toast.add({ title: res.questions.length ? `${res.questions.length} question${res.questions.length === 1 ? '' : 's'} to answer` : 'No new questions', icon: 'i-lucide-circle-help' })
    } else {
      loose.value = res.questions
    }
  } catch (e) {
    toast.add({ title: 'Could not find open questions', description: errorMessage(e), color: 'error' })
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p
        v-if="inProject"
        class="text-sm"
        data-questions-count
      >
        <template v-if="open.length">
          <span class="font-medium">{{ open.length }} open</span><span
            v-if="blocking.length"
            class="text-warning"
          > · {{ blocking.length }} blocking</span>
        </template>
        <span
          v-else
          class="text-muted"
        >No open questions</span>
      </p>
      <UTooltip
        :text="aiDisabledReason"
        :disabled="!aiDisabledReason"
      >
        <span>
          <UButton
            icon="i-lucide-sparkles"
            :label="inProject ? 'Find more questions' : 'Find open questions'"
            size="xs"
            variant="soft"
            :loading="loading"
            :disabled="!!aiDisabledReason"
            @click="find"
          />
        </span>
      </UTooltip>
    </div>

    <template v-if="inProject">
      <section
        v-if="blocking.length"
        class="space-y-2"
      >
        <h3 class="text-xs font-semibold tracking-wide text-warning uppercase">
          Blocking planning
        </h3>
        <QuestionCard
          v-for="issue in blocking"
          :key="questionCardKey(issue)"
          :issue="issue"
          :saving="recording === issue.file"
          :chat-disabled-reason="chatDisabledReason"
          @answer="emit('answer', issue.file, $event)"
          @defer="emit('defer', issue.file, $event)"
          @discuss="emit('discuss', issue)"
        />
      </section>

      <section
        v-if="other.length || reopenedCards.length"
        class="space-y-2"
      >
        <h3
          v-if="blocking.length"
          class="text-xs font-semibold tracking-wide text-muted uppercase"
        >
          Other questions
        </h3>
        <QuestionCard
          v-for="issue in [...other, ...reopenedCards]"
          :key="questionCardKey(issue)"
          :issue="issue"
          :saving="recording === issue.file"
          :chat-disabled-reason="chatDisabledReason"
          @answer="emit('answer', issue.file, $event)"
          @defer="emit('defer', issue.file, $event)"
          @discuss="emit('discuss', issue)"
        />
      </section>

      <UEmpty
        v-if="!open.length && !deferred.length"
        icon="i-lucide-circle-help"
        title="Nothing to decide"
        description="Triage and “Find more questions” put the questions that need your decision here, with options to pick from."
      />

      <section
        v-if="stillDeferred.length"
        class="space-y-2"
        data-deferred
      >
        <h3 class="text-xs font-semibold tracking-wide text-muted uppercase">
          Decided later ({{ stillDeferred.length }})
        </h3>
        <div
          v-for="issue in stillDeferred"
          :key="issue.file"
          class="flex items-start gap-2 rounded-md border border-dashed border-default p-2.5"
        >
          <div class="min-w-0 flex-1 space-y-0.5">
            <p class="text-sm">
              {{ issue.question ?? issue.title }}
            </p>
            <p class="text-xs text-muted">
              Assumed: {{ issue.assumption }}
            </p>
          </div>
          <UButton
            label="Decide now"
            size="xs"
            color="neutral"
            variant="outline"
            @click="reopened.push(issue.file)"
          />
        </div>
      </section>
    </template>

    <template v-else>
      <div
        v-if="loose.length"
        class="flex justify-end"
      >
        <UButton
          icon="i-lucide-list-plus"
          label="Insert into notebook"
          size="xs"
          color="neutral"
          variant="ghost"
          @click="emit('insert', loose.map(q => q.question))"
        />
      </div>
      <p
        v-if="asked && !loose.length"
        class="text-sm text-muted"
      >
        No open questions found.
      </p>
      <p
        v-else-if="!asked"
        class="text-sm text-muted"
      >
        Move this notebook into a project to answer questions here.
      </p>
      <div
        v-for="(q, i) in loose"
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
    </template>
  </div>
</template>
