<script setup lang="ts">
import type { TabsItem } from '@nuxt/ui'
import type { Notebook } from '#shared/types/notebook'
import type { Project } from '#shared/types/project'

interface ProjectNotebook { id: string, title: string, slug: string, updatedAt: string, missing?: boolean }

const route = useRoute()
const id = route.params.id as string
const toast = useToast()

const { data, error, refresh } = await useFetch<{ project: Project, notebooks: ProjectNotebook[] }>(`/api/projects/${id}`)
if (error.value) throw createError({ status: error.value.statusCode ?? 404, message: 'Project not found' })

const open = ref(false)
const intake = ref<'description' | 'jira'>('description')
const intakeTabs: TabsItem[] = [
  { label: 'Description', value: 'description', icon: 'i-lucide-text' },
  { label: 'Jira ticket', value: 'jira', icon: 'i-simple-icons-jira' }
]
const form = reactive({ title: '', description: '', ticketUrl: '' })
const creating = ref(false)
const canCreate = computed(() => intake.value === 'description'
  ? !!form.title.trim() && !!form.description.trim()
  : /^https?:\/\/\S+$/.test(form.ticketUrl.trim()))

/**
 * Starts a plan from a task description (it becomes the map's Destination) or a Jira ticket
 * (fetched as a source; its title names the plan unless one is given).
 */
async function createPlan() {
  creating.value = true
  let nb: Notebook | undefined
  try {
    const jira = intake.value === 'jira'
    nb = await api<Notebook>('/api/notebooks', {
      method: 'POST',
      body: {
        title: form.title.trim() || 'New plan from a Jira ticket',
        projectId: id,
        brief: jira ? form.description.trim() || undefined : form.description.trim()
      }
    })
    if (jira) {
      const source = await api<{ title: string }>(`/api/notebooks/${nb.id}/sources`, { method: 'POST', body: { url: form.ticketUrl.trim() } })
      if (!form.title.trim()) await api<Notebook>(`/api/notebooks/${nb.id}`, { method: 'PATCH', body: { title: source.title } })
    }
    open.value = false
    // A new plan opens on triage, which starts by itself when AI is on
    await navigateTo(`/notebooks/${nb.id}?triage=auto`)
  } catch (err) {
    toast.add({
      title: nb ? 'Plan created, but the ticket could not be added' : 'Could not create the plan',
      description: errorMessage(err),
      color: 'error'
    })
    if (nb) await navigateTo(`/notebooks/${nb.id}?triage=auto`)
  } finally {
    creating.value = false
  }
}

async function archive(nb: ProjectNotebook) {
  if (!confirm(`Archive "${nb.title}"? Its folder moves to .scratch/.archived/ in the repository.`)) return
  try {
    await api(`/api/notebooks/${nb.id}`, { method: 'DELETE' })
    await refresh()
  } catch (err) {
    toast.add({ title: 'Could not archive', description: errorMessage(err), color: 'error' })
  }
}

async function forgetProject() {
  if (!confirm(`Remove "${data.value?.project.name}" from the app? Files in the repository are not touched.`)) return
  await api(`/api/projects/${id}`, { method: 'DELETE' })
  await navigateTo('/')
}
</script>

