import { useNavigate } from 'react-router-dom'
import { PageShell } from './parts/PageShell'
import { ClaimHostForm } from './parts/ClaimHostForm'

export default function RecoverPage() {
  const navigate = useNavigate()
  return (
    <PageShell title="Recuperar acesso de organizador" className="flex flex-col gap-4">
      <p className="text-muted-foreground">
        Use o código da sala e a chave que apareceu quando a sala foi criada.
      </p>
      <ClaimHostForm onClaimed={(c) => navigate(`/sala/${c}/organizar`, { replace: true })} />
    </PageShell>
  )
}
