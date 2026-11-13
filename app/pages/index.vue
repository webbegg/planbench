<script setup lang="ts">
import type { JSONContent } from '@tiptap/core'

const content = ref<JSONContent>()
</script>

<template>
  <div>
    <AppHeader />
    <NotebookEditor v-model="content" />
  </div>
</template>
