'use client'

import { useSkinImage } from '@/lib/skinImage'

// A imagem escolhida pelo usuário atrás do app, em qualquer skin, com o fundo
// animado do tema por cima (ver skins/image.css). Sem imagem não renderiza nada.
export function ImageBackdrop() {
  const { url, visibility } = useSkinImage()
  if (!url) return null
  return (
    <>
      <div
        id="skin-image-backdrop"
        aria-hidden="true"
        style={{ backgroundImage: `url("${url}")`, opacity: visibility / 100 }}
      />
      <div id="skin-theme-fx" aria-hidden="true" />
    </>
  )
}
