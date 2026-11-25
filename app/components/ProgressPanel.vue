<script setup lang="ts">
import type { BadgeProps } from '@nuxt/ui'
import type { ProgressSnapshot, ProgressStatus, ProgressTask } from '#shared/types/progress'
import { useProgress } from '~/composables/useProgress'

const props = defineProps<{ notebookId: string, slug: string, progressDoc?: string }>()
const emit = defineEmits<{ 'update:progressDoc': [value: string | undefined] }>()

const toast = useToast()
const { data, loading, error, refresh, saveProgressDoc } = useProgress(props.notebookId)

type SourceKey = 'tickets' | 'brigadev'
const SOURCE_KEYS = ['tickets', 'brigadev'] as const
const sourceLabels: Record<SourceKey, string> = { tickets: 'Tickets', brigadev: 'Brigadev' }
const selected = ref<SourceKey>()
const available = computed(() => SOURCE_KEYS.filter(k => data.value?.[k]))
const current = computed<SourceKey | undefined>(() =>
  selected.value && available.value.includes(selected.value) ? selected.value : available.value[0])
const snapshot = computed<ProgressSnapshot | undefined>(() => current.value ? data.value?.[current.value] : undefined)

const STATUS_ORDER: ProgressStatus[] = ['in_progress', 'blocked', 'pending', 'done', 'dropped']
const STATUS_META: Record<ProgressStatus, { label: string, color: BadgeProps['color'], variant: BadgeProps['variant'] }> = {
  in_progress: { label: 'In progress', color: 'info', variant: 'soft' },
  blocked: { label: 'Blocked', color: 'error', variant: 'soft' },
  pending: { label: 'Pending', color: 'neutral', variant: 'outline' },
  done: { label: 'Done', color: 'success', variant: 'soft' },
  dropped: { label: 'Dropped', color: 'neutral', variant: 'soft' }
}

const groups = computed(() => STATUS_ORDER
  .map(status => ({ status, tasks: (snapshot.value?.tasks ?? []).filter(t => t.status === status) }))
  .filter(g => g.tasks.length))

const total = computed(() => (snapshot.value?.tasks ?? []).filter(t => t.status !== 'dropped').length)
const done = computed(() => snapshot.value?.counts.done ?? 0)

function specChips(task: ProgressTask) {
  return task.spec?.split(/[\s,]+/).filter(Boolean) ?? []
}

const showAllLog = ref(false)
const log = computed(() => {
  const all = snapshot.value?.log ?? []
  return showAllLog.value ? all : all.slice(-10)
})

const docInput = ref(props.progressDoc ?? '')
watch(() => props.progressDoc, (value) => {
  docInput.value = value ?? ''
})
const savingDoc = ref(false)

async function saveDoc(value: string) {
  savingDoc.value = true
  try {
    const updated = await saveProgressDoc(value.trim())
    emit('update:progressDoc', updated.progressDoc)
    if (!updated.progressDoc && selected.value === 'brigadev') selected.value = undefined
  } catch (e) {
    toast.add({ title: 'Could not save the progress doc', description: errorMessage(e), color: 'error' })
  } finally {
    savingDoc.value = false
  }
}

function formatDate(iso: string) {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString()
}
</script>

