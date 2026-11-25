<script setup lang="ts">
import type { StageKey, StageState } from '#shared/types/stages'
import { STAGE_INFO } from '#shared/utils/stages'

const props = defineProps<{
  state: StageState
  busy?: boolean
  /** True while an edit is not yet saved; approving then would approve an older version. */
  dirty?: boolean
}>()

const emit = defineEmits<{
  approve: []
  revoke: []
  goto: [StageKey]
  start: ['template' | 'blank']
}>()

const info = computed(() => STAGE_INFO[props.state.key])
const canApprove = computed(() => !props.state.locked && ['draft', 'changed', 'stale'].includes(props.state.status))
const approvedAt = computed(() => {
  const at = props.state.record?.approval?.approvedAt
  return at ? new Date(at).toLocaleString() : ''
})
</script>

<template>
  <div class="mx-auto max-w-4xl space-y-3 px-4 pt-6 sm:px-14">
    <div class="flex flex-wrap items-center gap-3">
      <UIcon
        :name="info.icon"
        class="size-5 text-muted"
      />
      <div class="min-w-0 flex-1">
        <h2 class="font-semibold">
          {{ info.label }}
        </h2>
        <p class="text-sm text-muted">
          {{ info.question }}
        </p>
      </div>
      <span
        v-if="state.record"
        class="font-mono text-xs text-dimmed"
        :title="state.record.fingerprint"
      >v·{{ state.record.fingerprint.slice(0, 8) }}</span>
      <UButton
        v-if="state.record?.approval"
        label="Revoke approval"
        color="neutral"
        variant="ghost"
        size="sm"
        :disabled="busy"
        @click="emit('revoke')"
      />
      <UButton
        v-if="canApprove"
        icon="i-lucide-badge-check"
        label="Approve this version"
        size="sm"
        :loading="busy"
        :disabled="dirty"
        @click="emit('approve')"
      />
    </div>

    <UAlert
      v-if="state.locked && state.blockedBy"
      icon="i-lucide-lock"
      color="neutral"
      variant="subtle"
      :title="`Approve ${STAGE_INFO[state.blockedBy].label} first`"
      description="Each stage builds only on approved earlier stages, so this one is read-only until then."
      :actions="[{ label: `Go to ${STAGE_INFO[state.blockedBy].label}`, color: 'neutral', variant: 'outline', onClick: () => emit('goto', state.blockedBy!) }]"
    />
    <UAlert
      v-else-if="state.status === 'stale'"
      icon="i-lucide-history"
      color="warning"
      variant="subtle"
      title="An earlier stage changed after this was approved"
      description="Check this document against the new upstream version, update it if needed, then approve it again."
    />
    <UAlert
      v-else-if="state.status === 'changed'"
      icon="i-lucide-circle-alert"
      color="warning"
      variant="subtle"
      title="Edited since approval"
      description="The approval covered an older version. Later stages stay locked until you approve this one."
    />
    <UAlert
      v-else-if="state.status === 'approved'"
      icon="i-lucide-circle-check"
      color="success"
      variant="subtle"
      :title="`Approved ${approvedAt}`"
      description="Editing creates a new version and locks later stages until you approve it again."
    />

    <div
      v-if="state.status === 'empty' && !state.locked && !state.record"
      class="rounded-lg border border-dashed border-default p-6 text-center"
    >
      <p class="mb-4 text-sm text-muted">
        Start {{ info.label }} from the course structure, or with a blank page.
      </p>
      <div class="flex justify-center gap-2">
        <UButton
          icon="i-lucide-layout-template"
          label="Start from template"
          :loading="busy"
          @click="emit('start', 'template')"
        />
        <UButton
          label="Start blank"
          color="neutral"
          variant="outline"
          :disabled="busy"
          @click="emit('start', 'blank')"
        />
      </div>
    </div>
  </div>
</template>
