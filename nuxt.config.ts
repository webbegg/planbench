// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  modules: [
    '@nuxt/eslint',
    '@nuxt/ui'
  ],

  devtools: {
    enabled: true
  },

  css: ['~/assets/css/main.css'],

  ui: {
    experimental: {
      componentDetection: true
    }
  },

  runtimeConfig: {
    // Comma-separated hostnames allowed besides loopback (NUXT_ALLOWED_HOSTS)
    allowedHosts: '',
    // Root that brigadev feature docs must live in (NUXT_PROGRESS_BRIGADEV_ROOT); empty = ~/.brigadev
    progress: {
      brigadevRoot: ''
    },
    // Where "Clone from URL" puts repositories (NUXT_PROJECTS_CLONE_ROOT); empty = ~/.artifactos/repos
    projects: {
      cloneRoot: '',
      // Folder autocomplete in Add project (NUXT_PROJECTS_BROWSE): auto = only when NUXT_ALLOWED_HOSTS is empty | on | off
      browse: 'auto'
    },
    // Override with NUXT_AI_FAST_MODEL / NUXT_AI_MODEL / NUXT_AI_AGENT_MODEL
    ai: {
      // NUXT_AI_AUTH: auto (API key if ANTHROPIC_API_KEY is set, else off) | api-key | claude-code | none.
      // claude-code (opt-in, personal use only) runs AI through the local Claude Code login; refused when
      // NUXT_ALLOWED_HOSTS is set. The app never reads Claude Code credentials.
      auth: 'auto',
      // NUXT_AI_CLAUDE_CODE_PATH: optional path to an installed `claude`; empty = the Agent SDK's bundled binary
      claudeCodePath: '',
      fastModel: 'claude-haiku-5-5',
      model: 'claude-sonnet-5-5',
      // Claude Agent SDK model for triage (reads the repository)
      agentModel: 'claude-opus-5-5'
    },
    // Source adapters. NUXT_GITHUB_TOKEN (falls back to GITHUB_TOKEN at runtime)
    github: {
      token: ''
    },
    // NUXT_JIRA_SITE / NUXT_JIRA_EMAIL / NUXT_JIRA_API_TOKEN
    jira: {
      site: '',
      email: '',
      apiToken: ''
    }
  },

  compatibilityDate: '2026-06-30',

  nitro: {
    storage: {
      // Local-first persistence for notebooks and source snapshots
      artifactos: { driver: 'fs', base: './.data/artifactos' }
    }
  },

  vite: {
    optimizeDeps: {
      include: [
        '@nuxt/ui > prosemirror-state'
      ]
    }
  },

  eslint: {
    config: {
      stylistic: {
        commaDangle: 'never',
        braceStyle: '1tbs'
      }
    }
  }
})
