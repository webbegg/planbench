<script setup lang="ts">
import { useDebounceFn } from '@vueuse/core'
import type {
  AddProjectResponse, BrowseResult, CloneJobView, ClonePlan, FolderEntry, InspectResponse, Project, ProjectsOptions
} from '#shared/types/project'

const open = defineModel<boolean>('open', { default: false })
const toast = useToast()

const { data: options } = await useFetch<ProjectsOptions>('/api/projects/options')
const canBrowse = computed(() => !!options.value?.canBrowse)

const origin = ref<'local' | 'remote'>('local')
const originTabs = [
  { label: 'Local folder', value: 'local', icon: 'i-lucide-folder' },
  { label: 'Clone from URL', value: 'remote', icon: 'i-lucide-git-branch' }
]
const name = ref('')
const submitting = ref(false)
/** Focuses a field once the click that triggered this has settled (a tab trigger keeps focus otherwise). */
function focusField(which: 'path' | 'url') {
  setTimeout(() => document.querySelector<HTMLInputElement>(`[data-${which}-input] input`)?.focus(), 50)
}
// Panels stay mounted (fixed modal size), so move focus to the field of the tab just picked
watch(origin, value => focusField(value === 'local' ? 'path' : 'url'))

// ---- Local folder: the path field is also the folder browser (T3 Code style) ----

const path = ref('')
const listing = ref<BrowseResult>()
const info = ref<InspectResponse>()
const highlighted = ref(-1)
const initGit = ref(false)
let browseSeq = 0

const parentOf = (p: string) => p.replace(/\/[^/]+\/?$/, '') || '/'
const rows = computed<Array<FolderEntry & { up?: boolean }>>(() => {
  const l = listing.value
  if (!l) return []
  const up = l.parentPath !== '/' && path.value.trim().endsWith('/')
    ? [{ name: '..', fullPath: parentOf(l.parentPath), isRepo: false, up: true }]
    : []
  return [...up, ...l.entries]
})

const refreshLocal = useDebounceFn(async () => {
  const seq = ++browseSeq
  const p = path.value.trim()
  if (!p || !canBrowse.value) {
    listing.value = undefined
    info.value = undefined
    return
  }
  const [l, i] = await Promise.all([
    api<BrowseResult>('/api/projects/browse', { query: { path: p } }).catch(() => undefined),
    api<InspectResponse>('/api/projects/inspect', { query: { path: p } }).catch(() => undefined)
  ])
  // A newer keystroke already asked again: drop this answer
  if (seq !== browseSeq) return
  listing.value = l
  info.value = i
  highlighted.value = -1
}, 120)
watch(path, () => {
  initGit.value = false
  refreshLocal()
})

/** What Enter would do with the typed path, shown under the field and on the button. */
const localState = computed(() => {
  const i = info.value
  if (!path.value.trim()) return { kind: 'empty' as const }
  if (!canBrowse.value || !i) return { kind: 'unknown' as const }
  if (i.project) return { kind: 'existing' as const, project: i.project }
  if (!i.exists) return { kind: 'missing' as const }
  if (!i.isDirectory) return { kind: 'file' as const }
  if (!i.isRepo) return { kind: 'plain' as const }
  if (i.root !== i.path) return { kind: 'subfolder' as const, root: i.root! }
  return { kind: 'repo' as const, branch: i.branch, remote: i.remote }
})

const canSubmitLocal = computed(() => {
  const k = localState.value.kind
  return k === 'repo' || k === 'existing' || k === 'unknown' || (k === 'plain' && initGit.value)
})
const localLabel = computed(() => {
  const k = localState.value.kind
  if (k === 'existing') return 'Open project'
  if (k === 'plain' && initGit.value) return 'Initialize and add'
  return 'Add project'
})

function enter(row: FolderEntry) {
  path.value = row.fullPath === '/' ? '/' : `${row.fullPath}/`
  focusField('path')
}

function commonPrefix(names: string[]) {
  let prefix = names[0] ?? ''
  for (const n of names) while (!n.toLowerCase().startsWith(prefix.toLowerCase())) prefix = prefix.slice(0, -1)
  return prefix
}

