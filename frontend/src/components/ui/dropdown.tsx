import * as React from 'react'
import * as M from '@radix-ui/react-dropdown-menu'
import { cn } from '@/lib/utils'

export const DropdownMenu = M.Root
export const DropdownMenuTrigger = M.Trigger
export const DropdownMenuLabel = ({ className, ...p }: React.ComponentProps<typeof M.Label>) => (
  <M.Label className={cn('px-2 py-1.5 text-xs text-muted', className)} {...p} />
)
export const DropdownMenuSeparator = () => <M.Separator className="my-1 h-px bg-border" />

export function DropdownMenuContent({ className, ...p }: React.ComponentProps<typeof M.Content>) {
  return (
    <M.Portal>
      <M.Content align="end" sideOffset={8}
        className={cn('z-50 min-w-48 rounded-xl border border-border bg-surface p-1 shadow-xl', className)} {...p} />
    </M.Portal>
  )
}
export function DropdownMenuItem({ className, danger, ...p }: React.ComponentProps<typeof M.Item> & { danger?: boolean }) {
  return (
    <M.Item
      className={cn('flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm outline-none data-[highlighted]:bg-surface-2', danger && 'text-danger', className)}
      {...p}
    />
  )
}
