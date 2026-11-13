<script setup lang="ts">
import type { Source } from '#shared/types/notebook'
import { RESOURCE_ICONS, sourceStatus } from '~/composables/useResourceNode'
import { SOURCES_KEY } from '~/composables/useSources'

const emit = defineEmits<{ insert: [source: Source], add: [] }>()

const sources = inject(SOURCES_KEY)!
const expanded = ref(new Set<string>())

const PREVIEW_CHARS = 600

function toggle(id: string) {
  if (expanded.value.has(id)) expanded.value.delete(id)
  else expanded.value.add(id)
}

function preview(source: Source) {
  if (expanded.value.has(source.id) || source.markdown.length <= PREVIEW_CHARS) return source.markdown
  return `${source.markdown.slice(0, PREVIEW_CHARS)}…`
}

function fetched(at: string) {
  const date = new Date(at)
  return Number.isNaN(date.getTime()) ? at : date.toLocaleString()
}

async function remove(source: Source) {
  if (!confirm(`Remove "${source.title}" from this notebook?`)) return
  await sources.remove(source.id)
}
</script>

<template>
  <div class="space-y-3">
    <div class="flex items-center justify-between gap-2">
      <span class="text-sm text-muted">{{ sources.sources.value.length }} sources</span>
      <UButton
        icon="i-lucide-plus"
        label="Add"
        size="xs"
        variant="soft"
        @click="emit('add')"
      />
    </div>

    <UEmpty
      v-if="!sources.loading.value && !sources.sources.value.length"
      icon="i-lucide-library"
      title="No sources yet"
      description="Paste a link in the editor or add one here."
    />

    <div
      v-for="source in sources.sources.value"
      :key="source.id"
      class="space-y-2 rounded-md border border-default p-3"
    >
      <div class="flex items-start gap-2">
        <UIcon
          :name="RESOURCE_ICONS[source.type] ?? 'i-lucide-file'"
          class="mt-0.5 size-4 shrink-0 text-muted"
        />
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <span class="truncate text-sm font-medium">{{ source.title }}</span>
            <UBadge
              v-if="sourceStatus(source.meta)"
              :label="sourceStatus(source.meta)"
              color="neutral"
              variant="subtle"
              size="sm"
            />
          </div>
          <a
            v-if="source.url"
            :href="source.url"
            target="_blank"
            rel="noopener noreferrer"
            class="block truncate text-xs text-muted hover:underline"
          >{{ source.url }}</a>
          <span class="text-xs text-dimmed">Fetched {{ fetched(source.fetchedAt) }}</span>
        </div>
      </div>

      <div
        v-if="source.summary"
        class="rounded-sm bg-elevated/50 p-2 text-xs"
      >
        <div class="mb-1 font-medium text-muted">
          Summary
        </div>
        <pre class="font-sans whitespace-pre-wrap">{{ source.summary }}</pre>
      </div>

      <pre
        class="
          max-h-96 overflow-auto rounded-sm bg-muted p-2 text-xs
          whitespace-pre-wrap
        "
      >{{ preview(source) }}</pre>
      <UButton
        v-if="source.markdown.length > PREVIEW_CHARS"
        :label="expanded.has(source.id) ? 'Show less' : 'Show more'"
        color="neutral"
        variant="link"
        size="xs"
        class="px-0"
        @click="toggle(source.id)"
      />

      <div class="flex flex-wrap items-center gap-1">
        <UButton
          icon="i-lucide-text-cursor-input"
          label="Insert in doc"
          size="xs"
          variant="soft"
          @click="emit('insert', source)"
        />
        <UButton
          icon="i-lucide-refresh-cw"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Refresh"
          :loading="sources.busy.value.has(source.id)"
          @click="sources.refresh(source.id)"
        />
        <UButton
          icon="i-lucide-sparkles"
          color="neutral"
          variant="ghost"
          size="xs"
          :label="source.summary ? 'Re-summarize' : 'Summarize'"
          :disabled="sources.busy.value.has(source.id)"
          @click="sources.summarize(source.id)"
        />
        <UButton
          icon="i-lucide-trash-2"
          color="error"
          variant="ghost"
          size="xs"
          aria-label="Remove source"
          :disabled="sources.busy.value.has(source.id)"
          @click="remove(source)"
        />
      </div>
    </div>
  </div>
</template>
