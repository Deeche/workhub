import './globals.css';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Space_Grotesk, Fraunces } from 'next/font/google';

const spaceGrotesk = Space_Grotesk({ subsets: ['latin'], display: 'swap' });
const fraunces = Fraunces({ subsets: ['latin'], display: 'swap' });

export const metadata: Metadata = {
  title: 'WorkHub Admin',
  description: 'WorkHub Starter 管理画面',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body className={`${spaceGrotesk.className}`}>
        <div className="app-shell">
          <header className="topbar">
            <div className={`brand ${fraunces.className}`}>
              <span className="brand-badge" />
              WorkHub Admin
            </div>
            <nav className="nav">
              <Link href="/">Work一覧</Link>
              <Link href="/intake">手動Intake</Link>
              <Link href="/config">Config</Link>
              <Link href="/jobs">ジョブ</Link>
              <Link href="/ai">AI再実行</Link>
              <Link href="/ops-log">OpsLog</Link>
            </nav>
          </header>
          <main>{children}</main>
        </div>
      </body>
    </html>
  );
}
