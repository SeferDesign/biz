import { Toaster } from '../components/ui/sonner.js';
import './globals.css';
import { companyInfo } from '@seferbiz/company';

const titleSuffix = `Biz | ${companyInfo.name}`;

export const metadata = {
  title: {
    default: titleSuffix,
    template: `%s | ${titleSuffix}`
  },
  description: '',
  icons: {
    icon: '/images/favicon.png'
  }
};

// The signed-in app is in app/(app) and the sign-in pages in app/(auth); each group has its own layout.
export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        {children}
        <Toaster />
      </body>
    </html>
  );
}
