import '@/app/globals.css'

import { Separator } from '@base-ui/react/separator'
import { locale } from 'next/root-params'
import { NextIntlClientProvider } from 'next-intl'
import { getTranslations } from 'next-intl/server'

import { Header } from '@/components/Header'
import { SettingsProvider } from '@/components/SettingsProvider'
import { getSettings } from '@/data/getSettings'
import { routing } from '@/i18n/routing'

export const generateStaticParams = async () => {
  return routing.locales.map((localeParam) => ({ locale: localeParam }))
}

export async function generateMetadata() {
  const t = await getTranslations('metadata')
  return {
    title: t('title'),
    description: t('description')
  }
}

export default async function LocaleLayout({ children }: LayoutProps<'/[locale]'>) {
  const curLocale = await locale()
  const settings = await getSettings()

  return (
    <html lang={curLocale}>
      <body>
        <NextIntlClientProvider>
          <div className="mx-6 my-8 min-h-screen">
            <div className="mx-auto w-full max-w-6xl">
              <Header />
              <Separator className="my-4" />
              <SettingsProvider settings={settings}>{children}</SettingsProvider>
            </div>
          </div>
        </NextIntlClientProvider>
      </body>
    </html>
  )
}
