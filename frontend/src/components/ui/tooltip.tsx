import * as T from '@radix-ui/react-tooltip'

export function Tip({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <T.Provider delayDuration={200}>
      <T.Root>
        <T.Trigger asChild>{children}</T.Trigger>
        <T.Portal>
          <T.Content side="right" sideOffset={8} className="z-50 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs shadow-lg">
            {label}
          </T.Content>
        </T.Portal>
      </T.Root>
    </T.Provider>
  )
}
