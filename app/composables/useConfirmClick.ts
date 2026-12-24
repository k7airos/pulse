/** Deleting takes two clicks: the first arms the button, a second one within 3 seconds runs it. */
export function useConfirmClick() {
  const armed = ref('')
  let timer: ReturnType<typeof setTimeout> | undefined

  function confirm(id: string, run: () => void) {
    clearTimeout(timer)
    if (armed.value === id) {
      armed.value = ''
      run()
      return
    }
    armed.value = id
    timer = setTimeout(() => (armed.value = ''), 3000)
  }
  onBeforeUnmount(() => clearTimeout(timer))

  return { armed, confirm }
}
