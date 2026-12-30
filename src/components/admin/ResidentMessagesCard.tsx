'use client'

import { useEffect, useState } from 'react'
import { Megaphone } from 'lucide-react'
import { toast } from 'sonner'

import { ConfirmActionButton } from '@/components/ConfirmActionButton'
import { Loading } from '@/components/Loading'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { PayloadApiError } from '@/integrations/payload/client'
import { getResidentMessages, sendResidentMessage, type ResidentMessagesOverview } from '@/integrations/payload/queries'
import { formatPragueDateTime } from '@/lib/date'
import { RESIDENT_MESSAGE_MAX_LENGTH, RESIDENT_MESSAGE_TITLE_MAX_LENGTH } from '@/lib/residents/limits'

/** "Zprávy" of the obec's admin — writes to everyone who lives in the obec, and sees what was sent. */
export function ResidentMessagesCard({ municipalityId }: { municipalityId: string }) {
  const [data, setData] = useState<ResidentMessagesOverview | null>(null)
  const [failed, setFailed] = useState(false)
  const [title, setTitle] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  const load = () =>
    getResidentMessages(municipalityId)
      .then((overview) => {
        setData(overview)
        setFailed(false)
      })
      .catch(() => setFailed(true))

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [municipalityId])

  const send = async () => {
    setBusy(true)
    try {
      await sendResidentMessage(municipalityId, { title: title.trim(), message: message.trim() })
      toast.success('Zpráva se rozesílá obyvatelům.')
      setTitle('')
      setMessage('')
      await load()
    } catch (error) {
      toast.error(error instanceof PayloadApiError && error.status < 500 ? error.message : 'Zprávu se nepodařilo odeslat.')
    } finally {
      setBusy(false)
    }
  }

  if (failed) return <p className="text-sm text-muted-foreground">Zprávy se nepodařilo načíst. Zkuste to prosím znovu.</p>
  if (!data) return <Loading />

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3 p-4">
          <h2 className="flex items-center gap-2 font-bold">
            <Megaphone className="h-4 w-4 text-primary" aria-hidden /> Napsat obyvatelům
          </h2>
          <div className="space-y-1.5">
            <Label htmlFor="resident-message-title">Předmět</Label>
            <Input
              id="resident-message-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={RESIDENT_MESSAGE_TITLE_MAX_LENGTH}
              placeholder="Např. Uzavírka mostu od pondělí"
              className="h-11"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="resident-message-text">Zpráva</Label>
            <Textarea
              id="resident-message-text"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={RESIDENT_MESSAGE_MAX_LENGTH}
              rows={6}
            />
            <p className="text-xs text-muted-foreground">
              Přijde v aplikaci a e-mailem všem, kdo mají vaši obec v profilu (teď {data.residents}). E-maily si může každý
              vypnout. {message.length}/{RESIDENT_MESSAGE_MAX_LENGTH}
            </p>
          </div>
          <ConfirmActionButton
            disabled={busy || !title.trim() || !message.trim() || data.left === 0 || data.residents === 0}
            className="h-11 w-full"
            title="Poslat zprávu všem obyvatelům?"
            description={`Počet příjemců: ${data.residents}. Odeslanou zprávu už nejde vzít zpět.`}
            confirmLabel="Odeslat"
            onConfirm={send}
          >
            {busy ? 'Odesílám…' : 'Odeslat zprávu'}
          </ConfirmActionButton>
          <p className="text-xs text-muted-foreground">
            {data.left === 0
              ? 'Dnešní limit zpráv je vyčerpaný, zkuste to později.'
              : `Za 24 hodin můžete poslat ještě: ${data.left}`}
          </p>
        </CardContent>
      </Card>

      {data.messages.length > 0 && (
        <Card>
          <CardContent className="p-4">
            <h2 className="font-bold">Odeslané zprávy</h2>
            <ul className="mt-2 divide-y">
              {data.messages.map((m) => (
                <li key={m.id} className="py-3">
                  <p className="font-semibold">{m.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatPragueDateTime(m.createdAt)} · {m.sentAt ? `příjemců: ${m.recipients ?? 0}` : 'rozesílá se'}
                  </p>
                  <p className="mt-1 whitespace-pre-line break-words text-sm">{m.message}</p>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
