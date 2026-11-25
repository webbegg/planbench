<script setup lang="ts">
import type { RiskLevel } from '#shared/types/stages'
import type { TriageGap, TriageView } from '#shared/types/triage'
import type { TriageJob } from '~/composables/useTriage'

const props = defineProps<{
  view: TriageView
  job: TriageJob | null
  running: boolean
  /** Current planning depth. */
  risk: RiskLevel
  slug: string
  error?: string
  /** Why triage can't run (AI off), if so. */
  disabledReason?: string
  busy?: boolean
}>()

const emit = defineEmits<{
  run: []
  cancel: []
  useRisk: [RiskLevel]
  next: []
}>()

const RISK_LABEL: Record<RiskLevel, string> = { low: 'Low risk: one quick plan', normal: 'Normal: full pipeline', high: 'High risk: full pipeline' }

const result = computed(() => props.view.triage)
const blocking = computed(() => result.value?.gaps.filter(g => g.blocking) ?? [])
const recentEvents = computed(() => (props.job?.events ?? []).slice(-8))
const lastError = computed(() => props.job?.status === 'error' ? props.job.error : undefined)

const gapIcon = (gap: TriageGap) => gap.type === 'research' ? 'i-lucide-search' : 'i-lucide-message-circle-question'
</script>

<template>
  <div class="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-14">
    <div class="flex flex-wrap items-center gap-3">
      <UIcon
        name="i-lucide-scan-search"
        class="size-5 text-muted"
      />
      <div class="min-w-0 flex-1">
        <h2 class="font-semibold">
          Triage
        </h2>
        <p class="text-sm text-muted">
          Reads the Brief, its sources and the repository (read-only), then says whether there is enough to plan and how deep to go.
        </p>
      </div>
      <UButton
        v-if="running"
        icon="i-lucide-square"
        label="Cancel"
        color="neutral"
        variant="outline"
        size="sm"
        @click="emit('cancel')"
      />
      <UTooltip
        v-else
        :text="disabledReason"
        :disabled="!disabledReason"
      >
        <span>
          <UButton
            :icon="result ? 'i-lucide-refresh-cw' : 'i-lucide-play'"
            :label="result ? 'Run again' : 'Run triage'"
            size="sm"
            :color="result && !view.stale ? 'neutral' : 'primary'"
            :variant="result && !view.stale ? 'outline' : 'solid'"
            :disabled="!!disabledReason"
            @click="emit('run')"
          />
        </span>
      </UTooltip>
    </div>

    <UAlert
      v-if="error || lastError"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-x"
      title="Triage failed"
      :description="error || lastError"
    />

    <div
      v-if="running"
      class="space-y-2 rounded-md border border-default p-4"
    >
      <p class="flex items-center gap-2 text-sm font-medium">
        <UIcon
          name="i-lucide-loader"
          class="size-4 animate-spin"
        />
        Reading the repository…
      </p>
      <ul class="space-y-1 font-mono text-xs text-muted">
        <li
          v-for="(event, i) in recentEvents"
          :key="i"
          class="truncate"
          :class="event.kind === 'denied' ? 'text-warning' : ''"
        >
          {{ event.text }}
        </li>
      </ul>
    </div>

    <template v-else-if="!result && disabledReason">
      <UAlert
        color="warning"
        variant="subtle"
        icon="i-lucide-circle-off"
        title="Triage needs AI, which is off"
        :description="disabledReason"
      />
      <DepthChecklist
        :risk="risk"
        :busy="busy"
        @use-risk="emit('useRisk', $event)"
      />
    </template>

    <UEmpty
      v-else-if="!result"
      icon="i-lucide-scan-search"
      title="Not triaged yet"
      description="Write the task in the Brief (or attach the ticket as a source), then run triage. It takes a minute or two."
    />

    <template v-if="result">
      <UAlert
        v-if="view.stale"
        color="warning"
        variant="subtle"
        icon="i-lucide-history"
        title="The Brief or its sources changed since this triage"
        description="Run it again to re-check the gaps and the depth."
      />

      <div class="flex flex-wrap items-center gap-2">
        <UBadge
          :label="result.verdict === 'ready' ? 'Ready to plan' : 'Needs information'"
          :color="result.verdict === 'ready' ? 'success' : 'warning'"
          :icon="result.verdict === 'ready' ? 'i-lucide-circle-check' : 'i-lucide-circle-help'"
          variant="subtle"
        />
        <span class="text-xs text-dimmed">{{ new Date(result.ranAt).toLocaleString() }}</span>
      </div>

      <p class="text-sm">
        {{ result.summary }}
      </p>

      <section class="space-y-2 rounded-md border border-default p-4">
        <div class="flex flex-wrap items-center gap-2">
          <h3 class="flex-1 text-sm font-semibold">
            Recommended depth: {{ RISK_LABEL[result.risk] }}
          </h3>
          <UButton
            v-if="result.risk !== risk"
            :label="`Use it (now: ${risk})`"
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
        <ul class="list-disc space-y-1 pl-5 text-sm text-muted">
          <li
            v-for="(reason, i) in result.reasons"
            :key="i"
          >
            {{ reason }}
          </li>
        </ul>
      </section>

      <section
        v-if="result.gaps.length"
        class="space-y-3"
      >
        <h3 class="text-sm font-semibold">
          Open questions ({{ result.gaps.length }}{{ blocking.length ? `, ${blocking.length} blocking` : '' }})
        </h3>
        <div
          v-for="gap in result.gaps"
          :key="gap.question"
          class="space-y-1 rounded-md border border-default p-3"
        >
          <div class="flex flex-wrap items-center gap-2">
            <UIcon
              :name="gapIcon(gap)"
              class="size-4 text-muted"
            />
            <span class="flex-1 text-sm font-medium">{{ gap.question }}</span>
            <UBadge
              v-if="gap.blocking"
              label="Blocking"
              color="warning"
              variant="subtle"
              size="sm"
            />
            <UBadge
              :label="gap.type"
              color="neutral"
              variant="outline"
              size="sm"
            />
          </div>
          <p class="text-xs text-muted">
            {{ gap.why }}
          </p>
          <p
            v-if="gap.recommendation"
            class="text-xs"
          >
            <span class="text-muted">Recommended:</span> {{ gap.recommendation }}
          </p>
          <p
            v-if="gap.issue"
            class="font-mono text-xs text-dimmed"
          >
            .scratch/{{ slug }}/{{ gap.issue }}
          </p>
        </div>
      </section>

      <section
        v-if="result.touchedAreas.length"
        class="space-y-2"
      >
        <h3 class="text-sm font-semibold">
          Likely touched
        </h3>
        <ul class="space-y-1 text-sm">
          <li
            v-for="area in result.touchedAreas"
            :key="area.path"
          >
            <code class="text-xs">{{ area.path }}</code> <span class="text-muted">· {{ area.why }}</span>
          </li>
        </ul>
      </section>

      <section
        v-if="result.fog.length"
        class="space-y-2"
      >
        <h3 class="text-sm font-semibold">
          Not yet specified
        </h3>
        <ul class="list-disc space-y-1 pl-5 text-sm text-muted">
          <li
            v-for="(item, i) in result.fog"
            :key="i"
          >
            {{ item }}
          </li>
        </ul>
      </section>

      <div class="flex justify-end">
        <UButton
          :label="result.verdict === 'ready' ? 'Continue planning' : 'Answer the questions in Research'"
          trailing-icon="i-lucide-arrow-right"
          :disabled="running"
          @click="emit('next')"
        />
      </div>
    </template>
  </div>
</template>
