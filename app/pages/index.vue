<script setup lang="ts">
import type { Notebook } from '#shared/types/notebook'
import type { Project } from '#shared/types/project'

type NotebookSummary = Omit<Notebook, 'doc'>

const toast = useToast()
const [{ data: projects, refresh: refreshProjects }, { data: notebooks, refresh: refreshNotebooks }] = await Promise.all([
  useFetch<Project[]>('/api/projects', { default: () => [] }),
  useFetch<NotebookSummary[]>('/api/notebooks', { default: () => [] })
])

const unassigned = computed(() => notebooks.value.filter(n => !n.projectId))
// Made before projects existed, with a repo: can be moved into <repo>/.scratch/
const adoptable = computed(() => unassigned.value.filter(n => n.repoPath))
const planCount = (project: Project) => notebooks.value.filter(n => n.projectId === project.id).length

const open = ref(false)
const form = reactive({ origin: 'local' as 'local' | 'remote', repoPath: '', remoteUrl: '', name: '' })
const originTabs = [
  { label: 'Local folder', value: 'local', icon: 'i-lucide-folder' },
  { label: 'Clone from URL', value: 'remote', icon: 'i-lucide-git-branch' }
]
const creating = ref(false)
const canCreate = computed(() => form.origin === 'local' ? !!form.repoPath.trim() : !!form.remoteUrl.trim())

async function createProject() {
  creating.value = true
  try {
    const name = form.name.trim() || undefined
    const body = form.origin === 'local' ? { repoPath: form.repoPath.trim(), name } : { remoteUrl: form.remoteUrl.trim(), name }
    const project = await api<Project>('/api/projects', { method: 'POST', body })
    open.value = false
    await navigateTo(`/projects/${project.id}`)
  } catch (error) {
    toast.add({ title: 'Could not add project', description: errorMessage(error), color: 'error' })
  } finally {
    creating.value = false
  }
}

const adopting = ref(false)
async function adopt() {
  adopting.value = true
  try {
    const { adopted, skipped } = await api<{ adopted: string[], skipped: string[] }>('/api/projects/adopt', { method: 'POST' })
    toast.add({
      title: `Moved ${adopted.length} notebook${adopted.length === 1 ? '' : 's'} into .scratch/`,
      description: skipped.length ? `${skipped.length} skipped: their repository folder no longer exists.` : undefined,
      color: skipped.length ? 'warning' : 'success'
    })
    await Promise.all([refreshProjects(), refreshNotebooks()])
  } catch (error) {
    toast.add({ title: 'Could not move notebooks', description: errorMessage(error), color: 'error' })
  } finally {
    adopting.value = false
  }
}

async function removeNotebook(nb: NotebookSummary) {
  if (!confirm(`Delete "${nb.title}" and its sources?`)) return
  await api(`/api/notebooks/${nb.id}`, { method: 'DELETE' })
  await refreshNotebooks()
}
</script>

<template>
  <div>
    <AppHeader />

    <UContainer class="py-10 space-y-10">
      <section class="space-y-6">
        <div class="flex items-center justify-between gap-4">
          <div>
            <h1 class="text-2xl font-semibold">
              Projects
            </h1>
            <p class="text-muted text-sm">
              A project is a repository. Its plans live in <code>.scratch/</code>, the same folders the mattpocock/skills use.
            </p>
          </div>
          <UButton
            icon="i-lucide-folder-plus"
            label="Add project"
            @click="open = true"
          />
        </div>

        <UEmpty
          v-if="!projects.length"
          icon="i-lucide-folder-git-2"
          title="No projects yet"
          description="Add a repository to plan work for it."
        />

        <div
          v-else
          class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          <NuxtLink
            v-for="project in projects"
            :key="project.id"
            :to="`/projects/${project.id}`"
          >
            <UCard class="hover:ring-primary/50 transition h-full">
              <div class="space-y-1">
                <p class="font-medium truncate flex items-center gap-2">
                  <UIcon
                    name="i-lucide-folder-git-2"
                    class="text-muted shrink-0"
                  />
                  {{ project.name }}
                </p>
                <p class="text-xs text-muted truncate">
                  {{ project.repoPath }}
                </p>
                <p class="text-xs text-dimmed">
                  {{ planCount(project) }} plan{{ planCount(project) === 1 ? '' : 's' }}
                </p>
              </div>
            </UCard>
          </NuxtLink>
        </div>
      </section>

      <section
        v-if="unassigned.length"
        class="space-y-4"
      >
        <div>
          <h2 class="text-lg font-semibold">
            Notebooks outside a project
          </h2>
          <p class="text-muted text-sm">
            Stored only in this app.
          </p>
        </div>

        <UAlert
          v-if="adoptable.length"
          icon="i-lucide-folder-input"
          color="info"
          variant="subtle"
          :title="`${adoptable.length} of them point at a repository`"
          description="Move them into that repository's .scratch/ folder and its project. The copy in the app is kept; approvals stay valid."
          :actions="[{ label: 'Move into .scratch/', loading: adopting, onClick: adopt }]"
        />

        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <UCard
            v-for="nb in unassigned"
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
                {{ nb.repoPath || 'No repository' }}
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
                  @click="removeNotebook(nb)"
                />
              </div>
            </template>
          </UCard>
        </div>
      </section>
    </UContainer>

    <UModal
      v-model:open="open"
      title="Add project"
    >
      <template #body>
        <form
          class="space-y-4"
          @submit.prevent="createProject"
        >
          <UTabs
            v-model="form.origin"
            :items="originTabs"
            :content="false"
            size="sm"
            class="w-full"
          />
          <UFormField
            v-if="form.origin === 'local'"
            label="Repository"
            required
            help="Absolute path. Plans are read from and written to <repo>/.scratch/<plan>/."
          >
            <UInput
              v-model="form.repoPath"
              placeholder="/home/me/projects/shop"
              class="w-full"
              autofocus
            />
          </UFormField>
          <UFormField
            v-else
            label="Repository URL"
            required
            help="https:// or SSH (git@host:owner/repo.git). Cloned into ~/.artifactos/repos/<host>/<owner>/<repo>; private repos need your git credential helper or SSH key."
          >
            <UInput
              v-model="form.remoteUrl"
              placeholder="https://github.com/acme/shop.git"
              class="w-full"
              autofocus
            />
          </UFormField>
          <UFormField
            label="Name"
            :help="form.origin === 'local' ? 'Defaults to the folder name.' : 'Defaults to the repository name.'"
          >
            <UInput
              v-model="form.name"
              class="w-full"
            />
          </UFormField>
          <div class="flex justify-end">
            <UButton
              type="submit"
              :label="form.origin === 'local' ? 'Add' : creating ? 'Cloning…' : 'Clone and add'"
              :loading="creating"
              :disabled="!canCreate"
            />
          </div>
        </form>
      </template>
    </UModal>
  </div>
</template>
