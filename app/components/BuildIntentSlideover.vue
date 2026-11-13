<script setup lang="ts">
import type { IntentEventKind } from '~/composables/useIntentBuild'

const props = defineProps<{
  notebookId: string
  slug: string
  repoPath?: string
  /** Runs before the build starts (flushes the pending autosave). */
  beforeStart?: () => Promise<void>
}>()

const open = defineModel<boolean>('open', { default: false })

const { job, running, starting, cancelling, error, preview, start, cancel, openFile } = useIntentBuild(props.notebookId)

const targetDir = computed(() => props.repoPath ? `${props.repoPath.replace(/\/+$/, '')}/intent/${props.slug}/` : '')

const EVENT_ICONS: Record<IntentEventKind, { icon: string, class: string }> = {
  status: { icon: 'i-lucide-info', class: 'text-muted' },
  text: { icon: 'i-lucide-message-square', class: 'text-default' },
  tool: { icon: 'i-lucide-wrench', class: 'text-info' },
  denied: { icon: 'i-lucide-shield-x', class: 'text-warning' },
  result: { icon: 'i-lucide-circle-check', class: 'text-success' },
  error: { icon: 'i-lucide-circle-alert', class: 'text-error' }
}

const STATUS_BADGE = {
  running: { label: 'Running', color: 'info' },
  done: { label: 'Done', color: 'success' },
  error: { label: 'Failed', color: 'error' },
  cancelled: { label: 'Cancelled', color: 'neutral' }
} as const

const logEl = useTemplateRef('logEl')
watch(() => job.value?.events.length, async () => {
  await nextTick()
  logEl.value?.scrollTo({ top: logEl.value.scrollHeight })
})

const previewFiles = computed(() => (job.value?.files ?? []).filter(f => f.endsWith('.md')))

function time(at: string) {
  const date = new Date(at)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString()
}
</script>

<template>
  <USlideover
    v-model:open="open"
    title="Build intent"
    description="Writes the notebook and its sources, then an agent drafts the INTENT pack in the target repository."
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <div class="space-y-4">
        <div class="space-y-1">
          <span class="text-xs text-muted">Target folder</span>
          <code class="block truncate rounded bg-elevated px-2 py-1 text-sm">{{ targetDir || 'No target repository set' }}</code>
        </div>

        <div class="flex items-center gap-2">
          <UButton
            icon="i-lucide-hammer"
            label="Start"
            :loading="starting"
            :disabled="running || !repoPath"
            @click="start(beforeStart)"
          />
          <UButton
            v-if="running"
            icon="i-lucide-square"
            label="Cancel"
            color="neutral"
            variant="outline"
            :loading="cancelling"
            @click="cancel"
          />
          <UBadge
            v-if="job"
            :label="STATUS_BADGE[job.status].label"
            :color="STATUS_BADGE[job.status].color"
            variant="subtle"
          />
        </div>

        <UAlert
          v-if="error"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          :description="error"
        />
        <UAlert
          v-if="job?.error && job.status === 'error'"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          title="Build failed"
          :description="job.error"
        />

        <div
          v-if="job"
          ref="logEl"
          class="max-h-80 space-y-1 overflow-y-auto rounded-md border border-default p-2"
        >
          <div
            v-for="(event, i) in job.events"
            :key="i"
            class="flex items-start gap-2 text-xs"
          >
            <UIcon
              :name="EVENT_ICONS[event.kind].icon"
              class="mt-0.5 size-3.5 shrink-0"
              :class="EVENT_ICONS[event.kind].class"
            />
            <span class="shrink-0 text-dimmed tabular-nums">{{ time(event.at) }}</span>
            <span class="min-w-0 break-words whitespace-pre-wrap">{{ event.text }}</span>
          </div>
          <div
            v-if="running"
            class="flex items-center gap-2 text-xs text-muted"
          >
            <UIcon
              name="i-lucide-loader"
              class="size-3.5 animate-spin"
            />
            Working…
          </div>
        </div>

        <div
          v-if="previewFiles.length"
          class="space-y-2"
        >
          <span class="text-sm font-medium">Files</span>
          <div class="flex flex-wrap gap-1">
            <UButton
              v-for="file in previewFiles"
              :key="file"
              :label="file"
              icon="i-lucide-file-text"
              size="xs"
              :color="preview.path === file ? 'primary' : 'neutral'"
              :variant="preview.path === file ? 'soft' : 'outline'"
              @click="openFile(file)"
            />
          </div>
        </div>

        <div
          v-if="preview.path"
          class="space-y-1"
        >
          <span class="text-xs text-muted">{{ preview.path }}</span>
          <UAlert
            v-if="preview.error"
            color="error"
            variant="subtle"
            :description="preview.error"
          />
          <pre
            v-else
            class="max-h-96 overflow-auto rounded-md bg-elevated p-3 text-xs whitespace-pre-wrap"
          >{{ preview.loading ? 'Loading…' : preview.content }}</pre>
        </div>
      </div>
    </template>
  </USlideover>
</template>
