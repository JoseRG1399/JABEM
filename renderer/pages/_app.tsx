import React from 'react'
import type { AppProps } from 'next/app'
import { useRouter } from 'next/router'

import '../styles/globals.css'
import { ThemeProvider } from '../lib/theme'

function MyApp({ Component, pageProps }: AppProps) {
  const router = useRouter()
  return (
    <ThemeProvider>
      {/* La key reinicia la animación de entrada en cada cambio de pantalla */}
      <div key={router.asPath} className="page-enter">
        <Component {...pageProps} />
      </div>
    </ThemeProvider>
  )
}

export default MyApp
