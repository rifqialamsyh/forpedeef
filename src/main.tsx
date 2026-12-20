import { createRoot } from 'react-dom/client';
import '@fontsource-variable/ysabeau-office';
import '@fontsource-variable/atkinson-hyperlegible-next';
import './styles.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(<App />);