<template>
  <div class="space-y-4">
    <div class="flex items-center justify-between gap-2">
      <div
        v-if="available.length"
        class="flex gap-1"
      >
        <UButton
          v-for="key in SOURCE_KEYS"
          :key="key"
          :label="sourceLabels[key]"
          size="xs"
          :color="current === key ? 'primary' : 'neutral'"
          :variant="current === key ? 'soft' : 'ghost'"
          :disabled="!available.includes(key)"
          @click="selected = key"
        />
      </div>
      <span v-else />
      <UButton
        icon="i-lucide-refresh-cw"
        size="xs"
        color="neutral"
        variant="ghost"
        aria-label="Refresh progress"
        :loading="loading"
        @click="refresh"
      />
    </div>

    <UAlert
      v-if="error"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      :description="error"
    />

    <div
      v-if="data && !snapshot"
      class="space-y-1 rounded-md border border-dashed border-default p-3 text-sm text-muted"
    >
      <template v-if="data.ticketsPath">
        <p>No task tickets yet. Approve the plan, then <strong>Create tasks</strong>: each task becomes a ticket your coding agent works through, setting its <code>Status:</code> as it goes.</p>
        <p class="text-xs break-all">
          {{ data.ticketsPath }}/
        </p>
      </template>
      <p
        v-else
        class="text-xs"
      >
        Link a brigadev feature doc below to follow its tasks here.
      </p>
    </div>

    <template v-if="snapshot">
      <div class="space-y-1">
        <p
          v-if="snapshot.title"
          class="truncate text-sm font-medium"
        >
          {{ snapshot.title }}
        </p>
        <UProgress
          :model-value="done"
          :max="Math.max(total, 1)"
          size="sm"
        />
        <p class="text-xs text-muted">
          {{ done }} / {{ total }} done · updated {{ formatDate(snapshot.updatedAt) }}
        </p>
        <p class="truncate text-xs text-dimmed">
          {{ snapshot.path }}
        </p>
      </div>

      <UAlert
        v-if="snapshot.warnings.length"
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        title="Parse warnings"
      >
        <template #description>
          <ul class="list-disc pl-4">
            <li
              v-for="(w, i) in snapshot.warnings"
              :key="i"
            >
              {{ w }}
            </li>
          </ul>
        </template>
      </UAlert>

      <div
        v-for="group in groups"
        :key="group.status"
        class="space-y-2"
      >
        <div class="flex items-center gap-2">
          <UBadge
            :label="STATUS_META[group.status].label"
            :color="STATUS_META[group.status].color"
            :variant="STATUS_META[group.status].variant"
            size="sm"
          />
          <span class="text-xs text-muted">{{ group.tasks.length }}</span>
        </div>
        <div
          v-for="task in group.tasks"
          :key="task.id"
          class="space-y-1 rounded-md border border-default p-2"
        >
          <p class="text-sm">
            <span class="font-mono text-xs text-muted">{{ task.id }}</span>
            {{ task.title }}
          </p>
          <div
            v-if="specChips(task).length"
            class="flex flex-wrap gap-1"
          >
            <UBadge
              v-for="spec in specChips(task)"
              :key="spec"
              :label="spec"
              color="neutral"
              variant="subtle"
              size="sm"
            />
          </div>
          <p
            v-if="task.note"
            class="text-xs text-dimmed"
          >
            {{ task.note }}
          </p>
          <p
            v-if="task.evidence"
            class="text-xs break-words text-muted"
          >
            {{ task.evidence }}
          </p>
        </div>
      </div>

      <div
        v-if="snapshot.log.length"
        class="space-y-1"
      >
        <div class="flex items-center justify-between">
          <p class="text-xs font-medium text-muted uppercase">
            Log
          </p>
          <UButton
            v-if="snapshot.log.length > 10"
            :label="showAllLog ? 'Show last 10' : `Show all (${snapshot.log.length})`"
            size="xs"
            color="neutral"
            variant="link"
            @click="showAllLog = !showAllLog"
          />
        </div>
        <ul class="space-y-1 text-xs">
          <li
            v-for="(entry, i) in log"
            :key="i"
            class="break-words"
          >
            {{ entry }}
          </li>
        </ul>
      </div>
    </template>

    <div
      v-if="data?.commits.length"
      class="space-y-1"
    >
      <p class="text-xs font-medium text-muted uppercase">
        Recent commits
      </p>
      <ul class="space-y-1.5">
        <li
          v-for="commit in data.commits"
          :key="commit.hash"
          class="text-xs"
        >
          <div class="flex flex-wrap items-center gap-1">
            <code class="text-muted">{{ commit.short }}</code>
            <UBadge
              v-for="taskId in commit.taskIds"
              :key="taskId"
              :label="taskId"
              color="info"
              variant="subtle"
              size="sm"
            />
            <span class="break-words">{{ commit.subject }}</span>
          </div>
          <p class="text-dimmed">
            {{ commit.author }} · {{ formatDate(commit.date) }}
          </p>
        </li>
      </ul>
    </div>

    <form
      class="space-y-2 border-t border-default pt-3"
      @submit.prevent="saveDoc(docInput)"
    >
      <UFormField
        label="Brigadev feature doc"
        help="Absolute path to a .md under ~/.brigadev/"
      >
        <UInput
          v-model="docInput"
          placeholder="/home/me/.brigadev/project/tasks/feature.md"
          size="sm"
          class="w-full"
        />
      </UFormField>
      <div class="flex gap-2">
        <UButton
          type="submit"
          label="Save"
          size="xs"
          :loading="savingDoc"
        />
        <UButton
          v-if="progressDoc"
          label="Clear"
          size="xs"
          color="neutral"
          variant="ghost"
          :disabled="savingDoc"
          @click="saveDoc('')"
        />
      </div>
    </form>
  </div>
</template>
