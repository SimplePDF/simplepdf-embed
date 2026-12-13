import { Inbox, Link2 } from 'lucide-react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { buildSimplepdfUrl } from '../../lib/simplepdf_url'
import { Modal, ModalFooter, ModalHeader } from '../ui/modal'

type DocumentModalProps = {
  onClose: () => void
  locale: string
}

export const DocumentModal = ({ onClose, locale }: DocumentModalProps): ReactElement | null => {
  const { t } = useTranslation()
  const contactHref = buildSimplepdfUrl({ locale, path: '/contact', query: { s: 'copilot' } })
  const pricingHref = buildSimplepdfUrl({ locale, path: '/pricing', query: { s: 'copilot' } })
  return (
    <Modal open onClose={onClose} labelledBy="document-modal-title" size="sm">
      <ModalHeader
        titleId="document-modal-title"
        title="SimplePDF for Business"
        onClose={onClose}
        closeAriaLabel={t('download.close')}
        className="flex items-start justify-between gap-4 px-6 pt-5 pb-4"
      />

      <section className="space-y-4 overflow-y-auto px-6 pb-6 text-sm leading-relaxed text-slate-700">
        <h3 className="font-semibold text-slate-900">{t('download.upsellHeading')}</h3>
        <div className="flex items-start gap-3">
          <Link2 aria-hidden className="size-9 shrink-0 rounded-full bg-blue-50 p-2 text-sky-600" />
          <p>{t('download.upsellLink')}</p>
        </div>
        <div className="flex items-start gap-3">
          <Inbox aria-hidden className="size-9 shrink-0 rounded-full bg-blue-50 p-2 text-sky-600" />
          <p>{t('download.upsellInbox')}</p>
        </div>
      </section>
      <ModalFooter
        variant="split"
        left={
          <a
            href={contactHref}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-sky-600 hover:text-sky-700"
          >
            {t('download.upsellCta')}
          </a>
        }
        right={
          <a
            href={pricingHref}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-sky-600 hover:text-sky-700"
          >
            {t('download.upsellPricing')} →
          </a>
        }
      />
    </Modal>
  )
}
