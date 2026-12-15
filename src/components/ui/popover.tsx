"use client"

import * as React from "react"
import { Popover as PopoverPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"
import { clickLandsInside } from "@/lib/clickOutside"

function Popover({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />
}

function PopoverTrigger({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
}

function PopoverContent({
  className,
  align = "center",
  sideOffset = 4,
  onPointerDownOutside,
  onInteractOutside,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content>) {
  const contentRef = React.useRef<HTMLDivElement>(null)
  // Mesma ideia do DropdownMenuContent (ver dropdown-menu.tsx): um popover
  // que tenha conteúdo com overflow-y-auto pode "fechar sozinho" quando a
  // pessoa clica na barra de rolagem nativa do WebView2 no Windows — o
  // clique chega com o alvo fora do popover. Só ignora quando o clique caiu
  // dentro do próprio retângulo; um clique fora de verdade continua fechando.
  const ignoreIfOwnScrollbar = (
    event: Parameters<NonNullable<typeof onPointerDownOutside | typeof onInteractOutside>>[0]
  ) => {
    if (event.defaultPrevented) return
    const original = event.detail.originalEvent
    if (!("clientX" in original) || !("clientY" in original)) return
    if (clickLandsInside(contentRef.current, original)) event.preventDefault()
  }
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        ref={contentRef}
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        onPointerDownOutside={(event) => {
          onPointerDownOutside?.(event)
          ignoreIfOwnScrollbar(event)
        }}
        onInteractOutside={(event) => {
          onInteractOutside?.(event)
          ignoreIfOwnScrollbar(event)
        }}
        className={cn(
          // Sem ring-foreground/10 — mesmo ajuste dos outros overlays
          // flutuantes (ver dropdown-menu.tsx/dialog.tsx).
          "z-50 flex w-72 origin-(--radix-popover-content-transform-origin) flex-col gap-2.5 rounded-lg bg-popover p-2.5 text-sm text-popover-foreground shadow-md outline-hidden duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          className
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  )
}

function PopoverAnchor({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Anchor>) {
  return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />
}

function PopoverHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="popover-header"
      className={cn("flex flex-col gap-0.5 text-sm", className)}
      {...props}
    />
  )
}

function PopoverTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return (
    <div
      data-slot="popover-title"
      className={cn("font-medium", className)}
      {...props}
    />
  )
}

function PopoverDescription({
  className,
  ...props
}: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="popover-description"
      className={cn("text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
}
