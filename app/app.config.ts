// 浮层 portal 到 body；统一抬高，避免被 Modal 内容盖住。
const floatingZ = 'z-[70]'

const menuSlots = {
  content: `${floatingZ} min-w-40 rounded-lg shadow-[var(--family-shadow-panel)]`,
  group: 'p-1',
  item: 'min-h-8 items-center px-2.5 text-sm',
  itemTrailingIcon: 'size-4',
}

const controlSizeVariants = {
  xs: { base: 'h-7 px-2 text-xs gap-1', leadingIcon: 'size-3.5', trailingIcon: 'size-3.5' },
  sm: { base: 'h-8 px-2.5 text-[13px] gap-1.5', leadingIcon: 'size-3.5', trailingIcon: 'size-3.5' },
  md: { base: 'h-9 px-3 text-sm gap-1.5', leadingIcon: 'size-4', trailingIcon: 'size-4' },
  lg: { base: 'h-10 px-3.5 text-sm gap-2', leadingIcon: 'size-4', trailingIcon: 'size-4' },
}

export default defineAppConfig({
  ui: {
    colors: {
      primary: 'brand', // @akairos/design/tailwind.css 提供色阶
      neutral: 'zinc',
    },
    // 工作台 compact 密度：统一 xs=28px / sm=32px(默认) / md=36px / lg=40px
    button: {
      slots: {
        base: 'family-action inline-flex items-center justify-center whitespace-nowrap font-medium rounded-[var(--family-radius-control)] cursor-pointer disabled:cursor-not-allowed',
      },
      variants: {
        size: {
          xs: { base: 'h-7 px-2 text-xs gap-1', leadingIcon: 'size-3.5', trailingIcon: 'size-3.5' },
          sm: { base: 'h-8 px-2.5 text-[13px] gap-1.5', leadingIcon: 'size-3.5', trailingIcon: 'size-3.5' },
          md: { base: 'h-9 px-3.5 text-sm gap-1.5', leadingIcon: 'size-4', trailingIcon: 'size-4' },
          lg: { base: 'h-10 px-4 text-sm gap-2', leadingIcon: 'size-4', trailingIcon: 'size-4' },
        },
      },
      compoundVariants: [
        { size: 'xs', square: true, class: 'w-7 h-7 p-0 justify-center' },
        { size: 'sm', square: true, class: 'w-8 h-8 p-0 justify-center' },
        { size: 'md', square: true, class: 'w-9 h-9 p-0 justify-center' },
        { size: 'lg', square: true, class: 'w-10 h-10 p-0 justify-center' },
        { variant: 'link', class: 'h-auto min-h-0 px-1 py-0.5' },
      ],
      defaultVariants: { size: 'sm' },
    },
    input: {
      slots: { base: 'rounded-[var(--family-radius-control)]' },
      variants: { size: controlSizeVariants },
      defaultVariants: { size: 'sm' },
    },
    select: {
      slots: {
        base: 'rounded-[var(--family-radius-control)] cursor-pointer',
        content: floatingZ,
      },
      variants: { size: controlSizeVariants },
      defaultVariants: { size: 'sm' },
    },
    selectMenu: {
      slots: {
        base: 'rounded-[var(--family-radius-control)] cursor-pointer',
        content: floatingZ,
      },
      variants: { size: controlSizeVariants },
      defaultVariants: { size: 'sm' },
    },
    tabs: {
      slots: {
        trigger: 'cursor-pointer whitespace-nowrap font-medium',
      },
      compoundVariants: [
        {
          variant: 'pill',
          size: 'xs',
          class: {
            list: 'h-7 p-0.5 rounded-[var(--family-radius-control)]',
            indicator: 'inset-y-0.5',
            trigger: 'h-full py-0 px-2 text-xs',
          },
        },
        {
          variant: 'pill',
          size: 'sm',
          class: {
            list: 'h-8 p-0.5 rounded-[var(--family-radius-control)]',
            indicator: 'inset-y-0.5',
            trigger: 'h-full py-0 px-2.5 text-xs',
          },
        },
        {
          variant: 'pill',
          size: 'md',
          class: {
            list: 'h-9 p-1 rounded-[var(--family-radius-control)]',
            indicator: 'inset-y-1',
            trigger: 'h-full py-0 px-3 text-sm',
          },
        },
        {
          variant: 'pill',
          size: 'lg',
          class: {
            list: 'h-10 p-1 rounded-[var(--family-radius-control)]',
            indicator: 'inset-y-1',
            trigger: 'h-full py-0 px-3.5 text-sm',
          },
        },
      ],
      defaultVariants: { size: 'sm' },
    },
    badge: {
      slots: {
        base: 'font-medium whitespace-nowrap inline-flex items-center',
      },
    },
    dropdownMenu: { slots: menuSlots },
    popover: { slots: { content: floatingZ } },
    tooltip: { slots: { content: floatingZ } },
    modal: { variants: { fullscreen: { false: { content: 'rounded-xl' } } } },
    card: {
      slots: { root: 'rounded-lg', header: 'px-3 py-2 sm:px-4', body: 'p-3 sm:p-4' },
    },
    toast: {
      slots: {
        root: 'w-fit max-w-full mx-auto min-h-8 px-3 py-1.5 gap-2 bg-default shadow-sm rounded-full ring ring-default items-center',
        wrapper: 'w-auto min-w-0 flex-initial',
        title: 'text-xs font-medium leading-5',
        description: 'text-xs leading-5',
        icon: 'size-3.5',
        close: 'size-5 min-h-5 min-w-5 h-5 w-5 p-0 self-center rounded-full',
      },
    },
    toaster: {
      slots: { viewport: 'w-[calc(100%-2rem)] top-[calc(0.75rem+env(safe-area-inset-top,0px))] sm:w-96' },
    },
  },
})