function onPathKeydown(e: KeyboardEvent) {
  if (e.isComposing) return
  const list = rows.value
  if (e.key === 'ArrowDown' && list.length) {
    e.preventDefault()
    highlighted.value = (highlighted.value + 1) % list.length
  } else if (e.key === 'ArrowUp' && list.length) {
    e.preventDefault()
    highlighted.value = highlighted.value <= 0 ? list.length - 1 : highlighted.value - 1
  } else if (e.key === 'Tab' && !e.shiftKey && listing.value?.entries.length) {
    // Shell-style completion: one match enters it, several extend to their common prefix
    e.preventDefault()
    const entries = listing.value.entries
    if (entries.length === 1) return enter(entries[0]!)
    const prefix = commonPrefix(entries.map(x => x.name))
    const base = listing.value.parentPath === '/' ? '' : listing.value.parentPath
    if (prefix) path.value = `${base}/${prefix}`
  } else if (e.key === 'Enter') {
    e.preventDefault()
    if (highlighted.value >= 0 && list[highlighted.value] && !(e.metaKey || e.ctrlKey)) enter(list[highlighted.value]!)
    else if (canSubmitLocal.value) submitLocal()
  }
}

function useRepoRoot() {
  if (localState.value.kind === 'subfolder') path.value = `${localState.value.root}/`
}

async function submitLocal() {
  const state = localState.value
  if (state.kind === 'existing') return openProject(state.project, true)
  submitting.value = true
  try {
    const repoPath = path.value.trim().replace(/(.)\/+$/, '$1')
    const res = await api<AddProjectResponse>('/api/projects', {
      method: 'POST',
      body: { repoPath, name: name.value.trim() || undefined, ...(initGit.value && { init: true }) }
    })
    await openProject(res.project, res.existed)
  } catch (error) {
    toast.add({ title: 'Could not add project', description: errorMessage(error), color: 'error' })
  } finally {
    submitting.value = false
  }
}

// ---- Clone from URL: live preview, background clone with progress ----

const url = ref('')
const plan = ref<ClonePlan>()
const planError = ref('')
let planSeq = 0
const refreshPlan = useDebounceFn(async () => {
  const seq = ++planSeq
  const value = url.value.trim()
  if (!value) {
    plan.value = undefined
    planError.value = ''
    return
  }
  try {
    const res = await api<ClonePlan>('/api/projects/clone/plan', { query: { url: value } })
    if (seq !== planSeq) return
    plan.value = res
    planError.value = ''
  } catch (error) {
    if (seq !== planSeq) return
    plan.value = undefined
    planError.value = errorMessage(error)
  }
}, 200)
watch(url, refreshPlan)

const job = ref<CloneJobView>()
let pollTimer: ReturnType<typeof setTimeout> | undefined
const STAGE_LABELS: Record<string, string> = {
  connecting: 'Connecting',
  counting: 'Counting objects',
  receiving: 'Receiving objects',
  resolving: 'Resolving deltas',
  checkout: 'Checking out files'
}
const REASON_HINTS: Record<string, string> = {
  'auth': 'Check that `git clone` works for this URL in a terminal, then retry.',
  'host-key': 'If the host really changed its key, remove the old entry with `ssh-keygen -R <host>`, then retry.',
  'not-found': 'Check the owner and repository name, and that your account can see it.',
  'network': 'Check your connection, then retry.'
}

async function poll(id: string) {
  try {
    const next = await api<CloneJobView>(`/api/projects/clone/${id}`)
    if (job.value?.id !== id) return
    job.value = next
    if (next.status === 'running') {
      pollTimer = setTimeout(() => poll(id), 700)
      return
    }
    if (next.status === 'done' && next.projectId) {
      const { project } = await api<{ project: Project }>(`/api/projects/${next.projectId}`)
      if (open.value) await openProject(project, false)
      else {
        toast.add({
          title: `Cloned ${next.name}`,
          color: 'success',
          actions: [{ label: 'Open project', onClick: () => { navigateTo(`/projects/${project.id}`) } }]
        })
        job.value = undefined
      }
    } else if (!open.value && next.status === 'error') {
      toast.add({ title: `Failed to clone ${next.name}`, description: next.error, color: 'error' })
    }
  } catch (error) {
    if (job.value?.id === id) job.value = { ...job.value, status: 'error', error: errorMessage(error) }
  }
}

