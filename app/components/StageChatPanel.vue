<script setup lang="ts">
import type { ContextChip, StageAnswer, StageChatMessage } from '#shared/types/stage-chat'
import type { PlanIssue } from '#shared/types/issue'
import { parseAssistantReply } from '#shared/utils/stage-edits'

export interface ProposalView {
  /** Suggestions from this message still pending in the editor. */
  pending: number
  /** Edits the editor could not place in the current document. */
  failed: number
}

const props = defineProps<{
  messages: StageChatMessage[]
  chips: ContextChip[]
  /** Streaming raw assistant reply. */
  draft: string
  /** Repository lookups of the reply being written, oldest first. */
  activity?: string[]
  sending: boolean
  /** Why the chat cannot be used right now, if it cannot. */
  disabledReason?: string
  /** Fingerprint of the stage version in the editor; proposals made against another version are outdated. */
  fingerprint?: string
  proposals: Record<string, ProposalView>
  /** Open grilling questions for this stage (only the first stage gets them). */
  openQuestions?: PlanIssue[]
  /** Every ticket by file, to show which recorded answers are already saved. */
  issues?: Map<string, PlanIssue>
  /** Ticket file whose answer is being saved. */
  recording?: string
  /** Project repository name; the chat can read it (read-only) when `readRepo` is on. */
  repoName?: string
}>()

const readRepo = defineModel<boolean>('readRepo', { default: true })

const emit = defineEmits<{
  send: [message: string, selection?: string]
  stop: []
  clear: []
  addSelection: []
  show: [StageChatMessage]
  accept: [StageChatMessage]
  reject: [StageChatMessage]
  recordAnswer: [StageAnswer]
}>()

const selection = defineModel<string | undefined>('selection')
const input = ref('')

const GRILL_PROMPT = 'Go through the open questions with me, one at a time.'
const NEXT_PROMPT = 'Ask me the next open question.'
const blockingCount = computed(() => props.openQuestions?.filter(q => q.blocking).length ?? 0)

/** `saved` when the ticket already holds this exact answer. */
function answerState(answer: StageAnswer) {
  const issue = props.issues?.get(answer.issue)
  if (!issue) return 'missing'
  if (props.recording === answer.issue) return 'saving'
  return issue.status === 'resolved' && issue.answer?.trim() === answer.answer.trim() ? 'saved' : 'unsaved'
}

const QUICK_PROMPTS = [
  'Fill in the empty sections from the Brief, the sources and the earlier stages.',
  'What is missing, ambiguous or contradictory here? Ask me before guessing.',
  'Tighten the wording so every statement can be checked.'
]

const parsed = computed(() => new Map(props.messages.map(m => [m.id, m.role === 'assistant' ? parseAssistantReply(m.content) : undefined])))
const live = computed(() => (props.sending ? parseAssistantReply(props.draft) : undefined))

function submit(text = input.value) {
  const message = text.trim()
  if (!message || props.sending || props.disabledReason) return
  emit('send', message, selection.value)
  input.value = ''
  selection.value = undefined
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    submit()
  }
}

const formatTokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))
const chipIcon: Record<ContextChip['kind'], string> = {
  brief: 'i-lucide-notebook-pen',
  upstream: 'i-lucide-circle-check',
  stage: 'i-lucide-file-pen',
  sources: 'i-lucide-library',
  selection: 'i-lucide-text-select',
  questions: 'i-lucide-message-circle-question',
  repo: 'i-lucide-folder-git-2',
  downstream: 'i-lucide-lock'
}

const scroller = useTemplateRef('scroller')
watch(() => [props.messages.length, props.draft.length, props.activity?.length], () => nextTick(() => {
  scroller.value?.scrollTo({ top: scroller.value.scrollHeight })
}))

