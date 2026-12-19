import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './web.css';

const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);
