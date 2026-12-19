import { AudioLines } from 'lucide-react';
import Home from './pages/Home';
import { AcercaDe, Licencia, Privacidad } from './pages/InfoPages';

function Header() {
  return (
    <header className="site-header">
      <a href="/" className="logo" aria-label="SeparAitor, inicio">
        <span className="logo-icon">
          <AudioLines size={22} />
        </span>
        <span>
          Separ<span className="logo-accent">Aitor</span>
        </span>
      </a>
      <nav className="site-nav" aria-label="Navegación principal">
        <a href="/acerca-de/">Acerca de</a>
        <a href="/privacidad/">Privacidad</a>
        <a href="/licencia/">Licencia</a>
      </nav>
    </header>
  );
}

function Footer() {
  return (
    <footer className="site-footer">
      <nav className="footer-nav" aria-label="Enlaces del pie de página">
        <a href="/acerca-de/">Acerca de</a>
        <a href="https://aitorsanchez.pages.dev/">Blog</a>
        <a href="https://aitorhub.vercel.app/">Aitor Hub</a>
        <a href="https://aitorsanchez.pages.dev/contacto/">Contacto</a>
        <a href="/licencia/">Licencia</a>
        <a href="/privacidad/">Privacidad</a>
      </nav>
      <p className="footer-author">
        Autor: Aitor Sánchez Gutiérrez. © 2026 - Todos los derechos reservados.
      </p>
      <p className="footer-credit">
        Modelos de separación de Ultimate Vocal Remover (Anjok07 y aufr33), bajo
        licencia MIT.
      </p>
    </footer>
  );
}

export default function App() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  return (
    <div className="app">
      <Header />
      {path === '/acerca-de' ? (
        <AcercaDe />
      ) : path === '/privacidad' ? (
        <Privacidad />
      ) : path === '/licencia' ? (
        <Licencia />
      ) : (
        <Home />
      )}
      <Footer />
    </div>
  );
}
