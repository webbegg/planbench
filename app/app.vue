<script setup>
useHead({
  meta: [
    { name: 'viewport', content: 'width=device-width, initial-scale=1' }
  ],
  link: [
    { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }
  ],
  htmlAttrs: {
    lang: 'en'
  }
})

useSeoMeta({
  title: 'planbench',
  titleTemplate: title => title && title !== 'planbench' ? `${title} · planbench` : 'planbench',
  description: 'Plan a feature against its repository and hand task tickets to coding agents.'
})
</script>

<template>
  <UApp>
    <NuxtPage />
  </UApp>
</template>
