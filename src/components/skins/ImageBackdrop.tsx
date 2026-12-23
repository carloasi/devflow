'use client'

import { useSkin } from '@/components/SkinContext'
import { useSkinImage } from '@/lib/skinImage'

// Skin "image": a imagem escolhida pelo usuário atrás do app, com o fundo
// animado do tema por cima (ver skins/image.css). Sem imagem não renderiza
// nada, e o app fica só no tema.
export function ImageBackdrop() {
  const { skinId } = useSkin()
  if (skinId !== 'image') return null
  return <Backdrop />
}

function Backdrop() {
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
