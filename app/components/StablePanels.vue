<script setup lang="ts">
/**
 * Tab panels stacked in one grid cell: the box is as tall as the tallest panel, so switching
 * tabs (or a panel's state) never resizes or re-centers the surrounding modal. Inactive panels
 * stay rendered but invisible and inert (not focusable, hidden from assistive tech).
 *
 *   <StablePanels :active="tab"><template #url>…</template><template #note>…</template></StablePanels>
 */
defineProps<{ active: string }>()
const slots = useSlots()
const names = computed(() => Object.keys(slots))
</script>

<template>
  <div class="grid">
    <div
      v-for="name in names"
      :key="name"
      class="col-start-1 row-start-1 min-w-0"
      :class="name === active ? undefined : 'invisible pointer-events-none'"
      :inert="name !== active"
      :aria-hidden="name === active ? undefined : 'true'"
      :data-panel="name"
    >
      <slot :name="name" />
    </div>
  </div>
</template>
