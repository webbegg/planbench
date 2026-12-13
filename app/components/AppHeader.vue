<script setup lang="ts">
const aiStatus = useAiStatus()
</script>

<template>
  <UHeader
    :toggle="false"
    :ui="{
      container: 'sm:px-14!',
      right: 'justify-end-safe overflow-x-auto py-2'
    }"
  >
    <template #left>
      <NuxtLink
        to="/"
        class="flex items-center gap-2 focus-visible:outline-3 outline-primary/25 rounded-md p-1 -ms-1"
        aria-label="planbench home"
      >
        <UIcon
          name="i-lucide-list-checks"
          class="size-5 shrink-0 text-primary"
        />
        <span class="text-lg font-bold tracking-tight text-highlighted">planbench</span>
      </NuxtLink>

      <slot name="left" />
    </template>

    <template #right>
      <slot />

      <UTooltip
        v-if="aiStatus?.auth === 'claude-code'"
        text="AI runs through your local Claude Code subscription; personal use only"
      >
        <UBadge
          label="Claude Code login"
          icon="i-lucide-terminal"
          color="neutral"
          variant="subtle"
          size="sm"
        />
      </UTooltip>
      <UTooltip
        v-else-if="aiStatus?.auth === 'none'"
        :text="aiStatus.reason"
      >
        <UBadge
          label="AI off"
          icon="i-lucide-circle-off"
          color="warning"
          variant="subtle"
          size="sm"
        />
      </UTooltip>

      <USeparator
        orientation="vertical"
        class="h-7"
      />

      <div
        role="group"
        class="flex items-center gap-0.5"
      >
        <UColorModeButton size="sm" />
      </div>
    </template>
  </UHeader>
</template>
