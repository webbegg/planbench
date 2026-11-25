<script setup lang="ts">
import type { RiskLevel } from '#shared/types/stages'
import { DEPTH_RISKS, SMALL_CHANGE_LABEL, depthFromChecklist, type DepthRiskKey } from '#shared/utils/depth-checklist'

const props = defineProps<{
  /** Current planning depth. */
  risk: RiskLevel
  busy?: boolean
}>()

const emit = defineEmits<{ useRisk: [RiskLevel] }>()

const RISK_LABEL: Record<RiskLevel, string> = { low: 'Low risk: one quick plan', normal: 'Normal: full pipeline', high: 'High risk: full pipeline' }

const risks = ref<DepthRiskKey[]>([])
const small = ref(false)
const result = computed(() => depthFromChecklist({ risks: risks.value, small: small.value }))

function toggle(key: DepthRiskKey, on: boolean | 'indeterminate') {
  risks.value = on === true ? [...risks.value, key] : risks.value.filter(k => k !== key)
}
</script>

<template>
  <section
    class="space-y-4 rounded-md border border-default p-4"
    data-depth-checklist
  >
    <div>
      <h3 class="text-sm font-semibold">
        Pick the depth yourself
      </h3>
      <p class="text-sm text-muted">
        Tick what applies to this change. Any of the first six means a full pipeline at high risk.
      </p>
    </div>
    <div class="space-y-2">
      <UCheckbox
        v-for="item in DEPTH_RISKS"
        :key="item.key"
        :model-value="risks.includes(item.key)"
        :label="item.label"
        @update:model-value="toggle(item.key, $event)"
      />
      <USeparator class="my-3" />
      <UCheckbox
        v-model="small"
        :label="SMALL_CHANGE_LABEL"
      />
    </div>
    <div class="flex flex-wrap items-center gap-2 border-t border-default pt-3">
      <p class="flex-1 text-sm font-semibold">
        Depth: {{ RISK_LABEL[result.risk] }}
      </p>
      <UButton
        v-if="result.risk !== props.risk"
        :label="`Use it (now: ${props.risk})`"
        size="xs"
        :disabled="busy"
        @click="emit('useRisk', result.risk)"
      />
      <UBadge
        v-else
        label="In use"
        color="neutral"
        variant="subtle"
        size="sm"
      />
    </div>
  </section>
</template>
