import { SearchXIcon } from 'lucide-react'
import { ErrorScreen } from '@/components/bingo'
import { HomeButton } from './parts/RoomError'

export default function NotFoundPage() {
  return (
    <ErrorScreen
      icon={<SearchXIcon />}
      title="Página não encontrada"
      message="Confira o link ou volte ao início."
      action={<HomeButton />}
    />
  )
}
