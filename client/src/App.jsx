import { Component, Suspense } from 'react';
import { ArrowUpRight, Layers2 } from 'lucide-react';
import { Navigate, NavLink, Route, Routes } from 'react-router-dom';
import { plugins } from './pluginLoader.js';

class PluginBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <section className="shell-notice">
          <h1>This app could not load</h1>
          <button className="button button-primary" onClick={() => window.location.reload()}>Reload BudgetOS</button>
        </section>
      );
    }
    return this.props.children;
  }
}

function Home() {
  return plugins.length
    ? <Navigate to={'/apps/' + plugins[0].id} replace />
    : <section className="shell-notice"><h1>No apps installed</h1><p>Add a plugin to the apps folder and rebuild BudgetOS.</p></section>;
}

export default function App() {
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">Skip to content</a>
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-icon"><Layers2 size={22} strokeWidth={2.2} /></span>
          <span>BudgetOS</span>
        </div>
        <nav aria-label="Apps">
          {plugins.map(({ id, name, Icon }) => (
            <NavLink key={id} to={'/apps/' + id} className="nav-item">
              <Icon size={18} strokeWidth={1.8} />
              <span>{name}</span>
              <ArrowUpRight className="nav-arrow" size={15} />
            </NavLink>
          ))}
        </nav>
      </aside>
      <main id="main" className="app-content" tabIndex={-1}>
        <Routes>
          <Route path="/" element={<Home />} />
          {plugins.map(({ id, Screen }) => (
            <Route key={id} path={'/apps/' + id} element={
              <PluginBoundary key={id}>
                <Suspense fallback={<div className="shell-notice" role="status">Loading app…</div>}>
                  <Screen />
                </Suspense>
              </PluginBoundary>
            } />
          ))}
          <Route path="*" element={<section className="shell-notice">
            <h1>App not found</h1>
            <NavLink to="/">Back to BudgetOS</NavLink>
          </section>} />
        </Routes>
      </main>
    </div>
  );
}
