<script setup lang="ts">
import type { Notebook } from '#shared/types/notebook'

const { data: notebooks, refresh } = await useFetch<Omit<Notebook, 'doc'>[]>('/api/notebooks', { default: () => [] })

const toast = useToast()
const open = ref(false)
const form = reactive({ title: '', repoPath: '' })
const creating = ref(false)

async function create() {
  creating.value = true
  try {
    const nb = await api<Notebook>('/api/notebooks', {
      method: 'POST',
      body: { title: form.title, repoPath: form.repoPath || undefined }
    })
    open.value = false
    await navigateTo(`/notebooks/${nb.id}`)
  } catch (error) {
    toast.add({ title: 'Could not create notebook', description: errorMessage(error), color: 'error' })
  } finally {
    creating.value = false
  }
}

async function remove(nb: Omit<Notebook, 'doc'>) {
  if (!confirm(`Delete "${nb.title}" and its sources?`)) return
  await api(`/api/notebooks/${nb.id}`, { method: 'DELETE' })
  await refresh()
}
</script>

<template>
  <div>
    <AppHeader />

    <UContainer class="py-10 space-y-6">
      <div class="flex items-center justify-between gap-4">
        <div>
          <h1 class="text-2xl font-semibold">
            Notebooks
          </h1>
          <p class="text-muted text-sm">
            Collect a feature's resources and build its INTENT pack.
          </p>
        </div>
        <UButton
          icon="i-lucide-plus"
          label="New notebook"
          @click="open = true"
        />
      </div>

      <UEmpty
        v-if="!notebooks.length"
        icon="i-lucide-notebook-pen"
        title="No notebooks yet"
        description="Create one per project or feature you want to plan."
      />

      <div
        v-else
        class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
      >
        <UCard
          v-for="nb in notebooks"
          :key="nb.id"
          class="hover:ring-primary/50 transition"
        >
          <NuxtLink
            :to="`/notebooks/${nb.id}`"
            class="block space-y-1"
          >
            <p class="font-medium truncate">
              {{ nb.title }}
            </p>
            <p class="text-xs text-muted truncate">
              {{ nb.repoPath || 'No target repo' }}
            </p>
            <p class="text-xs text-dimmed">
              Updated {{ new Date(nb.updatedAt).toLocaleString() }}
            </p>
          </NuxtLink>
          <template #footer>
            <div class="flex justify-end">
              <UButton
                icon="i-lucide-trash"
                color="neutral"
                variant="ghost"
                size="xs"
                aria-label="Delete"
                @click="remove(nb)"
              />
            </div>
          </template>
        </UCard>
      </div>
    </UContainer>

    <UModal
      v-model:open="open"
      title="New notebook"
    >
      <template #body>
        <form
          class="space-y-4"
          @submit.prevent="create"
        >
          <UFormField
            label="Title"
            required
          >
            <UInput
              v-model="form.title"
              placeholder="Checkout with Apple Pay"
              class="w-full"
              autofocus
            />
          </UFormField>
          <UFormField
            label="Target repository"
            help="Absolute path; the INTENT pack is written to <repo>/intent/<slug>/"
          >
            <UInput
              v-model="form.repoPath"
              placeholder="/home/me/projects/shop"
              class="w-full"
            />
          </UFormField>
          <div class="flex justify-end">
            <UButton
              type="submit"
              label="Create"
              :loading="creating"
              :disabled="!form.title.trim()"
            />
          </div>
        </form>
      </template>
    </UModal>
  </div>
</template>
