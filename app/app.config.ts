export default defineAppConfig({
  ui: {
    // Theme preset "Iris" (ui.nuxt.com/theme): colors, Remix icons and default variants
    colors: {
      primary: 'violet',
      secondary: 'fuchsia',
      neutral: 'mauve'
    },
    icons: {
      arrowDown: 'i-ri-arrow-down-line',
      arrowLeft: 'i-ri-arrow-left-line',
      arrowRight: 'i-ri-arrow-right-line',
      arrowUp: 'i-ri-arrow-up-line',
      caution: 'i-ri-error-warning-line',
      check: 'i-ri-check-line',
      chevronDoubleLeft: 'i-ri-arrow-left-double-line',
      chevronDoubleRight: 'i-ri-arrow-right-double-line',
      chevronDown: 'i-ri-arrow-down-s-line',
      chevronLeft: 'i-ri-arrow-left-s-line',
      chevronRight: 'i-ri-arrow-right-s-line',
      chevronUp: 'i-ri-arrow-up-s-line',
      close: 'i-ri-close-line',
      copy: 'i-ri-file-copy-line',
      copyCheck: 'i-ri-checkbox-multiple-line',
      dark: 'i-ri-moon-line',
      drag: 'i-ri-draggable',
      edit: 'i-ri-pencil-line',
      ellipsis: 'i-ri-more-line',
      error: 'i-ri-close-circle-line',
      external: 'i-ri-external-link-line',
      eye: 'i-ri-eye-line',
      eyeOff: 'i-ri-eye-off-line',
      file: 'i-ri-file-line',
      folder: 'i-ri-folder-line',
      folderOpen: 'i-ri-folder-open-line',
      hash: 'i-ri-hashtag',
      info: 'i-ri-information-line',
      light: 'i-ri-sun-line',
      loading: 'i-ri-loader-4-line',
      menu: 'i-ri-menu-line',
      minus: 'i-ri-subtract-line',
      panelClose: 'i-ri-sidebar-fold-line',
      panelOpen: 'i-ri-sidebar-unfold-line',
      plus: 'i-ri-add-line',
      reload: 'i-ri-arrow-go-back-line',
      search: 'i-ri-search-line',
      stop: 'i-ri-stop-line',
      star: 'i-ri-star-line',
      success: 'i-ri-checkbox-circle-line',
      system: 'i-ri-computer-line',
      tip: 'i-ri-lightbulb-line',
      trash: 'i-ri-delete-bin-line',
      upload: 'i-ri-upload-2-line',
      warning: 'i-ri-alert-line'
    },
    button: { defaultVariants: { variant: 'outline' } },
    badge: { defaultVariants: { variant: 'outline' } },
    input: { defaultVariants: { variant: 'subtle' } },
    select: { defaultVariants: { variant: 'subtle' } },
    textarea: { defaultVariants: { variant: 'subtle' } },
    selectMenu: { defaultVariants: { variant: 'subtle' } },
    inputMenu: { defaultVariants: { variant: 'subtle' } },
    inputNumber: { defaultVariants: { variant: 'subtle' } },
    inputTags: { defaultVariants: { variant: 'subtle' } },
    inputDate: { defaultVariants: { variant: 'subtle' } },
    inputTime: { defaultVariants: { variant: 'subtle' } },
    pinInput: { defaultVariants: { variant: 'subtle' } },
    avatar: {
      slots: {
        root: 'rounded-md',
        fallback: 'text-inherit font-bold'
      }
    },
    editor: {
      slots: {
        base: [
          // Tables
          '[&_table]:w-full [&_table]:border-separate [&_table]:border-spacing-0 [&_table]:rounded-md',
          '[&_th]:py-3 [&_th]:px-4 [&_th]:font-semibold [&_th]:text-sm [&_th]:text-left [&_th]:bg-muted/50 [&_th]:border-t [&_th]:border-b [&_th]:border-e [&_th]:first:border-s [&_th]:border-muted',
          '[&_th_p]:my-0 [&_th_p]:leading-5',
          '[&_td]:py-3 [&_td]:px-4 [&_td]:text-sm [&_td]:text-left [&_td]:border-b [&_td]:border-e [&_td]:first:border-s [&_td]:border-muted',
          '[&_td_p]:my-0 [&_td_p]:leading-5 [&_td_code]:text-xs/5 [&_td_ul]:my-0 [&_td_ol]:my-0 [&_td_ul]:ps-4.5 [&_td_ol]:ps-4.5 [&_td_li]:leading-6 [&_td_li]:my-0.5',
          '[&_tr:first-child_th:first-child]:rounded-tl-md [&_tr:first-child_th:last-child]:rounded-tr-md [&_tr:last-child_td:first-child]:rounded-bl-md [&_tr:last-child_td:last-child]:rounded-br-md',
          '[&_.selectedCell]:bg-primary/10 [&_.selectedCell]:ring-2 [&_.selectedCell]:ring-primary [&_.selectedCell]:ring-inset',
          // Task lists
          '[&_ul[data-type=taskList]]:list-none [&_ul[data-type=taskList]]:ps-1',
          '[&_ul[data-type=taskList]_li]:flex [&_ul[data-type=taskList]_li]:items-center [&_ul[data-type=taskList]_li]:ps-0',
          '[&_ul[data-type=taskList]_li_label]:inline-flex [&_ul[data-type=taskList]_li_label]:pr-2.5',
          '[&_ul[data-type=taskList]_li_label_input]:appearance-none [&_ul[data-type=taskList]_li_label_input]:size-4 [&_ul[data-type=taskList]_li_label_input]:rounded-sm [&_ul[data-type=taskList]_li_label_input]:ring [&_ul[data-type=taskList]_li_label_input]:ring-inset [&_ul[data-type=taskList]_li_label_input]:ring-accented [&_ul[data-type=taskList]_li_label_input]:outline-primary/25 [&_ul[data-type=taskList]_li_label_input]:outline-offset-0 [&_ul[data-type=taskList]_li_label_input]:bg-center',
          '[&_ul[data-type=taskList]_li_label_input]:focus-visible:outline-3 [&_ul[data-type=taskList]_li_label_input]:focus-visible:ring-primary',
          '[&_ul[data-type=taskList]_li_label_input:checked]:bg-primary [&_ul[data-type=taskList]_li_label_input:checked]:ring-primary [&_ul[data-type=taskList]_li_label_input:checked]:bg-[url(data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxNCIgaGVpZ2h0PSIxNCIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9IndoaXRlIiBzdHJva2Utd2lkdGg9IjMiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+PHBhdGggZD0iTTIwIDZMOSAxN2wtNS01Ii8+PC9zdmc+)] dark:[&_ul[data-type=taskList]_li_label_input:checked]:bg-[url(data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxNCIgaGVpZ2h0PSIxNCIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9ImJsYWNrIiBzdHJva2Utd2lkdGg9IjMiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+PHBhdGggZD0iTTIwIDZMOSAxN2wtNS01Ii8+PC9zdmc+)]',
          '[&_ul[data-type=taskList]_li[data-checked=true]>div>p]:line-through [&_ul[data-type=taskList]_li[data-checked=true]>div>p]:opacity-50'
        ]
      }
    }
  }
})