function proposalState(message: StageChatMessage) {
  const view = props.proposals[message.id]
  if (view?.pending) return 'pending'
  if (message.baseFingerprint && message.baseFingerprint === props.fingerprint) return 'available'
  return 'outdated'
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col gap-3">
    <div
      v-if="chips.length"
      class="flex flex-wrap gap-1"
      aria-label="Context sent with each message"
    >
      <UTooltip
        v-for="chip in chips"
        :key="`${chip.kind}-${chip.label}`"
        :text="chip.note || (chip.included ? 'Sent with each message' : 'Not sent')"
      >
        <UBadge
          :icon="chipIcon[chip.kind]"
          color="neutral"
          :variant="chip.included ? 'subtle' : 'outline'"
          size="sm"
          :class="chip.included ? '' : 'opacity-60 line-through'"
        >
          {{ chip.label }}<span
            v-if="chip.included"
            class="text-dimmed"
          > · {{ formatTokens(chip.tokens) }}</span>
        </UBadge>
      </UTooltip>
    </div>

    <div
      v-if="openQuestions?.length"
      class="flex items-center gap-2 rounded-md border border-warning/40 bg-warning/5 px-2 py-1.5 text-xs"
      data-grilling
    >
      <UIcon
        name="i-lucide-message-circle-question"
        class="size-4 shrink-0 text-warning"
      />
      <span class="flex-1">
        {{ openQuestions.length }} open question{{ openQuestions.length === 1 ? '' : 's' }}<template v-if="blockingCount">, {{ blockingCount }} blocking</template>
      </span>
      <UButton
        :label="messages.length ? 'Next question' : 'Start'"
        size="xs"
        :disabled="sending || !!disabledReason"
        @click="submit(messages.length ? NEXT_PROMPT : GRILL_PROMPT)"
      />
    </div>

    <div
      ref="scroller"
      class="min-h-0 flex-1 space-y-3 overflow-y-auto"
    >
      <div
        v-if="!messages.length && !sending"
        class="space-y-2 py-2"
      >
        <p class="text-sm text-muted">
          Ask about this stage or have the AI draft it. Proposed changes appear in the document as suggestions you accept or reject.
        </p>
        <UButton
          v-if="openQuestions?.length"
          :label="GRILL_PROMPT"
          size="sm"
          block
          class="justify-start text-left whitespace-normal"
          :disabled="!!disabledReason"
          @click="submit(GRILL_PROMPT)"
        />
        <UButton
          v-for="prompt in QUICK_PROMPTS"
          :key="prompt"
          :label="prompt"
          color="neutral"
          variant="outline"
          size="sm"
          block
          class="justify-start text-left whitespace-normal"
          :disabled="!!disabledReason"
          @click="submit(prompt)"
        />
      </div>

      <div
        v-for="message in messages"
        :key="message.id"
        :class="message.role === 'user' ? 'ml-6' : 'mr-2'"
      >
        <div
          v-if="message.role === 'user'"
          class="rounded-lg bg-elevated px-3 py-2 text-sm"
        >
          <blockquote
            v-if="message.selection"
            class="mb-1 line-clamp-3 border-l-2 border-default pl-2 text-xs text-muted"
          >
            {{ message.selection }}
          </blockquote>
          <p class="whitespace-pre-wrap">
            {{ message.content }}
          </p>
        </div>
        <div
          v-else
          class="space-y-2 text-sm"
        >
          <ChatMarkdown
            v-if="parsed.get(message.id)?.text"
            :text="parsed.get(message.id)!.text"
          />
          <div
            v-for="answer in parsed.get(message.id)?.answers"
            :key="answer.issue"
            class="space-y-1 rounded-lg border border-default p-2"
            data-answer
          >
            <div class="flex items-center gap-2">
              <UIcon
                name="i-lucide-message-square-reply"
                class="size-4 shrink-0 text-muted"
              />
              <span class="flex-1 truncate text-xs font-medium">{{ issues?.get(answer.issue)?.title ?? answer.issue }}</span>
              <UBadge
                v-if="answerState(answer) === 'saved'"
                label="Recorded"
                icon="i-lucide-check"
                color="success"
                variant="subtle"
                size="sm"
              />
              <UButton
                v-else-if="answerState(answer) !== 'missing'"
                icon="i-lucide-save"
                :label="issues?.get(answer.issue)?.status === 'resolved' ? 'Replace answer' : 'Record answer'"
                size="xs"
                :loading="answerState(answer) === 'saving'"
                @click="emit('recordAnswer', answer)"
              />
              <span
                v-else
                class="text-xs text-dimmed"
              >ticket not found</span>
            </div>
            <p class="whitespace-pre-wrap text-xs text-muted">
              {{ answer.answer }}
            </p>
          </div>
          <div
            v-if="parsed.get(message.id)?.edits.length"
            class="rounded-lg border border-default p-2"
            :data-proposal="message.id"
          >
            <div class="flex items-center gap-2">
              <UIcon
                name="i-lucide-git-compare"
                class="size-4 text-muted"
              />
              <span class="flex-1 text-xs text-muted">
                {{ parsed.get(message.id)?.edits.length }} proposed change{{ parsed.get(message.id)?.edits.length === 1 ? '' : 's' }}
                <template v-if="proposals[message.id]?.failed">
                  · <span class="text-warning">{{ proposals[message.id]?.failed }} could not be placed</span>
                </template>
              </span>
            </div>
            <div class="mt-2 flex flex-wrap gap-1">
              <template v-if="proposalState(message) === 'pending'">
                <UButton
                  icon="i-lucide-check-check"
                  :label="`Accept all (${proposals[message.id]?.pending})`"
                  size="xs"
                  @click="emit('accept', message)"
                />
                <UButton
                  label="Reject all"
                  color="neutral"
                  variant="outline"
                  size="xs"
                  @click="emit('reject', message)"
                />
              </template>
              <UButton
                v-else-if="proposalState(message) === 'available'"
                icon="i-lucide-eye"
                label="Show changes in the document"
                color="neutral"
                variant="outline"
                size="xs"
                @click="emit('show', message)"
              />
              <span
                v-else
                class="text-xs text-dimmed"
              >The document changed since this proposal.</span>
            </div>
          </div>
        </div>
      </div>

      <div
        v-if="sending"
        class="mr-2 space-y-2 text-sm"
      >
        <ChatMarkdown
          v-if="live?.text"
          :text="live.text"
        />
        <ul
          v-if="activity?.length && !live?.text"
          class="space-y-0.5 text-xs text-dimmed"
          data-chat-activity
        >
          <li
            v-if="activity.length > 4"
            class="pl-5"
          >
            {{ activity.length - 4 }} earlier lookup{{ activity.length - 4 === 1 ? '' : 's' }}
          </li>
          <li
            v-for="(step, i) in activity.slice(-4)"
            :key="activity.length - 4 + i"
            class="flex items-center gap-1.5 truncate"
          >
            <UIcon
              name="i-lucide-file-search"
              class="size-3.5 shrink-0"
            />
            <span class="truncate">{{ step }}</span>
          </li>
        </ul>
        <p class="flex items-center gap-2 text-xs text-muted">
          <UIcon
            name="i-lucide-loader"
            class="size-3 animate-spin"
          />
          {{ live?.pending || live?.edits.length || live?.answers.length ? 'Drafting changes…' : repoName && readRepo ? (activity?.length ? 'Reading the repository…' : 'Reading the repository and thinking…') : 'Thinking…' }}
        </p>
      </div>
    </div>

    <UAlert
      v-if="disabledReason"
      icon="i-lucide-message-circle-off"
      color="neutral"
      variant="subtle"
      :description="disabledReason"
    />
    <div
      v-else
      class="space-y-2"
    >
      <div
        v-if="selection"
        class="flex items-start gap-2 rounded-md border border-default p-2 text-xs"
      >
        <UIcon
          name="i-lucide-text-select"
          class="mt-0.5 size-3.5 shrink-0 text-muted"
        />
        <span class="line-clamp-3 flex-1 text-muted">{{ selection }}</span>
        <UButton
          icon="i-lucide-x"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Remove selection"
          @click="selection = undefined"
        />
      </div>
      <UTextarea
        v-model="input"
        :rows="3"
        autoresize
        :maxrows="10"
        placeholder="Ask, or ask for a change… (Enter to send, ⌘/Ctrl+L adds the selection)"
        class="w-full"
        :disabled="sending"
        @keydown="onKeydown"
      />
      <div class="flex items-center gap-2">
        <UButton
          v-if="messages.length"
          label="Clear chat"
          color="neutral"
          variant="ghost"
          size="xs"
          :disabled="sending"
          @click="emit('clear')"
        />
        <USwitch
          v-if="repoName"
          v-model="readRepo"
          size="xs"
          label="Read repo"
          :disabled="sending"
          :title="`Answer with read-only lookups in ${repoName} (slower)`"
        />
        <UButton
          icon="i-lucide-text-select"
          label="Add selection"
          color="neutral"
          variant="ghost"
          size="xs"
          @mousedown.prevent
          @click="emit('addSelection')"
        />
        <span class="flex-1" />
        <UButton
          v-if="sending"
          icon="i-lucide-square"
          label="Stop"
          color="neutral"
          variant="outline"
          size="sm"
          @click="emit('stop')"
        />
        <UButton
          v-else
          icon="i-lucide-send"
          label="Send"
          size="sm"
          :disabled="!input.trim()"
          @click="submit()"
        />
      </div>
    </div>
  </div>
</template>
