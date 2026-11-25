<script setup>
useHead({
  meta: [
    { name: 'viewport', content: 'width=device-width, initial-scale=1' }
  ],
  link: [
    { rel: 'icon', href: '/favicon.ico' }
  ],
  htmlAttrs: {
    lang: 'en'
  }
})

useSeoMeta({
  title: 'artifactos',
  description: 'Collect a feature\'s resources in a notebook and build an INTENT pack for coding agents.'
})
</script>

<template>
  <UApp>
    <NuxtPage />
  </UApp>
</template>
