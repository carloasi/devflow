"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"
import { clickLandsInside } from "@/lib/clickOutside"
import { Button } from "@/components/ui/button"
import { XIcon } from "lucide-react"

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className
      )}
      {...props}
    />
  )
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  // O overlay escurece a tela e, por cobrir tudo, intercepta os cliques. Num
  // diálogo não-modal (`<Dialog modal={false}>`), onde o resto do app precisa
  // continuar utilizável, ele tem que sair — senão o `modal={false}` não
  // adianta nada, porque o overlay segue bloqueando o caminho.
  showOverlay = true,
  onPointerDownOutside,
  onInteractOutside,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
  showOverlay?: boolean
}) {
  const contentRef = React.useRef<HTMLDivElement>(null)
  // Quando o conteúdo do diálogo tem sua própria área com overflow-y-auto, a
  // barra de rolagem nativa do WebView2 no Windows não conta como um nó do
  // DOM pra containment: o clique nela chega com o alvo fora do
  // DialogContent, e o Radix o fecha como se fosse um clique de verdade fora
  // dele. Só ignora quando o clique caiu dentro do próprio retângulo; um
  // clique fora de verdade continua fechando. (Se o diálogo já tem seu
  // próprio onPointerDownOutside/onInteractOutside — ex. SyncCenter, que
  // bloqueia incondicionalmente pra não fechar durante um sync em segundo
  // plano — ele roda primeiro, e esta checagem fica sem efeito.)
  const ignoreIfOwnScrollbar = (
    event: Parameters<NonNullable<typeof onPointerDownOutside | typeof onInteractOutside>>[0]
  ) => {
    if (event.defaultPrevented) return
    const original = event.detail.originalEvent
    if (!("clientX" in original) || !("clientY" in original)) return
    if (clickLandsInside(contentRef.current, original)) event.preventDefault()
  }
  return (
    <DialogPortal>
      {showOverlay && <DialogOverlay />}
      <DialogPrimitive.Content
        ref={contentRef}
        data-slot="dialog-content"
        onPointerDownOutside={(event) => {
          onPointerDownOutside?.(event)
          ignoreIfOwnScrollbar(event)
        }}
        onInteractOutside={(event) => {
          onInteractOutside?.(event)
          ignoreIfOwnScrollbar(event)
        }}
        className={cn(
          // Sem ring-foreground/10: esse token shadcn nunca foi tingido pro
          // tema escuro do app (só os pm-* foram), e sobrava como um halo
          // quase branco em volta de todo modal que não cancelava com o
          // próprio ring-0 (ver CollectionRunnerPanel.tsx, onde isso já
          // tinha sido corrigido assim antes). rounded-lg (não -xl): mesmo
          // raio que os modais que já tinham sido ajustados.
          "fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-lg bg-popover p-4 text-sm text-popover-foreground duration-100 outline-none sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          className
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close data-slot="dialog-close" asChild>
            <Button
              variant="ghost"
              className="absolute top-2 right-2"
              size="icon-sm"
            >
              <XIcon
              />
              <span className="sr-only">Close</span>
            </Button>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2", className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-lg border-t bg-muted/50 p-4 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">Close</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "text-base leading-none font-medium",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