async function submitClone() {
  if (plan.value?.project) return openProject(plan.value.project, true)
  submitting.value = true
  try {
    const res = await api<{ job: CloneJobView } | AddProjectResponse>('/api/projects/clone', {
      method: 'POST',
      body: { remoteUrl: url.value.trim(), name: name.value.trim() || undefined }
    })
    if ('project' in res) return openProject(res.project, res.existed)
    job.value = res.job
    poll(res.job.id)
  } catch (error) {
    toast.add({ title: 'Could not clone', description: errorMessage(error), color: 'error' })
  } finally {
    submitting.value = false
  }
}

async function cancelClone() {
  if (!job.value) return
  await $fetch<CloneJobView>(`/api/projects/clone/${job.value.id}`, { method: 'DELETE', headers: { [CSRF_HEADER]: '1' } }).catch(() => {})
}

function backToForm() {
  clearTimeout(pollTimer)
  job.value = undefined
}

// ---- shared ----

async function openProject(project: Project, existed: boolean) {
  if (existed) toast.add({ title: `${project.name} is already a project`, description: 'Opened it instead.', icon: 'i-lucide-folder-git-2' })
  open.value = false
  reset()
  await navigateTo(`/projects/${project.id}`)
}

function reset() {
  clearTimeout(pollTimer)
  job.value = undefined
  url.value = ''
  name.value = ''
  path.value = canBrowse.value ? '~/' : ''
}

watch(open, (isOpen) => {
  if (isOpen && !job.value) {
    if (!path.value) path.value = canBrowse.value ? '~/' : ''
    refreshLocal()
  }
  if (!isOpen && job.value?.status === 'running') {
    toast.add({ title: `Cloning ${job.value.name} in the background`, description: 'You will be told when it is ready.', icon: 'i-lucide-loader' })
  }
})
onBeforeUnmount(() => clearTimeout(pollTimer))

const namePlaceholder = computed(() => origin.value === 'local'
  ? (info.value?.isDirectory ? info.value.name : 'Folder name')
  : (plan.value?.name ?? 'Repository name'))