<template>
  <div v-if="data">
    <AppHeader />

    <UContainer class="py-10 space-y-6">
      <div class="flex items-start justify-between gap-4">
        <div class="min-w-0">
          <NuxtLink
            to="/"
            class="text-xs text-muted hover:text-default"
          >
            Projects
          </NuxtLink>
          <h1 class="text-2xl font-semibold truncate">
            {{ data.project.name }}
          </h1>
          <p class="text-muted text-sm truncate">
            {{ data.project.repoPath }}/.scratch/
          </p>
          <p
            v-if="data.project.remoteUrl"
            class="text-dimmed text-xs truncate"
          >
            Cloned from {{ data.project.remoteUrl }}
          </p>
        </div>
        <div class="flex gap-2 shrink-0">
          <UButton
            icon="i-lucide-refresh-cw"
            color="neutral"
            variant="ghost"
            aria-label="Rescan .scratch"
            @click="refresh()"
          />
          <UButton
            icon="i-lucide-unlink"
            color="neutral"
            variant="ghost"
            aria-label="Remove project from the app"
            @click="forgetProject"
          />
          <UButton
            icon="i-lucide-plus"
            label="New plan"
            @click="open = true"
          />
        </div>
      </div>

      <UEmpty
        v-if="!data.notebooks.length"
        icon="i-lucide-map"
        title="No plans yet"
        description="Start one from a task description or a Jira ticket. Folders made by the skills in .scratch/ show up here too."
      />

      <div
        v-else
        class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
      >
        <UCard
          v-for="nb in data.notebooks"
          :key="nb.id"
          :class="nb.missing ? 'opacity-60' : 'hover:ring-primary/50 transition'"
        >
          <div
            v-if="nb.missing"
            class="space-y-1"
          >
            <p class="font-medium truncate">
              {{ nb.title }}
            </p>
            <p class="text-xs text-muted truncate">
              .scratch/{{ nb.slug }}/
            </p>
            <p class="text-xs text-warning">
              Folder not found (another branch, or moved)
            </p>
          </div>
          <NuxtLink
            v-else
            :to="`/notebooks/${nb.id}`"
            class="block space-y-1"
          >
            <p class="font-medium truncate">
              {{ nb.title }}
            </p>
            <p class="text-xs text-muted truncate">
              .scratch/{{ nb.slug }}/
            </p>
            <p class="text-xs text-dimmed">
              Updated {{ new Date(nb.updatedAt).toLocaleString() }}
            </p>
          </NuxtLink>
          <template #footer>
            <div class="flex justify-end">
              <UButton
                v-if="!nb.missing"
                icon="i-lucide-archive"
                color="neutral"
                variant="ghost"
                size="xs"
                aria-label="Archive"
                @click="archive(nb)"
              />
            </div>
          </template>
        </UCard>
      </div>
    </UContainer>

    <UModal
      v-model:open="open"
      title="New plan"
      description="Triage reads this input and the repository to decide how deep the planning must go."
    >
      <template #body>
        <form
          class="space-y-4"
          @submit.prevent="createPlan"
        >
          <UTabs
            v-model="intake"
            :items="intakeTabs"
            :content="false"
            size="sm"
            class="w-full"
          />
          <!-- Same height for both intakes, so switching never resizes the modal -->
          <StablePanels :active="intake">
            <template #description>
              <p class="text-sm text-muted flex gap-2 py-1">
                <UIcon
                  name="i-lucide-pencil-line"
                  class="shrink-0 mt-0.5"
                />
                Describe the task below. Triage checks it against the repository and asks about what is missing.
              </p>
            </template>
            <template #jira>
              <UFormField
                label="Ticket URL"
                required
              >
                <UInput
                  v-model="form.ticketUrl"
                  placeholder="https://acme.atlassian.net/browse/PAY-123"
                  class="w-full"
                />
              </UFormField>
            </template>
          </StablePanels>
          <UFormField
            label="Title"
            :required="intake === 'description'"
            :help="intake === 'jira' ? 'Defaults to the ticket title.' : 'Also names the plan folder in .scratch/.'"
          >
            <UInput
              v-model="form.title"
              placeholder="Checkout with Apple Pay"
              class="w-full"
            />
          </UFormField>
          <UFormField
            :label="intake === 'jira' ? 'Extra context' : 'Task description'"
            :required="intake === 'description'"
            help="In your words: what should change and why. Gaps are fine; triage will ask."
          >
            <UTextarea
              v-model="form.description"
              :rows="6"
              class="w-full"
            />
          </UFormField>
          <div class="flex justify-end">
            <UButton
              type="submit"
              label="Create plan"
              :loading="creating"
              :disabled="!canCreate"
            />
          </div>
        </form>
      </template>
    </UModal>
  </div>
</template>
