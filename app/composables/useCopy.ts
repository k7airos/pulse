/** Copy text and say in a toast whether it worked. */
export function useCopy() {
  const { t } = useI18n()
  const toast = useToast()

  return async function copy(text: string, title = t('docs.copied')) {
    const done = await navigator.clipboard?.writeText(text).then(() => true, () => false) || copyByCommand(text)
    toast.add(done ? { title, color: 'success' } : { title: t('docs.copyFail'), color: 'error' })
  }
}

/** Browsers offer no clipboard API on plain-http hosts, e.g. a Pulse opened by its LAN address. */
function copyByCommand(text: string) {
  const el = document.createElement('span')
  el.textContent = text
  document.body.append(el)
  getSelection()?.selectAllChildren(el) // not a focused textarea: an open dialog would take the focus back
  const put = (e: ClipboardEvent) => {
    e.preventDefault()
    e.clipboardData?.setData('text/plain', text)
  }
  document.addEventListener('copy', put)
  const done = document.execCommand('copy')
  document.removeEventListener('copy', put)
  el.remove()
  return done
}
