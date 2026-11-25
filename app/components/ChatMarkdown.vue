<script setup lang="ts">
import { h, type VNode } from 'vue'
import { parseChatMarkdown, type ChatBlock, type ChatInline } from '#shared/utils/chat-markdown'

/** Renders a chat reply's markdown as Vue nodes (no v-html: HTML in a reply stays text). */
const props = defineProps<{ text: string }>()

const blocks = computed(() => parseChatMarkdown(props.text))

function inline(nodes: ChatInline[]): (VNode | string)[] {
  return nodes.map((node) => {
    switch (node.type) {
      case 'text': return node.text
      case 'code': return h('code', { class: 'rounded bg-elevated px-1 py-0.5 font-mono text-[0.85em]' }, node.text)
      case 'strong': return h('strong', { class: 'font-semibold' }, inline(node.children))
      case 'em': return h('em', inline(node.children))
      case 'link': return h('a', { href: node.href, target: '_blank', rel: 'noopener noreferrer', class: 'text-primary underline underline-offset-2' }, inline(node.children))
    }
  })
}

const HEADING_CLASS = ['', 'text-base font-semibold', 'text-sm font-semibold', 'text-sm font-semibold', 'text-sm font-medium', 'text-sm font-medium', 'text-sm font-medium']

function block(node: ChatBlock): VNode {
  switch (node.type) {
    case 'paragraph': return h('p', { class: 'whitespace-pre-line' }, inline(node.children))
    case 'heading': return h(`h${Math.min(node.level + 2, 6)}`, { class: HEADING_CLASS[node.level] }, inline(node.children))
    case 'quote': return h('blockquote', { class: 'border-l-2 border-default pl-2 whitespace-pre-line text-muted' }, inline(node.children))
    case 'rule': return h('hr', { class: 'border-default' })
    case 'code': return h('pre', { 'class': 'overflow-x-auto rounded-md bg-elevated p-2 font-mono text-xs', 'data-lang': node.lang || undefined }, [h('code', node.text)])
    case 'list': return h(
      node.ordered ? 'ol' : 'ul',
      { class: ['space-y-0.5 pl-5', node.ordered ? 'list-decimal' : 'list-disc'], start: node.ordered && node.start !== 1 ? node.start : undefined },
      node.items.map(item => h('li', { class: 'whitespace-pre-line' }, inline(item)))
    )
  }
}

const render = () => h('div', { 'class': 'space-y-2 break-words', 'data-chat-markdown': '' }, blocks.value.map(block))
</script>

<template>
  <render />
</template>
