import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'Toolbelt',
  description: 'Work verified. Reputation portable. Credit unlocked.',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-gray-50 text-gray-900 antialiased" suppressHydrationWarning>
        <div className="max-w-md mx-auto min-h-screen">
          {children}
        </div>
      </body>
    </html>
  )
}
