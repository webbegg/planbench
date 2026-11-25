<script setup lang="ts">
import { optionAnswer, type IssueOption, type PlanIssue } from '#shared/types/issue'

const props = defineProps<{
  issue: PlanIssue
  /** Saving this ticket's answer or deferral. */
  saving?: boolean
  /** Why the chat can't discuss it (AI off), if so. */
  chatDisabledReason?: string
}>()

const emit = defineEmits<{
  answer: [text: string]
  defer: [assumption: string]
  discuss: []
}>()

const choice = ref<string>()
const other = ref('')
const otherOpen = ref(false)

const options = computed(() => props.issue.options ?? [])
const recommendedOption = computed(() => options.value.find(o => o.key === props.issue.recommended))
/** One-click answer: the recommended option, or the free-text recommendation. */
const recommendedAnswer = computed(() => recommendedOption.value ? optionAnswer(recommendedOption.value) : props.issue.recommendation)
const items = computed(() => options.value.map(o => ({ value: o.key, label: `${o.key}. ${o.label}`, description: o.consequence, option: o })))

const chosenAnswer = computed(() => {
  if (other.value.trim()) return other.value.trim()
  const option = options.value.find(o => o.key === choice.value)
  return option && optionAnswer(option)
})

// Picking an option and writing your own are exclusive
watch(choice, (value) => {
  if (value) other.value = ''
})
watch(other, (value) => {
  if (value.trim()) choice.value = undefined
})

/** What "Decide later" assumes: your current pick, else the recommendation. */
const assumption = computed(() => chosenAnswer.value ?? recommendedAnswer.value)
const isResearch = computed(() => props.issue.type === 'research')
const number = computed(() => String(props.issue.number).padStart(2, '0'))
const isRecommended = (option: IssueOption) => option.key === props.issue.recommended
</script>

<template>
  <div
    class="space-y-3 rounded-md border p-3"
    :class="issue.blocking ? 'border-warning/50' : 'border-default'"
    data-question-card
    :data-issue="issue.file"
  >
    <div class="flex flex-wrap items-center gap-1.5">
      <UBadge
        :label="isResearch ? 'Look up' : 'Decide'"
        :icon="isResearch ? 'i-lucide-search' : 'i-lucide-message-circle-question'"
        color="neutral"
        variant="subtle"
        size="sm"
      />
      <UBadge
        v-if="issue.blocking"
        label="Blocking"
        color="warning"
        variant="subtle"
        size="sm"
      />
      <span class="ml-auto font-mono text-xs text-dimmed">#{{ number }}</span>
    </div>

    <div class="space-y-1">
      <p class="text-sm font-medium">
        {{ issue.question ?? issue.title }}
      </p>
      <p
        v-if="issue.why"
        class="text-xs text-muted"
      >
        {{ issue.why }}
      </p>
    </div>

    <URadioGroup
      v-if="items.length"
      v-model="choice"
      :items="items"
      variant="card"
      size="sm"
      :ui="{ fieldset: 'gap-1.5', item: 'p-2.5', description: 'text-xs' }"
      :aria-label="issue.question ?? issue.title"
    >
      <template #label="{ item }">
        <span class="flex flex-wrap items-center gap-1.5">
          {{ item.label }}
          <UBadge
            v-if="isRecommended(item.option)"
            label="Recommended"
            color="primary"
            variant="subtle"
            size="sm"
          />
        </span>
      </template>
    </URadioGroup>
    <div
      v-else-if="issue.recommendation"
      class="rounded-md bg-elevated/60 p-2.5 text-sm"
    >
      <span class="text-xs font-medium text-muted">Recommended:</span> {{ issue.recommendation }}
    </div>

    <UButton
      v-if="!otherOpen && !other"
      label="Other answer…"
      icon="i-lucide-pencil"
      color="neutral"
      variant="link"
      size="xs"
      class="px-0"
      @click="otherOpen = true"
    />
    <UTextarea
      v-else
      v-model="other"
      :rows="2"
      autoresize
      size="sm"
      class="w-full"
      placeholder="Your answer, in your words"
    />

    <div class="flex flex-wrap items-center gap-1.5">
      <UButton
        label="Record answer"
        size="xs"
        :disabled="!chosenAnswer || saving"
        :loading="saving && !!chosenAnswer"
        data-record
        @click="chosenAnswer && emit('answer', chosenAnswer)"
      />
      <UButton
        v-if="recommendedAnswer"
        label="Accept recommendation"
        icon="i-lucide-check"
        size="xs"
        color="neutral"
        variant="outline"
        :disabled="saving"
        data-accept
        @click="emit('answer', recommendedAnswer!)"
      />
      <UTooltip
        v-if="!issue.blocking"
        :text="assumption ? `The plan assumes: ${assumption}` : 'Pick or write what the plan should assume meanwhile'"
      >
        <span>
          <UButton
            label="Decide later"
            icon="i-lucide-clock"
            size="xs"
            color="neutral"
            variant="ghost"
            :disabled="!assumption || saving"
            data-defer
            @click="assumption && emit('defer', assumption)"
          />
        </span>
      </UTooltip>
      <UTooltip
        :text="chatDisabledReason ?? (isResearch ? 'Ask the AI to look it up in the chat' : 'Talk it through in the chat')"
      >
        <span>
          <UButton
            :label="isResearch ? 'Look it up' : 'Discuss'"
            :icon="isResearch ? 'i-lucide-search' : 'i-lucide-messages-square'"
            size="xs"
            color="neutral"
            variant="ghost"
            :disabled="!!chatDisabledReason"
            @click="emit('discuss')"
          />
        </span>
      </UTooltip>
    </div>
  </div>
</template>
