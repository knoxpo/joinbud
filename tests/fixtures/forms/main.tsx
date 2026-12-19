import '@joinbud/forms/ui/styles.css';
import { createRoot } from 'react-dom/client';
import { App, driver } from './app.js';

window.choicesFixture = driver;
const root = document.getElementById('app');
if (!root) throw new Error('Missing fixture root');
createRoot(root).render(<App />);
