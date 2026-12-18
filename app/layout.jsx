import '@fontsource-variable/inter';
import '@fontsource-variable/fraunces';
import './globals.css';

export const metadata = {
  title: 'Futuros Cantina',
  description: 'POS Cantina - Futuros Sports Complex',
  manifest: '/manifest.json',
  icons: {
    icon: '/favicon-2026.ico',
    apple: '/apple-touch-icon-2026.png',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Cantina',
  },
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: '#4d1a2a',
};

export default function RootLayout({ children }) {
  return (
    <html lang="es">
      <head>
        <link rel="icon" href="/favicon-2026.ico" />
        <link rel="apple-touch-icon" href="/apple-touch-icon-2026.png" />
      </head>
      <body className="bg-brand-cream-light font-sans antialiased min-h-screen">
        {children}
        <script dangerouslySetInnerHTML={{ __html: `if('serviceWorker' in navigator){navigator.serviceWorker.register('/sw.js').catch(function(){})}` }} />
      </body>
    </html>
  );
}
