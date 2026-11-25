<script setup lang="ts">
import { NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3'
import type { SourceType } from '#shared/types/notebook'
import { RESOURCE_ICONS, sourceStatus } from '../../composables/useResourceNode'
import { SOURCES_KEY } from '../../composables/useSources'

const props = defineProps(nodeViewProps)

// Provided by the notebook page; absent if the editor is used elsewhere.
const sources = inject(SOURCES_KEY, undefined)

const sourceId = computed(() => props.node.attrs.sourceId as string)
const source = computed(() => sources?.byId.value.get(sourceId.value))
const type = computed(() => (source.value?.type ?? props.node.attrs.type) as SourceType)
const title = computed(() => source.value?.title ?? (props.node.attrs.title as string))
const url = computed(() => source.value?.url ?? (props.node.attrs.url as string | null) ?? undefined)
const status = computed(() => sourceStatus(source.value?.meta))
const busy = computed(() => sources?.busy.value.has(sourceId.value) ?? false)
const missing = computed(() => !!sources && !sources.loading.value && !source.value)
</script>

<template>
  <NodeViewWrapper
    as="div"
    class="my-2"
    data-type="resource"
  >
    <div
      class="
        flex items-center gap-3 rounded-md border border-default bg-elevated/50
        px-3 py-2
      "
      :class="{ 'ring-2 ring-primary': selected }"
      contenteditable="false"
    >
      <UIcon
        :name="RESOURCE_ICONS[type] ?? 'i-lucide-file'"
        class="size-5 shrink-0 text-muted"
      />
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2">
          <span class="truncate font-medium">{{ title }}</span>
          <UBadge
            v-if="status"
            :label="status"
            color="neutral"
            variant="subtle"
            size="sm"
          />
          <UBadge
            v-if="missing"
            label="removed"
            color="warning"
            variant="subtle"
            size="sm"
          />
        </div>
        <a
          v-if="url"
          :href="url"
          target="_blank"
          rel="noopener noreferrer"
          class="block truncate text-xs text-muted hover:underline"
        >{{ url }}</a>
      </div>
      <div
        v-if="sources && source"
        class="flex shrink-0 items-center"
      >
        <UButton
          icon="i-lucide-refresh-cw"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Refresh resource"
          :loading="busy"
          @click="sources.refresh(sourceId)"
        />
        <UButton
          icon="i-lucide-sparkles"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Summarize resource"
          :disabled="busy"
          @click="sources.summarize(sourceId)"
        />
      </div>
      <UButton
        v-if="editor.isEditable"
        icon="i-lucide-x"
        color="neutral"
        variant="ghost"
        size="xs"
        aria-label="Remove from document"
        @click="deleteNode()"
      />
    </div>
  </NodeViewWrapper>
</template>
