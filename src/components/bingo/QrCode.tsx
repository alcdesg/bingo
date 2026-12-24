import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { cn } from '@/lib/utils'
import { Skeleton } from '@/components/ui/skeleton'

export interface QrCodeProps {
  value: string
  /** Lado em px (padrão 192). */
  size?: number
  alt?: string
  className?: string
}

/** QR code gerado localmente (SVG → data URL), sem serviço externo. */
export function QrCode({ value, size = 192, alt = 'QR code do link', className }: QrCodeProps) {
  const [result, setResult] = useState<{ value: string; src: string | null } | null>(null)

  useEffect(() => {
    let cancelled = false
    QRCode.toString(value, {
      type: 'svg',
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#1c2621', light: '#ffffff' },
    })
      .then((svg) => {
        if (!cancelled) setResult({ value, src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` })
      })
      .catch(() => {
        if (!cancelled) setResult({ value, src: null })
      })
    return () => {
      cancelled = true
    }
  }, [value])

  const style = { width: size, height: size }
  if (!result || result.value !== value) {
    return <Skeleton data-slot="qr-code" style={style} className={cn('rounded-lg', className)} />
  }
  if (!result.src) {
    return (
      <div
        data-slot="qr-code"
        role="img"
        aria-label="QR code indisponível"
        style={style}
        className={cn('flex items-center justify-center rounded-lg border-2 border-dashed p-3 text-center text-sm text-muted-foreground', className)}
      >
        Não foi possível gerar o QR code. Use o link ou o código.
      </div>
    )
  }
  return (
    <img
      data-slot="qr-code"
      src={result.src}
      alt={alt}
      width={size}
      height={size}
      style={style}
      className={cn('rounded-lg border bg-white', className)}
    />
  )
}
