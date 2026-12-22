import ReactDOM from 'react-dom/client';
import './index.css';
import { StudioI18nProvider } from './i18n/studioI18n';
import { App } from './App';

const rootElement = document.getElementById('root');
if (rootElement) {
  ReactDOM.createRoot(rootElement).render(
    <StudioI18nProvider>
      <App />
    </StudioI18nProvider>
  );
  (window as any).__VAC_STUDIO_READY__ = true;
}
