import { Node, mergeAttributes } from '@tiptap/core'
import type { Editor } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { VueNodeViewRenderer } from '@tiptap/vue-3'
import ResourceNode from './ResourceNode.vue'
import { resourceMarkdownLine, singleHttpUrl } from '../../composables/useResourceNode'
import type { ResourceAttrs } from '../../composables/useResourceNode'

export interface ResourceNodeOptions {
  /**
   * Called when a single http(s) URL is pasted. Return `true` to take over the paste
   * (the handler then inserts the resource, or the plain text if adding fails).
   */
  onPasteUrl?: (url: string, editor: Editor) => boolean
}

/** A notebook resource (source) rendered as a card; serializes to a `[src:<id>]` citation. */
export const ResourceNodeExtension = Node.create<ResourceNodeOptions>({
  name: 'resource',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addOptions() {
    return { onPasteUrl: undefined }
  },

  addAttributes() {
    return {
      sourceId: {
        default: null,
        parseHTML: el => el.getAttribute('data-source-id'),
        renderHTML: attrs => ({ 'data-source-id': attrs.sourceId })
      },
      type: {
        default: 'url',
        parseHTML: el => el.getAttribute('data-source-type'),
        renderHTML: attrs => ({ 'data-source-type': attrs.type })
      },
      title: {
        default: '',
        parseHTML: el => el.getAttribute('data-title') ?? '',
        renderHTML: attrs => ({ 'data-title': attrs.title })
      },
      url: {
        default: null,
        parseHTML: el => el.getAttribute('data-url'),
        renderHTML: attrs => (attrs.url ? { 'data-url': attrs.url } : {})
      }
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-type="resource"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-type': 'resource' }, HTMLAttributes)]
  },

  renderMarkdown(node) {
    return resourceMarkdownLine(node.attrs as ResourceAttrs)
  },

  addNodeView() {
    return VueNodeViewRenderer(ResourceNode)
  },

  addProseMirrorPlugins() {
    const editor = this.editor
    const options = this.options
    return [
      new Plugin({
        key: new PluginKey('resourcePaste'),
        props: {
          handlePaste(view, event) {
            // Keep normal behavior in code blocks and when pasting a URL over a selection (turns it into a link)
            if (!options.onPasteUrl || editor.isActive('codeBlock') || !view.state.selection.empty) return false
            const url = singleHttpUrl(event.clipboardData?.getData('text/plain') ?? '')
            if (!url) return false
            return options.onPasteUrl(url, editor)
          }
        }
      })
    ]
  }
})

export default ResourceNodeExtension