function submit() {
  if (origin.value === 'local') {
    if (canSubmitLocal.value) submitLocal()
  } else if (plan.value) submitClone()
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="Add project"
    description="A project is a git repository. Its plans are saved in .scratch/ inside it."
    :ui="{ content: 'sm:max-w-xl' }"
  >
    <template #body>
      <!-- Form and clone progress share one box: the modal never resizes or jumps -->
      <StablePanels :active="job ? 'job' : 'form'">
        <template #job>
          <!-- Clone running / finished -->
          <div
            v-if="job"
            class="h-full flex flex-col gap-4"
            data-clone-job
          >
            <div class="flex items-start gap-3">
              <UIcon
                :name="job.status === 'running' ? 'i-lucide-loader-circle' : job.status === 'done' ? 'i-lucide-circle-check' : 'i-lucide-circle-alert'"
                class="size-5 shrink-0 mt-0.5"
                :class="{ 'animate-spin text-primary': job.status === 'running', 'text-success': job.status === 'done', 'text-error': job.status === 'error', 'text-muted': job.status === 'cancelled' }"
              />
              <div class="min-w-0 space-y-0.5">
                <p class="font-medium">
                  {{ job.status === 'running' ? `Cloning ${job.name}` : job.status === 'done' ? `Cloned ${job.name}` : job.status === 'cancelled' ? 'Clone cancelled' : `Could not clone ${job.name}` }}
                </p>
                <p class="text-xs text-muted truncate">
                  {{ job.remoteUrl }} → {{ job.dest }}
                </p>
              </div>
            </div>

            <template v-if="job.status === 'running'">
              <UProgress
                :model-value="job.progress?.percent ?? null"
                :max="100"
                size="sm"
              />
              <p class="text-sm text-muted flex items-center gap-2">
                <span>{{ STAGE_LABELS[job.progress?.stage ?? 'connecting'] }}</span>
                <span v-if="job.progress?.percent !== undefined">· {{ job.progress.percent }}%</span>
                <span
                  v-if="job.progress?.detail"
                  class="truncate"
                >· {{ job.progress.detail }}</span>
              </p>
              <UAlert
                v-if="job.stalled"
                color="warning"
                variant="subtle"
                icon="i-lucide-hourglass"
                title="No progress for 20 seconds"
                description="Large repositories can pause while the server packs objects. Keep waiting or cancel."
              />
            </template>

            <UAlert
              v-if="job.status === 'error'"
              color="error"
              variant="subtle"
              :title="job.error"
              :description="job.reason ? REASON_HINTS[job.reason] : undefined"
            />

            <!-- Pinned to the bottom, where the form's buttons were -->
            <div class="mt-auto flex justify-end gap-2">
              <template v-if="job.status === 'running'">
                <UButton
                  color="neutral"
                  label="Hide"
                  title="Keep cloning in the background"
                  @click="open = false"
                />
                <UButton
                  color="error"
                  label="Cancel clone"
                  @click="cancelClone"
                />
              </template>
              <template v-else-if="job.status !== 'done'">
                <UButton
                  color="neutral"
                  label="Back"
                  @click="backToForm"
                />
                <UButton
                  icon="i-lucide-rotate-cw"
                  label="Retry"
                  variant="solid"
                  @click="submitClone"
                />
              </template>
            </div>
          </div>
        </template>
        <template #form>
          <form
            class="space-y-4"
            @submit.prevent="submit"
          >
            <UTabs
              v-model="origin"
              :items="originTabs"
              :content="false"
              size="sm"
              class="w-full"
            />

            <StablePanels :active="origin">
              <template #local>
                <!-- Local folder -->
                <div class="space-y-2">
                  <UFormField
                    label="Repository folder"
                    :help="canBrowse ? undefined : 'Absolute path to a git repository on the server.'"
                  >
                    <UInput
                      v-model="path"
                      :placeholder="canBrowse ? '~/projects/my-app' : '/home/me/projects/my-app'"
                      icon="i-lucide-folder"
                      class="w-full font-mono"
                      autofocus
                      autocomplete="off"
                      spellcheck="false"
                      data-path-input
                      @keydown="onPathKeydown"
                    />
                  </UFormField>

                  <!-- Fixed height whatever the listing holds, so typing never resizes the modal -->
                  <div
                    v-if="canBrowse"
                    class="rounded-md ring ring-default h-52 overflow-y-auto py-1"
                    role="listbox"
                    aria-label="Folders"
                  >
                    <p
                      v-if="!rows.length"
                      class="px-3 py-1.5 text-sm text-dimmed"
                    >
                      No folders here.
                    </p>
                    <button
                      v-for="(row, i) in rows"
                      :key="row.fullPath + row.name"
                      type="button"
                      role="option"
                      :aria-selected="i === highlighted"
                      class="w-full flex items-center gap-2 px-3 py-1.5 text-sm text-left hover:bg-elevated"
                      :class="{ 'bg-elevated': i === highlighted }"
                      data-folder-row
                      @mousedown.prevent
                      @click="enter(row)"
                    >
                      <UIcon
                        :name="row.up ? 'i-lucide-corner-left-up' : row.isRepo ? 'i-lucide-folder-git-2' : 'i-lucide-folder'"
                        class="shrink-0"
                        :class="row.isRepo ? 'text-primary' : 'text-muted'"
                      />
                      <span class="truncate font-mono">{{ row.name }}</span>
                      <UBadge
                        v-if="row.isRepo"
                        label="git"
                        size="sm"
                        color="primary"
                        class="ml-auto"
                      />
                    </button>
                  </div>

                  <!-- What Enter will do -->
                  <div
                    class="min-h-13 text-sm"
                    data-local-state
                    :data-kind="localState.kind"
                  >
                    <p
                      v-if="localState.kind === 'repo'"
                      class="flex flex-wrap items-center gap-x-2 gap-y-1 text-success"
                    >
                      <UIcon
                        name="i-lucide-circle-check"
                        class="shrink-0"
                      />
                      <span>Git repository</span>
                      <span
                        v-if="localState.branch"
                        class="text-muted inline-flex items-center gap-1"
                      ><UIcon name="i-lucide-git-branch" />{{ localState.branch }}</span>
                      <span
                        v-if="localState.remote"
                        class="text-muted truncate max-w-full"
                      >{{ localState.remote }}</span>
                    </p>
                    <p
                      v-else-if="localState.kind === 'existing'"
                      class="flex items-center gap-2 text-info"
                    >
                      <UIcon
                        name="i-lucide-info"
                        class="shrink-0"
                      />
                      Already a project ({{ localState.project.name }}). Enter opens it.
                    </p>
                    <div
                      v-else-if="localState.kind === 'subfolder'"
                      class="flex items-center gap-2 text-warning"
                    >
                      <UIcon
                        name="i-lucide-triangle-alert"
                        class="shrink-0"
                      />
                      <span class="truncate">Inside the repository at {{ localState.root }}</span>
                      <UButton
                        size="xs"
                        color="warning"
                        label="Use repository root"
                        class="shrink-0"
                        @click="useRepoRoot"
                      />
                    </div>
                    <div
                      v-else-if="localState.kind === 'plain'"
                      class="space-y-2"
                    >
                      <p class="flex items-center gap-2 text-warning">
                        <UIcon
                          name="i-lucide-triangle-alert"
                          class="shrink-0"
                        />
                        Not a git repository.
                      </p>
                      <UCheckbox
                        v-model="initGit"
                        label="Initialize a git repository here (git init)"
                      />
                    </div>
                    <p
                      v-else-if="localState.kind === 'missing' && !rows.length"
                      class="text-muted"
                    >
                      No folder at this path.
                    </p>
                    <p
                      v-else-if="localState.kind === 'file'"
                      class="text-error"
                    >
                      This is a file, not a folder.
                    </p>
                    <p
                      v-else-if="canBrowse"
                      class="text-xs text-dimmed flex flex-wrap items-center gap-1.5"
                    >
                      <UKbd value="tab" /> complete
                      <UKbd value="↑" /><UKbd value="↓" /> pick
                      <UKbd value="enter" /> open folder / add
                    </p>
                  </div>
                </div>
              </template>
              <template #remote>
                <!-- Clone from URL -->
                <div class="space-y-2">
                  <UFormField label="Repository URL">
                    <UInput
                      v-model="url"
                      placeholder="owner/repo, https://… or git@host:owner/repo.git"
                      icon="i-lucide-link"
                      class="w-full font-mono"
                      autofocus
                      autocomplete="off"
                      spellcheck="false"
                      data-url-input
                    />
                  </UFormField>
                  <div
                    class="min-h-13 text-sm"
                    data-clone-plan
                  >
                    <p
                      v-if="planError && url.trim()"
                      class="text-error"
                    >
                      {{ planError }}
                    </p>
                    <p
                      v-else-if="plan?.project"
                      class="flex items-center gap-2 text-info"
                    >
                      <UIcon
                        name="i-lucide-info"
                        class="shrink-0"
                      />
                      Already a project ({{ plan.project.name }}). Enter opens it.
                    </p>
                    <div
                      v-else-if="plan"
                      class="text-muted space-y-0.5"
                    >
                      <p
                        v-if="plan.remoteUrl !== url.trim()"
                        class="truncate"
                      >
                        Clones <span class="font-mono text-default">{{ plan.remoteUrl }}</span>
                      </p>
                      <p class="truncate">
                        Into <span class="font-mono">{{ plan.dest }}</span>
                      </p>
                    </div>
                    <p
                      v-else
                      class="text-xs text-dimmed"
                    >
                      https or SSH. Private repositories use your git credential helper or SSH key.
                    </p>
                  </div>
                </div>
              </template>
            </StablePanels>

            <UFormField label="Name">
              <UInput
                v-model="name"
                :placeholder="namePlaceholder"
                class="w-full"
              />
            </UFormField>

            <div class="flex justify-end gap-2">
              <UButton
                color="neutral"
                label="Cancel"
                @click="open = false"
              />
              <UButton
                v-if="origin === 'local'"
                type="submit"
                variant="solid"
                :label="localLabel"
                :loading="submitting"
                :disabled="!canSubmitLocal"
              />
              <UButton
                v-else
                type="submit"
                variant="solid"
                :label="plan?.project ? 'Open project' : 'Clone'"
                :loading="submitting"
                :disabled="!plan"
              />
            </div>
          </form>
        </template>
      </StablePanels>
    </template>
  </UModal>
</template>
