<script setup lang="ts">
import type { RiskLevel, StageKey, StageState, StageStatus } from '#shared/types/stages'
import { RISK_LEVELS, STAGE_INFO } from '#shared/utils/stages'

export type StageTab = 'brief' | 'triage' | StageKey

/** Rail badge for the triage step; omitted for notebooks outside a project (no repo to read). */
export interface TriageBadge {
  label: string
  color: 'neutral' | 'success' | 'warning' | 'info'
  icon: string
  iconClass: string
}

defineProps<{
  states: StageState[]
  risk: RiskLevel
  busy?: boolean
  triage?: TriageBadge
}>()

const active = defineModel<StageTab>('active', { required: true })
const emit = defineEmits<{ 'update:risk': [RiskLevel] }>()

const STATUS: Record<StageStatus, { label: string, color: 'neutral' | 'success' | 'warning', icon: string, iconClass: string }> = {
  empty: { label: 'Not started', color: 'neutral', icon: 'i-lucide-circle-dashed', iconClass: 'text-muted' },
  draft: { label: 'Draft', color: 'neutral', icon: 'i-lucide-circle-dot', iconClass: 'text-muted' },
  changed: { label: 'Changed', color: 'warning', icon: 'i-lucide-circle-alert', iconClass: 'text-warning' },
  stale: { label: 'Stale', color: 'warning', icon: 'i-lucide-history', iconClass: 'text-warning' },
  approved: { label: 'Approved', color: 'success', icon: 'i-lucide-circle-check', iconClass: 'text-success' }
}

const riskItems = RISK_LEVELS.map(value => ({
  value,
  label: { low: 'Low risk · quick plan', normal: 'Normal · full pipeline', high: 'High risk · full pipeline' }[value]
}))
</script>

<template>
  <nav
    aria-label="Planning stages"
    class="flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible"
  >
    <button
      type="button"
      class="flex shrink-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-elevated"
      :class="active === 'brief' ? 'bg-elevated font-medium' : ''"
      @click="active = 'brief'"
    >
      <UIcon
        name="i-lucide-notebook-pen"
        class="size-4 shrink-0 text-muted"
      />
      <span class="min-w-0">
        <span class="block truncate">Brief</span>
        <span class="hidden truncate text-xs text-muted lg:block">The work item, in your words</span>
      </span>
    </button>

    <button
      v-if="triage"
      type="button"
      class="flex shrink-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-elevated"
      :class="active === 'triage' ? 'bg-elevated font-medium' : ''"
      :aria-current="active === 'triage' ? 'step' : undefined"
      @click="active = 'triage'"
    >
      <UIcon
        :name="triage.icon"
        class="size-4 shrink-0"
        :class="triage.iconClass"
      />
      <span class="min-w-0 flex-1">
        <span class="block truncate">Triage</span>
        <span class="hidden truncate text-xs text-muted lg:block">Enough to plan? How deep?</span>
      </span>
      <UBadge
        :label="triage.label"
        :color="triage.color"
        variant="subtle"
        size="sm"
        class="hidden lg:inline-flex"
      />
    </button>

    <button
      v-for="(stage, i) in states"
      :key="stage.key"
      type="button"
      class="flex shrink-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-elevated"
      :class="active === stage.key ? 'bg-elevated font-medium' : ''"
      :aria-current="active === stage.key ? 'step' : undefined"
      @click="active = stage.key"
    >
      <UIcon
        :name="stage.locked ? 'i-lucide-lock' : STATUS[stage.status].icon"
        class="size-4 shrink-0"
        :class="stage.locked ? 'text-dimmed' : STATUS[stage.status].iconClass"
      />
      <span class="min-w-0 flex-1">
        <span class="block truncate">{{ i + 1 }}. {{ STAGE_INFO[stage.key].label }}</span>
        <span class="hidden truncate text-xs text-muted lg:block">{{ STAGE_INFO[stage.key].question }}</span>
      </span>
      <UBadge
        :label="stage.locked ? 'Locked' : STATUS[stage.status].label"
        :color="stage.locked ? 'neutral' : STATUS[stage.status].color"
        variant="subtle"
        size="sm"
        class="hidden lg:inline-flex"
      />
    </button>

    <USeparator class="my-2 hidden lg:flex" />

    <UFormField
      label="Planning depth"
      help="Depth follows risk and ambiguity."
      class="hidden lg:block"
    >
      <USelect
        :model-value="risk"
        :items="riskItems"
        :disabled="busy"
        class="w-full"
        @update:model-value="(v: RiskLevel) => emit('update:risk', v)"
      />
    </UFormField>
  </nav>
</template>
